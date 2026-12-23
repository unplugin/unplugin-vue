import path from 'node:path'
import process from 'node:process'
import {
  normalizePath,
  rolldownBuild,
  rollupBuild,
  testFixtures,
} from '@sxzz/test-utils'
import ViteVue from '@vitejs/plugin-vue'
import Oxc from 'unplugin-oxc/rollup'
import { describe, expect } from 'vitest'
import * as vueCompiler from 'vue/compiler-sfc'
import Vue from '../src/rollup.ts'
import type { Options } from '../src/api.ts'

async function getCode(
  bundler: 'rollup' | 'rolldown',
  file: string,
  plugin: any,
) {
  if (bundler === 'rollup') {
    return (
      await rollupBuild(
        file,
        [plugin, Oxc()],
        { external: ['vue'] },
        { sourcemap: false },
      )
    ).snapshot
  }

  return (
    await rolldownBuild(
      file,
      [plugin],
      { external: ['vue'] },
      { sourcemap: false, minify: true },
    )
  ).snapshot
}

function createPlugins(opt: Options & { root: string }) {
  const vite = ViteVue(opt)
  // @ts-expect-error
  vite.configResolved!({
    root: opt.root,
    command: 'build',
    isProduction: opt.isProduction,
    build: {
      sourcemap: false,
    },
    define: {},
    logger: {},
  } as any)
  // Rollup 5 doesn't match `\0`-prefixed ids against hook filters, so the
  // export helper would be left external. The handlers check the id as well.
  for (const hook of [vite.resolveId, vite.load] as any[]) {
    delete hook.filter
  }
  return {
    unplugin: Vue(opt),
    vite,
  }
}

describe.each(['rollup', 'rolldown'] as const)('%s', async (bundler) => {
  await testFixtures(
    'tests/fixtures/*.{vue,js,ts}',
    async (args, id) => {
      const root = process.cwd()
      const { unplugin, vite } = createPlugins({
        root,
        compiler: vueCompiler,
        isProduction: args.isProduction,
      })

      const unpluginCode = await getCode(bundler, id, unplugin)
      // @vitejs/plugin-vue relies on Vite to resolve relative `src`,
      // so it can't build this fixture with plain Rollup/Rolldown
      if (!id.endsWith('sfc-src.vue')) {
        const relativeId = normalizePath(path.relative(root, id))
        // @vitejs/plugin-vue emits an absolute `__file` without a dev server
        const viteCode = (await getCode(bundler, id, vite)).replaceAll(
          /(["'`]__file["'`]\s*,\s*)(["'`]).*?\2/g,
          (_, prefix, quote) => `${prefix}${quote}${relativeId}${quote}`,
        )
        expect(unpluginCode).toBe(viteCode)
      }
      return unpluginCode
    },
    {
      params: [['isProduction', [true, false]]],
      promise: true,
      snapshot: bundler === 'rollup',
    },
  )
})
