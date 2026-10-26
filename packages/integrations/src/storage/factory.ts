import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { Env } from '@marsa/core/env';
import { AzureBlobStorage } from './azure';
import { LocalStorage } from './local';
import type { FileStorage } from './types';

/**
 * Where a relative STORAGE_LOCAL_PATH lives: the repository root when there is one, so the web app
 * (run from apps/web) and the worker (run from apps/worker) share one folder; else the working directory.
 */
export function localStorageRoot(path: string, from: string = process.cwd()): string {
  if (isAbsolute(path)) return path;
  let dir = from;
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return join(dir, path);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(from, path);
}

/** The storage configured by the environment (STORAGE_DRIVER). */
export function createStorage(
  env: Pick<Env, 'STORAGE_DRIVER' | 'STORAGE_LOCAL_PATH' | 'AZURE_STORAGE_CONNECTION_STRING'>,
): FileStorage {
  if (env.STORAGE_DRIVER === 'azure') {
    if (!env.AZURE_STORAGE_CONNECTION_STRING)
      throw new Error('STORAGE_DRIVER=azure needs AZURE_STORAGE_CONNECTION_STRING');
    return new AzureBlobStorage(env.AZURE_STORAGE_CONNECTION_STRING);
  }
  return new LocalStorage(localStorageRoot(env.STORAGE_LOCAL_PATH));
}
