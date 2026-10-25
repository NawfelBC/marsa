import { assertSafeKey, type FileStorage, type StoredObject } from './types';

/** In-memory storage for tests. */
export class FakeStorage implements FileStorage {
  readonly id = 'storage/fake';
  readonly objects = new Map<string, StoredObject>();

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    assertSafeKey(key);
    this.objects.set(key, { bytes, contentType });
  }

  async get(key: string): Promise<StoredObject | null> {
    assertSafeKey(key);
    return this.objects.get(key) ?? null;
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}
