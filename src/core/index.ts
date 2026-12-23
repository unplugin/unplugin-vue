import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { computed, shallowRef } from '@vue/reactivity'
import {
  createUnplugin,
  type UnpluginContext,
  type UnpluginContextMeta,
  type UnpluginInstance,
} from 'unplugin'
import {
  createFilter,
  normalizePath,
  type HmrContext,
  type ModuleNode,
  type ResolvedConfig,
  type ViteDevServer,
} from 'vite'
import packageJson from '../../package.json' with { type: 'json' }
import { resolveCompiler } from '../core/compiler.ts'
import { EXPORT_HELPER_ID, helperCode } from '../core/helper.ts'
import { transformMain } from '../core/main.ts'
import {
  clearScriptCache,
  resolveScriptBlock,
  typeDepToSFCMap,
} from '../core/script.ts'
import { transformStyle } from '../core/style.ts'
import { transformTemplateAsModule } from '../core/template.ts'
import { handleHotUpdate, handleTypeDepChange } from './handleHotUpdate.ts'
import {
  getDescriptor,
  getSrcDescriptor,
  getTempSrcDescriptor,
  type ExtendedSFCDescriptor,
} from './utils/descriptorCache.ts'
import { resolveEnvironmentOptions } from './utils/environmentOptions.ts'
import {
  assertFileLoadingAllowed,
  type EnvironmentConfig,
} from './utils/fsServe.ts'
import { parseVueRequest } from './utils/query.ts'
import type { Server } from '@farmfe/core'
import type { Loader } from 'bun'
import type { PluginContext } from 'rollup'
import type {
  SFCBlock,
  SFCScriptCompileOptions,
  SFCStyleCompileOptions,
  SFCTemplateCompileOptions,
} from 'vue/compiler-sfc'
import type * as _compiler from 'vue/compiler-sfc'

export { parseVueRequest, type VueQuery } from './utils/query.ts'

export interface Options {
  include?: string | RegExp | (string | RegExp)[]
  exclude?: string | RegExp | (string | RegExp)[]

  isProduction?: boolean
  ssr?: boolean
  sourceMap?: boolean
  root?: string

  // options to pass on to vue/compiler-sfc
  script?: Partial<
    Omit<
      SFCScriptCompileOptions,
      | 'id'
      | 'isProd'
      | 'inlineTemplate'
      | 'templateOptions'
      | 'sourceMap'
      | 'genDefaultAs'
      | 'customElement'
      | 'defineModel'
      | 'propsDestructure'
    >
  > & {
    /**
     * @deprecated defineModel is now a stable feature and always enabled if
     * using Vue 3.4 or above.
     */
    defineModel?: boolean
    /**
     * @deprecated moved to `features.propsDestructure`.
     */
    propsDestructure?: boolean
  }
  template?: Partial<
    Omit<
      SFCTemplateCompileOptions,
      | 'id'
      | 'source'
      | 'ast'
      | 'filename'
      | 'scoped'
      | 'slotted'
      | 'isProd'
      | 'inMap'
      | 'ssr'
      | 'ssrCssVars'
      | 'preprocessLang'
    >
  >
  style?: Partial<
    Omit<
      SFCStyleCompileOptions,
      | 'filename'
      | 'id'
      | 'isProd'
      | 'source'
      | 'scoped'
      | 'cssDevSourcemap'
      | 'postcssOptions'
      | 'map'
    >
  >

  /**
   * @deprecated moved to `features.customElement`.
   */
  customElement?: boolean | string | RegExp | (string | RegExp)[]

  /**
   * Use custom compiler-sfc instance. Can be used to force a specific version.
   */
  compiler?: typeof _compiler

  /**
   * @default true
   */
  inlineTemplate?: boolean

  features?: {
    /**
     * Enable reactive destructure for `defineProps`.
     * - Available in Vue 3.4 and later.
     * - Defaults to true in Vue 3.5+
     * - Defaults to false in Vue 3.4 (**experimental**)
     */
    propsDestructure?: boolean
    /**
     * Transform Vue SFCs into custom elements.
     * - `true`: all `*.vue` imports are converted into custom elements
     * - `string | RegExp`: matched files are converted into custom elements
     *
     * @default /\.ce\.vue$/
     */
    customElement?: boolean | string | RegExp | (string | RegExp)[]
    /**
     * Force all <script setup> Vue SFC (`.vue`) files to compile in Vapor mode.
     * When enabled, this acts as a plugin-level fallback for SFCs without the
     * per-file `vapor` marker.
     * - Available in Vue 3.6 and later.
     * - **default:** `false`
     */
    vapor?: boolean
    /**
     * Set to `false` to disable Options API support and allow related code in
     * Vue core to be dropped via dead-code elimination in production builds,
     * resulting in smaller bundles.
     * - **default:** `true`
     */
    optionsAPI?: boolean
    /**
     * Set to `true` to enable devtools support in production builds.
     * Results in slightly larger bundles.
     * - **default:** `false`
     */
    prodDevtools?: boolean
    /**
     * Set to `true` to enable detailed information for hydration mismatch
     * errors in production builds. Results in slightly larger bundles.
     * - **default:** `false`
     */
    prodHydrationMismatchDetails?: boolean
    /**
     * Customize the component ID generation strategy.
     * - `'filepath'`: hash the file path (relative to the project root)
     * - `'filepath-source'`: hash the file path and the source code
     * - `function`: custom function that takes the file path, source code,
     *   whether in production mode, and the default hash function as arguments
     * - **default:** `'filepath'` in development, `'filepath-source'` in production
     */
    componentIdGenerator?:
      | 'filepath'
      | 'filepath-source'
      | ((
          filepath: string,
          source: string,
          isProduction: boolean | undefined,
          getHash: (text: string) => string,
        ) => string)
  }
}

export type Context = UnpluginContext &
  UnpluginContextMeta & {
    resolve?: PluginContext['resolve']
    environmentConfig?: EnvironmentConfig
  }

export type ResolvedOptions = Omit<Options, 'customElement'> &
  Required<
    Pick<
      Options,
      | 'include'
      | 'isProduction'
      | 'ssr'
      | 'sourceMap'
      | 'root'
      | 'compiler'
      | 'inlineTemplate'
      | 'features'
    >
  > & {
    /** Vite only */
    devServer?: ViteDevServer
    /** Only set in Vite */
    viteConfig?: ResolvedConfig
    devToolsEnabled?: boolean
    cssDevSourcemap: boolean
  }

const customElementRE = /\.ce\.vue$/
const vueRE = /\.vue$/
const lightningcssPseudoWarningRE =
  /\[lightningcss\] '(?:deep|slotted|global)' is not recognized as a valid pseudo-/

function resolveOptions(rawOptions: Options): ResolvedOptions {
  const root = rawOptions.root ?? process.cwd()
  const isProduction =
    rawOptions.isProduction ?? process.env.NODE_ENV === 'production'
  const features: NonNullable<Options['features']> = {
    ...rawOptions.features,
    optionsAPI: true,
    prodDevtools: false,
    prodHydrationMismatchDetails: false,
    ...rawOptions.features,
    customElement:
      rawOptions.features?.customElement ??
      rawOptions.customElement ??
      customElementRE,
  }

  return {
    ...rawOptions,
    include: rawOptions.include ?? vueRE,
    isProduction,
    ssr: rawOptions.ssr ?? false,
    sourceMap: rawOptions.sourceMap ?? true,
    root,
    compiler: rawOptions.compiler as any, // to be set in buildStart
    devToolsEnabled: features.prodDevtools || !isProduction,
    cssDevSourcemap: false,
    inlineTemplate: rawOptions.inlineTemplate ?? true,
    features,
  }
}

/** The config of the current Vite environment, `undefined` in other bundlers */
function getEnvironmentConfig(context: unknown): EnvironmentConfig | undefined {
  return (context as { environment?: { config?: EnvironmentConfig } })
    .environment?.config
}

export const plugin: UnpluginInstance<Options | undefined, false> =
  createUnplugin((rawOptions = {}, meta) => {
    clearScriptCache()

    const options = shallowRef(resolveOptions(rawOptions))

    const filter = computed(() =>
      createFilter(options.value.include, options.value.exclude),
    )

    const customElementFilter = computed(() => {
      const customElement = options.value.features.customElement
      return typeof customElement === 'boolean'
        ? () => customElement as boolean
        : createFilter(customElement)
    })

    const api = {
      get options() {
        return options.value
      },
      set options(value) {
        options.value = value
      },
      version: packageJson.version,
    }

    let transformCachedModule = false

    return {
      name: 'unplugin-vue',

      vite: {
        api,
        handleHotUpdate(ctx) {
          ctx.server.ws.send({
            type: 'custom',
            event: 'file-changed',
            data: { file: normalizePath(ctx.file) },
          })

          if (options.value.compiler.invalidateTypeCache) {
            options.value.compiler.invalidateTypeCache(ctx.file)
          }

          let typeDepModules: ModuleNode[] | undefined
          const matchesFilter = filter.value(ctx.file)
          if (typeDepToSFCMap.has(ctx.file)) {
            typeDepModules = handleTypeDepChange(
              typeDepToSFCMap.get(ctx.file)!,
              ctx,
            )
            if (!matchesFilter) return typeDepModules
          }
          if (matchesFilter) {
            return handleHotUpdate(
              ctx,
              options.value,
              customElementFilter.value(ctx.file),
              typeDepModules,
            )
          }
        },

        config(config) {
          const parseDefine = (v: unknown) => {
            try {
              return typeof v === 'string' ? JSON.parse(v) : v
            } catch {
              return v
            }
          }

          return {
            resolve: {
              dedupe: config.build?.ssr ? [] : ['vue'],
            },
            define: {
              __VUE_OPTIONS_API__:
                options.value.features?.optionsAPI ??
                parseDefine(config.define?.__VUE_OPTIONS_API__) ??
                true,
              __VUE_PROD_DEVTOOLS__:
                (options.value.features?.prodDevtools ||
                  parseDefine(config.define?.__VUE_PROD_DEVTOOLS__)) ??
                false,
              __VUE_PROD_HYDRATION_MISMATCH_DETAILS__:
                (options.value.features?.prodHydrationMismatchDetails ||
                  parseDefine(
                    config.define?.__VUE_PROD_HYDRATION_MISMATCH_DETAILS__,
                  )) ??
                false,
            },
            ssr: {
              // @ts-ignore -- config.legacy.buildSsrCjsExternalHeuristics will be removed in Vite 5
              external: config.legacy?.buildSsrCjsExternalHeuristics
                ? ['vue', '@vue/server-renderer']
                : [],
            },
          }
        },

        configResolved(config) {
          // `dev.sourcemap` exists in Vite 8.4+
          const devSourcemap = config.dev?.sourcemap
          const devSourcemapCss =
            typeof devSourcemap === 'object' ? devSourcemap.css : devSourcemap

          options.value = {
            ...options.value,
            root: config.root,
            viteConfig: config,
            sourceMap: config.command !== 'build' || !!config.build.sourcemap,
            cssDevSourcemap:
              devSourcemapCss ?? config.css?.devSourcemap ?? false,
            isProduction: config.isProduction,
            compiler: options.value.compiler || resolveCompiler(config.root),
            devToolsEnabled: !!(
              options.value.features.prodDevtools ||
              config.define!.__VUE_PROD_DEVTOOLS__ ||
              !config.isProduction
            ),
          }

          // #507 suppress warnings for non-recognized pseudo selectors from lightningcss
          const _warn = config.logger.warn
          config.logger.warn = (...args) => {
            const msg = args[0]
            if (lightningcssPseudoWarningRE.test(msg)) {
              return
            }
            _warn(...args)
          }

          transformCachedModule =
            config.command === 'build' &&
            options.value.sourceMap &&
            config.build.watch != null
        },

        shouldTransformCachedModule({ id }) {
          const envConfig = getEnvironmentConfig(this)
          const shouldTransform =
            envConfig?.command == null
              ? transformCachedModule
              : envConfig.command === 'build' &&
                !!envConfig.build?.sourcemap &&
                envConfig.build?.watch != null
          return shouldTransform && !!parseVueRequest(id).query.vue
        },

        configureServer(server) {
          options.value.devServer = server
        },
      },

      rollup: {
        api,
      },

      rolldown: {
        api,
        options(opt) {
          opt.moduleTypes ||= {}
          opt.moduleTypes.vue ||= 'js'
        },
      },

      farm: {
        config(config) {
          return {
            compilation: {
              resolve: {
                dedupe:
                  config.compilation?.output?.targetEnv === 'node'
                    ? []
                    : ['vue'],
              },
              define: {
                __VUE_OPTIONS_API__: !!(
                  (options.value.features?.optionsAPI ?? true) ||
                  config?.compilation?.define?.__VUE_OPTIONS_API__
                ),
                __VUE_PROD_DEVTOOLS__: !!(
                  options.value.features?.prodDevtools ||
                  config?.compilation?.define?.__VUE_PROD_DEVTOOLS__
                ),
                __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: !!(
                  options.value.features?.prodHydrationMismatchDetails ||
                  config?.compilation?.define
                    ?.__VUE_PROD_HYDRATION_MISMATCH_DETAILS__
                ),
              },
            },
          }
        },

        configResolved(config) {
          options.value = {
            ...options.value,
            root: config.root as string,
            sourceMap: config.compilation?.sourcemap as boolean,
            cssDevSourcemap: config.compilation?.sourcemap as boolean,
            isProduction: config.compilation?.mode === 'production',
            compiler:
              options.value.compiler || resolveCompiler(config.root as string),
            devToolsEnabled: !!(
              options.value.features.prodDevtools ||
              config.compilation?.define?.__VUE_PROD_DEVTOOLS__ ||
              config.compilation?.mode !== 'production'
            ),
          }
        },

        configureServer(server: Server) {
          const {
            config: {
              compilation: {
                // @ts-ignore
                output: { publicPath },
              },
            },
          } = server
          // @ts-ignore
          options.value.devServer = Object.assign(server, {
            config: { ...server.config, base: publicPath },
          })
        },

        updateModules: {
          async executor({ paths }, context) {
            // the changed files themselves always have to be updated
            const updates = new Map(paths)

            const getModulesByFile = (file: string) =>
              context!.viteGetModulesByFile(file).map((mod) => ({
                ...mod,
                // `context.viteGetImporters` aborts the process for some ids
                importers: new Set(),
              }))

            for (const [file, type] of paths) {
              const filename = normalizePath(file)
              options.value.devServer?.ws.send({
                type: 'custom',
                event: 'file-changed',
                data: { file: filename },
              })
              options.value.compiler.invalidateTypeCache?.(filename)

              // Farm only passes the changed paths, so provide the parts of
              // Vite's `HmrContext` that the shared HMR logic relies on
              const ctx = {
                file: filename,
                modules: getModulesByFile(filename),
                read: () => fs.promises.readFile(filename, 'utf8'),
                server: { moduleGraph: { getModulesByFile } },
              } as unknown as HmrContext

              const affected: ModuleNode[] = []
              if (typeDepToSFCMap.has(filename)) {
                affected.push(
                  ...handleTypeDepChange(typeDepToSFCMap.get(filename)!, ctx),
                )
              }
              if (type !== 'removed' && filter.value(filename)) {
                try {
                  const modules = await handleHotUpdate(
                    ctx,
                    options.value,
                    customElementFilter.value(filename),
                  )
                  if (modules) affected.push(...modules)
                } catch {
                  // Farm aborts the process if this hook throws. Syntax errors
                  // are reported when the module is transformed again.
                }
              }

              for (const { id } of affected) {
                if (id && !updates.has(id)) updates.set(id, 'updated')
              }
            }

            return [...updates]
          },
        },
      },

      bun: {
        // Bun doesn't know preprocessor extensions such as `.scss`, and would
        // parse the compiled styles as JS
        loader: (_code, id) =>
          (parseVueRequest(id).query.type === 'style'
            ? 'css'
            : undefined) as Loader,
      },

      buildStart() {
        const compiler = (options.value.compiler =
          options.value.compiler || resolveCompiler(options.value.root))

        if (compiler.invalidateTypeCache) {
          options.value.devServer?.watcher.on('unlink', (file) => {
            compiler.invalidateTypeCache(file)
          })
        }
      },

      resolveId(id, importer) {
        // component export helper
        if (normalizePath(id) === EXPORT_HELPER_ID) {
          return id
        }
        // serve sub-part requests (*?vue) as virtual modules
        const { filename, query } = parseVueRequest(id)
        if (!query.vue) return

        // Unlike Vite, Rollup and Rolldown don't resolve the path before
        // plugins see it, so a relative `src` would be read from cwd.
        if (query.src && importer && filename.startsWith('.')) {
          const owner = parseVueRequest(importer).filename
          return (
            path.resolve(path.dirname(owner), filename) +
            id.slice(filename.length)
          )
        }
        return id
      },

      loadInclude(id) {
        if (id === EXPORT_HELPER_ID) return true

        const { query } = parseVueRequest(id)
        return query.vue
      },

      load(id) {
        if (id === EXPORT_HELPER_ID) {
          return helperCode
        }

        const { filename, query } = parseVueRequest(id)
        // select corresponding block for sub-part virtual modules
        if (!query.vue) return

        const envConfig = getEnvironmentConfig(this)
        const envOptions = resolveEnvironmentOptions(options.value, envConfig)
        if (query.src) {
          assertFileLoadingAllowed(envOptions, envConfig, filename)
          try {
            return fs.readFileSync(filename, 'utf8')
          } catch (error) {
            const owner = getSrcDescriptor(filename, query)?.filename
            const suffix = owner ? ` imported by ${owner}` : ''
            throw new Error(
              `Failed to load ${query.type || 'block'} src "${filename}"${suffix}: ${error instanceof Error ? error.message : String(error)}`,
              { cause: error },
            )
          }
        }
        const descriptor = getDescriptor(filename, envOptions, envConfig)!
        let block: SFCBlock | null | undefined
        switch (query.type) {
          case 'script': {
            // handle <script> + <script setup> merge via compileScript()
            block = resolveScriptBlock(
              meta.framework,
              descriptor,
              envOptions,
              customElementFilter.value(filename),
            )

            break
          }
          case 'template': {
            block = descriptor.template!

            break
          }
          case 'style': {
            block = descriptor.styles[query.index!]

            break
          }
          default:
            if (query.index != null) {
              block = descriptor.customBlocks[query.index]
            }
        }
        if (block) {
          return {
            code: block.content,
            map: (envOptions.sourceMap ? block.map : undefined) as any,
          }
        }
      },

      transformInclude(id) {
        const { filename, query } = parseVueRequest(id)
        if (query.raw || query.url) return false
        if (!filter.value(filename) && !query.vue) return false

        return true
      },

      transform(code, id) {
        const { filename, query } = parseVueRequest(id)

        const envConfig = getEnvironmentConfig(this)
        const envOptions = resolveEnvironmentOptions(options.value, envConfig)
        const context: Context = {
          ...meta,
          environmentConfig: envConfig,
          error: this.error.bind(this),
          warn: this.warn.bind(this),
          // @ts-expect-error resolve may not exist on this
          resolve: this.resolve?.bind(this),
        }

        if (query.vue) {
          // sub block request
          const descriptor: ExtendedSFCDescriptor = query.src
            ? getSrcDescriptor(filename, query) ||
              getTempSrcDescriptor(filename, query)
            : getDescriptor(filename, envOptions, envConfig)!

          if (query.src) {
            this.addWatchFile(filename)
          }

          if (query.type === 'template') {
            return transformTemplateAsModule(
              code,
              filename,
              descriptor,
              envOptions,
              context,
              customElementFilter.value(filename),
            )
          } else if (query.type === 'style') {
            return transformStyle(
              code,
              descriptor,
              Number(query.index || 0),
              envOptions,
              this,
              filename,
            )
          }
        } else {
          // main request
          return transformMain(
            code,
            filename,
            envOptions,
            context,
            customElementFilter.value(filename),
          )
        }
      },
    }
  })
