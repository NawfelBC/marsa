import type { Env } from '@marsa/core/env';
import { LocalStorage } from './local';
import type { FileStorage } from './types';

/** The storage configured by the environment (STORAGE_DRIVER). */
export function createStorage(env: Pick<Env, 'STORAGE_DRIVER' | 'STORAGE_LOCAL_PATH'>): FileStorage {
  if (env.STORAGE_DRIVER === 'azure') {
    // The Azure Blob driver arrives with the deployment milestone (M13).
    throw new Error('STORAGE_DRIVER=azure is not available yet; use local');
  }
  return new LocalStorage(env.STORAGE_LOCAL_PATH);
}
