import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { normalizePath } from 'vite'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import * as compiler from 'vue/compiler-sfc'
import { plugin } from '../src/core/index.ts'
import type { CompilationContext, JsPlugin, Server } from '@farmfe/core'

const source = `<script setup>
const msg = 'hello'
</script>
<template><h1>{{ msg }}</h1></template>
<style>h1 { color: red }</style>
`

describe('farm updateModules', () => {
  let root: string
  let file: string
  let styleId: string
  let update: (
    type?: 'updated' | 'removed',
  ) => Promise<[string, string][] | null | undefined | void>

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'unplugin-vue-farm-'))
    file = normalizePath(path.join(root, 'App.vue'))
    styleId = `${file}?vue&type=style&index=0&lang.css`
    await writeFile(file, source)

    const farm = plugin.farm({ root, compiler }) as JsPlugin
    const context = {
      viteGetModulesByFile: (file: string) =>
        [file, styleId].map((id) => ({ id, url: id, file, type: 'js' })),
      warn() {},
      error(message: string) {
        throw new Error(message)
      },
    } as unknown as CompilationContext

    // the HMR descriptor cache is only populated with a dev server
    await farm.configureServer!({
      config: { compilation: { output: { publicPath: '/' } }, server: {} },
      ws: { send() {} },
    } as unknown as Server)

    // populate the descriptor caches
    await farm.transform!.executor(
      {
        resolvedPath: file,
        content: source,
        moduleType: 'js',
        query: [],
        meta: {},
        moduleId: file,
        sourceMapChain: [],
      },
      context,
    )
    update = async (type = 'updated') =>
      await farm.updateModules!.executor({ paths: [[file, type]] }, context)
  })

  afterEach(() => rm(root, { recursive: true, force: true }))

  test('template change', async () => {
    await writeFile(file, source.replace('<h1>', '<h1 id="a">'))
    expect(await update()).toEqual([[file, 'updated']])
  })

  test('style change also updates the style module', async () => {
    await writeFile(file, source.replace('red', 'blue'))
    expect(await update()).toEqual([
      [file, 'updated'],
      [styleId, 'updated'],
    ])
  })

  test('does not throw on syntax errors', async () => {
    await writeFile(file, source.replace('msg =', 'msg = ='))
    expect(await update()).toEqual([[file, 'updated']])
  })

  test('removed file', async () => {
    await rm(file)
    expect(await update('removed')).toEqual([[file, 'removed']])
  })
})
