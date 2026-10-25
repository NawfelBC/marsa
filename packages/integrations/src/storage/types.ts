// File storage (04-architecture §8): attachments, uploads and generated files, addressed by key. The
// database row (`files`) holds the metadata and the tenant; storage only holds bytes.

export interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
}

export interface FileStorage {
  readonly id: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** The object, or null when nothing is stored under the key. */
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
}

/** Keys are relative paths of safe segments; no traversal, no absolute paths. */
export function assertSafeKey(key: string): void {
  // ".type" is reserved for the local driver's content-type sidecar.
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/.test(key) ||
    key.includes('..') ||
    key.endsWith('.type')
  ) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
}
