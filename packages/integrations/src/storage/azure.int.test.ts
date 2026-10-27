import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AzureBlobStorage } from './azure';

// The Azure Blob driver against Azurite (the storage emulator): put, get with its content type, a key
// that is not there, delete twice, unsafe keys. Skipped without AZURITE_CONNECTION_STRING (CI runs it).

const connection = process.env.AZURITE_CONNECTION_STRING;

describe.skipIf(!connection)('Azure Blob storage (04-architecture §8)', () => {
  // The body runs even when skipped: no driver without a connection string (an empty one throws).
  const storage = connection
    ? new AzureBlobStorage(connection, `marsa-test-${randomUUID().slice(0, 8)}`)
    : (null as unknown as AzureBlobStorage);

  it('stores bytes with their type, finds nothing for an unknown key, deletes idempotently', async () => {
    const key = `tenants/t1/files/${randomUUID()}.pdf`;
    const bytes = new TextEncoder().encode('%PDF-1.4 marsa');
    await storage.put(key, bytes, 'application/pdf');
    expect(await storage.get(key)).toEqual({ bytes, contentType: 'application/pdf' });
    expect(await storage.get(`tenants/t1/files/${randomUUID()}.pdf`)).toBeNull();
    await storage.delete(key);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
  });

  it('refuses unsafe keys before calling Azure', async () => {
    await expect(storage.put('../secret', new Uint8Array(), 'text/plain')).rejects.toThrow(
      /Unsafe storage key/,
    );
    await expect(storage.get('/etc/passwd')).rejects.toThrow(/Unsafe storage key/);
  });
});
