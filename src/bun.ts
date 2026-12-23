/**
 * This entry file is for Bun plugin. Requires Bun >= 1.2.22
 *
 * @module
 */

import unplugin from './index.ts'

/**
 * Bun plugin
 *
 * @example
 * ```ts
 * import Vue from 'unplugin-vue/bun'
 *
 * await Bun.build({
 *   entrypoints: ['./src/main.ts'],
 *   plugins: [Vue()],
 * })
 * ```
 */
const bun = unplugin.bun as typeof unplugin.bun
// eslint-disable-next-line import/no-default-export
export default bun
export { bun as 'module.exports' }
