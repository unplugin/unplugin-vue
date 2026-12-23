// Temporary: find out why `vue` can't be resolved on Windows
import process from 'node:process'
import { build } from '@farmfe/core'
import Vue from 'unplugin-vue/farm'

const variant = process.argv[2]
const withVue = !variant.startsWith('no-plugin')
const plugins = withVue ? [Vue()].flat() : []
if (variant === 'plugin-no-dedupe') {
  for (const plugin of plugins) {
    const { config } = plugin
    if (!config) continue
    plugin.config = (...args) => {
      const result = config(...args)
      delete result.compilation.resolve
      return result
    }
  }
}
plugins.push({
  name: 'log',
  priority: 1000,
  configResolved(config) {
    console.log(variant, {
      root: config.root,
      cwd: process.cwd(),
      dedupe: config.compilation?.resolve?.dedupe,
    })
  },
})
await build({
  configFile: false,
  plugins,
  compilation: {
    input: withVue ? undefined : { index: './debug-entry.ts' },
    progress: false,
    persistentCache: false,
    resolve: variant === 'no-plugin-dedupe' ? { dedupe: ['vue'] } : {},
  },
})
