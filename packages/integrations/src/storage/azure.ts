import { BlobServiceClient, RestError, type ContainerClient } from '@azure/storage-blob';
import { assertSafeKey, type FileStorage, type StoredObject } from './types';

// Files in Azure Blob Storage (04-architecture §8, production): one private container, keys as blob
// names. Nothing is ever public; the app serves files through its authenticated route.

export class AzureBlobStorage implements FileStorage {
  readonly id = 'storage/azure';
  private readonly container: ContainerClient;
  private ready: Promise<unknown> | null = null;

  constructor(connectionString: string, containerName = 'files') {
    this.container =
      BlobServiceClient.fromConnectionString(connectionString).getContainerClient(containerName);
  }

  /** Made by Terraform in production; created here when missing (local Azurite, a new account). */
  private ensure(): Promise<unknown> {
    this.ready ??= this.container.createIfNotExists().catch((error: unknown) => {
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    assertSafeKey(key);
    await this.ensure();
    await this.container
      .getBlockBlobClient(key)
      .uploadData(bytes, { blobHTTPHeaders: { blobContentType: contentType } });
  }

  async get(key: string): Promise<StoredObject | null> {
    assertSafeKey(key);
    try {
      const blob = this.container.getBlockBlobClient(key);
      const [bytes, properties] = await Promise.all([blob.downloadToBuffer(), blob.getProperties()]);
      return {
        bytes: new Uint8Array(bytes),
        contentType: properties.contentType ?? 'application/octet-stream',
      };
    } catch (error) {
      if (error instanceof RestError && error.statusCode === 404) return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    await this.container.getBlockBlobClient(key).deleteIfExists();
  }
}
