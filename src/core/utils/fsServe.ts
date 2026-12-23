import path from 'node:path'
import {
  isFileLoadingAllowed,
  normalizePath,
  type ResolvedConfig,
  type ResolvedEnvironmentOptions,
} from 'vite'
import type { ResolvedOptions } from '../index.ts'

export type EnvironmentConfig = ResolvedConfig & ResolvedEnvironmentOptions

/**
 * Throw if `filename` is outside the dev server's `server.fs.allow` list.
 * Call this immediately before reading the file from disk.
 */
export function assertFileLoadingAllowed(
  { devServer, viteConfig }: ResolvedOptions,
  environmentConfig: EnvironmentConfig | undefined,
  filename: string,
): void {
  // `server.fs` is Vite-specific, other dev servers (e.g. Farm) don't have it
  if (!devServer || !viteConfig) return

  if (!path.isAbsolute(filename)) {
    throw new Error(
      `assertFileLoadingAllowed() called with relative filename: ${filename}`,
    )
  }

  if (
    isFileLoadingAllowed(
      environmentConfig ?? (devServer.config as EnvironmentConfig),
      normalizePath(filename),
    )
  ) {
    return
  }
  // Tag the error with `ERR_DENIED_ID` so Vite responds with a 403. Vite
  // versions that don't recognize this code fall back to a generic 500.
  const err: Error & { code?: string; id?: string } = new Error(
    `Denied ID ${filename}`,
  )
  err.code = 'ERR_DENIED_ID'
  err.id = filename
  throw err
}
