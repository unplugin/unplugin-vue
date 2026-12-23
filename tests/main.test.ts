import { realpathSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer, normalizePath, build as viteBuild } from 'vite'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import * as compiler from 'vue/compiler-sfc'
import Vue from '../src/vite.ts'
import type { Options } from '../src/api.ts'

let root: string

async function createTempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'unplugin-vue-'))
  // expand symlinks and Windows short paths (e.g. `RUNNER~1`)
  return normalizePath(realpathSync.native(dir))
}

beforeEach(async () => {
  root = await createTempDir()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

async function build(source: string, options: Options = {}) {
  // inline templates are only used in production builds
  vi.stubEnv('NODE_ENV', 'production')
  const warnings: any[] = []
  await writeFile(path.join(root, 'App.vue'), source)
  const result: any = await viteBuild({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [Vue({ compiler, ...options })],
    build: {
      write: false,
      minify: false,
      lib: { entry: 'App.vue', formats: ['es'], cssFileName: 'style' },
      rolldownOptions: {
        external: ['vue'],
        onLog: (_level, log) => {
          warnings.push(log)
        },
      },
    },
  })
  return { code: result[0].output[0].code as string, warnings }
}

describe('build', () => {
  test('forwards inline template warnings', async () => {
    const { warnings } = await build(
      `<script setup>
const a = 1
</script>
<template>
  <p>{{ a }}</p>
</template>`,
      {
        template: {
          compilerOptions: {
            nodeTransforms: [
              (node, context) => {
                if (node.type === 0 /* ROOT */) {
                  // eslint-disable-next-line unicorn/better-dom-traversing -- not DOM
                  const { loc } = node.children[0]
                  context.onWarn({
                    name: 'warn',
                    message: 'custom warning',
                    code: 0,
                    loc,
                  })
                }
              },
            ],
          },
        },
      },
    )
    const warning = warnings.find((w) => w.message.includes('custom warning'))
    expect(warning).toBeDefined()
    expect(warning.loc).toMatchObject({ line: 5, column: 2 })
  })

  test('reports the location of inline template errors', async () => {
    await expect(
      build(
        `<script setup>
const a = 1
</script>
<template><p v-if /></template>`,
      ),
    ).rejects.toThrow('v-if/v-else-if is missing expression')
  })

  test('transpiles template TypeScript with an external script', async () => {
    await writeFile(path.join(root, 'app.ts'), 'export default {}')
    const { code } = await build(
      `<script lang="ts" src="./app.ts"></script>
<template><p>{{ (foo as string) }}</p></template>`,
    )
    expect(code).not.toContain('as string')
  })

  test('respects componentIdGenerator', async () => {
    const { code } = await build(
      `<script setup>
const a = 1
</script>
<template><p>{{ a }}</p></template>
<style scoped>p { color: red }</style>`,
      { features: { componentIdGenerator: () => 'custom' } },
    )
    expect(code).toContain('data-v-custom')
  })

  test('respects `features.customElement: false`', async () => {
    const source = `<script setup>
const a = 1
</script>
<template><p>{{ a }}</p></template>
<style>p { color: red }</style>`
    await writeFile(path.join(root, 'Foo.ce.vue'), source)
    const wrapper = `<script>export { default } from './Foo.ce.vue'</script>`
    const entry = wrapper.replace('export { default } from', 'import Foo from')
    const app = entry.replace('</script>', ';export default Foo</script>')
    expect((await build(app)).code).toContain('styles')
    expect(
      (await build(app, { features: { customElement: false } })).code,
    ).not.toContain('styles')
  })
})

test('dev server denies files outside of `server.fs.allow`', async () => {
  const outside = await createTempDir()
  const file = path.posix.join(outside, 'Secret.vue')
  await writeFile(file, '<template>secret</template>')
  await writeFile(
    path.join(root, 'App.vue'),
    '<template><p>hi</p></template><style>p { color: red }</style>',
  )
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false, fs: { allow: [root] } },
    optimizeDeps: { noDiscovery: true },
    plugins: [Vue({ compiler })],
  })
  try {
    const query = '?vue&type=template&lang.js'
    const { pluginContainer } = server.environments.client
    await expect(pluginContainer.load(file + query)).rejects.toThrow(
      'Denied ID',
    )
    await expect(
      pluginContainer.load(
        `${path.posix.join(root, 'App.vue')}?vue&type=style&index=0&lang.css`,
      ),
    ).resolves.toMatchObject({ code: 'p { color: red }' })
  } finally {
    await server.close()
    await rm(outside, { recursive: true, force: true })
  }
})
