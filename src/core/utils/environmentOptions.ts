import type { ResolvedOptions } from '../index.ts'
import type { BuildEnvironmentOptions, ConfigEnv } from 'vite'

export function resolveEnvironmentOptions(
  options: ResolvedOptions,
  environmentConfig?: {
    command?: ConfigEnv['command']
    build?: Pick<BuildEnvironmentOptions, 'sourcemap'>
  },
): ResolvedOptions {
  if (environmentConfig?.command == null) {
    return options
  }
  const sourceMap =
    environmentConfig.command !== 'build' ||
    !!environmentConfig.build?.sourcemap
  if (sourceMap === options.sourceMap) {
    return options
  }
  return { ...options, sourceMap }
}
