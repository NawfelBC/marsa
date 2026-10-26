import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FakeStorage } from './fake';
import { createStorage, localStorageRoot } from './factory';
import { LocalStorage } from './local';

const dirs: string[] = [];
afterAll(async () => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe.each([
  [
    'local',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'marsa-storage-'));
      dirs.push(dir);
      return new LocalStorage(dir);
    },
  ],
  ['fake', async () => new FakeStorage()],
])('%s storage', (_name, make) => {
  it('stores, reads and deletes bytes with their content type', async () => {
    const storage = await make();
    const bytes = new TextEncoder().encode('%PDF-1.4 sample');
    await storage.put('t1/KCS-10318/bl.pdf', bytes, 'application/pdf');
    expect(await storage.get('t1/KCS-10318/bl.pdf')).toEqual({ bytes, contentType: 'application/pdf' });
    await storage.delete('t1/KCS-10318/bl.pdf');
    expect(await storage.get('t1/KCS-10318/bl.pdf')).toBeNull();
  });

  it('refuses keys that could leave the storage root', async () => {
    const storage = await make();
    for (const key of ['../etc/passwd', '/abs/path', 'a/../../b', 'a//b', '', 'a/b.pdf.type']) {
      await expect(storage.put(key, new Uint8Array(), 'text/plain')).rejects.toThrow(/Unsafe storage key/);
    }
  });
});

describe('createStorage', () => {
  it('builds the local driver, and the Azure driver only with its connection string', () => {
    expect(createStorage({ STORAGE_DRIVER: 'local', STORAGE_LOCAL_PATH: './storage' }).id).toBe(
      'storage/local',
    );
    expect(() => createStorage({ STORAGE_DRIVER: 'azure', STORAGE_LOCAL_PATH: './storage' })).toThrow(
      /needs AZURE_STORAGE_CONNECTION_STRING/,
    );
    expect(
      createStorage({
        STORAGE_DRIVER: 'azure',
        STORAGE_LOCAL_PATH: './storage',
        AZURE_STORAGE_CONNECTION_STRING:
          'DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=a2V5;BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1;',
      }).id,
    ).toBe('storage/azure');
  });
});

describe('localStorageRoot', () => {
  it('puts a relative path at the repository root, whichever app runs, and keeps absolute paths', () => {
    const root = new URL('../../../../', import.meta.url).pathname.replace(/\/$/, '');
    expect(localStorageRoot('./storage', join(root, 'apps', 'web'))).toBe(join(root, 'storage'));
    expect(localStorageRoot('./storage', join(root, 'apps', 'worker'))).toBe(join(root, 'storage'));
    expect(localStorageRoot('/var/marsa/files', join(root, 'apps', 'web'))).toBe('/var/marsa/files');
    expect(localStorageRoot('files', '/')).toBe('/files');
  });
});
