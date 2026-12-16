import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import {
  assertValidProductMediaKey,
  PRODUCT_MEDIA_KEY_PATTERN,
  type MediaStoragePort,
  type StoredMediaObject,
} from './media-storage.port.js';

const DEFAULT_SUPABASE_TIMEOUT_MS = 10_000;

export interface SupabaseMediaStorageOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  bucket: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function encodeObjectPath(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export class SupabaseMediaStorage implements MediaStoragePort {
  public readonly driver = 'supabase' as const;
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly bucket: string;
  private readonly encodedBucket: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: SupabaseMediaStorageOptions) {
    this.baseUrl = options.supabaseUrl.trim().replace(/\/+$/, '');
    this.serviceRoleKey = options.serviceRoleKey;
    this.bucket = options.bucket.trim();
    this.encodedBucket = encodeURIComponent(this.bucket);
    this.fetchImpl = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SUPABASE_TIMEOUT_MS;
  }

  private buildObjectUrl(key: string): string {
    return `${this.baseUrl}/storage/v1/object/${this.encodedBucket}/${encodeObjectPath(key)}`;
  }

  private buildPublicUrl(key: string): string {
    return `${this.baseUrl}/storage/v1/object/public/${this.encodedBucket}/${encodeObjectPath(key)}`;
  }

  async uploadProductImage(params: {
    key: string;
    buffer: Buffer;
    contentType: 'image/webp';
  }): Promise<StoredMediaObject> {
    const key = assertValidProductMediaKey(params.key);
    const targetUrl = this.buildObjectUrl(key);

    let response: Response;
    try {
      response = await this.fetchImpl(targetUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.serviceRoleKey}`,
          apikey: this.serviceRoleKey,
          'Content-Type': params.contentType,
          'Cache-Control': 'max-age=31536000',
          'x-upsert': 'true',
        },
        body: new Uint8Array(params.buffer),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new ServiceUnavailableError(
        'Failed to upload image to Supabase Storage.',
        'MEDIA_STORAGE_ERROR',
      );
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableError(
        'Failed to upload image to Supabase Storage.',
        'MEDIA_STORAGE_ERROR',
      );
    }

    await response.body?.cancel().catch(() => undefined);

    return {
      key,
      url: this.buildPublicUrl(key),
      contentType: 'image/webp',
      sizeBytes: params.buffer.length,
    };
  }

  async deleteByKey(key: string): Promise<boolean> {
    const validKey = assertValidProductMediaKey(key);
    const targetUrl = this.buildObjectUrl(validKey);

    let response: Response;
    try {
      response = await this.fetchImpl(targetUrl, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${this.serviceRoleKey}`,
          apikey: this.serviceRoleKey,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new ServiceUnavailableError(
        'Failed to delete image from Supabase Storage.',
        'MEDIA_STORAGE_ERROR',
      );
    }

    await response.body?.cancel().catch(() => undefined);

    if (response.status === 404) {
      return false;
    }

    if (!response.ok) {
      throw new ServiceUnavailableError(
        'Failed to delete image from Supabase Storage.',
        'MEDIA_STORAGE_ERROR',
      );
    }

    return true;
  }

  extractManagedKey(imageUrl: string | null | undefined): string | null {
    if (!imageUrl) {
      return null;
    }
    const trimmed = imageUrl.trim();
    const prefixes = [
      `${this.baseUrl}/storage/v1/object/public/${this.encodedBucket}/`,
      `${this.baseUrl}/storage/v1/object/public/${this.bucket}/`,
    ];

    for (const prefix of prefixes) {
      if (trimmed.startsWith(prefix)) {
        const candidate = trimmed.slice(prefix.length);
        return PRODUCT_MEDIA_KEY_PATTERN.test(candidate) ? candidate : null;
      }
    }

    return null;
  }
}
