import { BadRequestError } from '../../shared/errors/app-error.js';

export const PRODUCT_MEDIA_FILENAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
export const PRODUCT_MEDIA_KEY_PATTERN =
  /^products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;

export type MediaStorageDriver = 'local' | 'supabase';

export interface StoredMediaObject {
  key: string;
  url: string;
  contentType: 'image/webp';
  sizeBytes: number;
}

export interface MediaStoragePort {
  readonly driver: MediaStorageDriver;
  uploadProductImage(params: {
    key: string;
    buffer: Buffer;
    contentType: 'image/webp';
  }): Promise<StoredMediaObject>;
  deleteByKey(key: string): Promise<boolean>;
  extractManagedKey(imageUrl: string | null | undefined): string | null;
  readProductImage?(filename: string): Promise<Buffer | null>;
}

export function assertValidProductMediaKey(key: string): string {
  if (!PRODUCT_MEDIA_KEY_PATTERN.test(key)) {
    throw new BadRequestError('Invalid product media key.', 'INVALID_MEDIA_KEY');
  }
  return key;
}

export function assertValidProductMediaFilename(filename: string): string {
  if (!PRODUCT_MEDIA_FILENAME_PATTERN.test(filename)) {
    throw new BadRequestError('Invalid product media filename.', 'INVALID_MEDIA_KEY');
  }
  return filename;
}
