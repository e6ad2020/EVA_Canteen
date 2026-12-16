import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { BadRequestError } from '../../shared/errors/app-error.js';
import {
  assertValidProductMediaFilename,
  assertValidProductMediaKey,
  PRODUCT_MEDIA_KEY_PATTERN,
  type MediaStoragePort,
  type StoredMediaObject,
} from './media-storage.port.js';

export interface LocalDiskMediaStorageOptions {
  uploadsDir: string;
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT';
}

export class LocalDiskMediaStorage implements MediaStoragePort {
  public readonly driver = 'local' as const;
  private readonly uploadsRoot: string;

  constructor(options: LocalDiskMediaStorageOptions) {
    this.uploadsRoot = path.resolve(options.uploadsDir);
  }

  private async resolveProductsDir(createIfMissing: boolean): Promise<string | null> {
    const productsDir = path.join(this.uploadsRoot, 'products');
    if (createIfMissing) {
      await fs.mkdir(productsDir, { recursive: true });
    }

    let rootReal: string;
    let productsReal: string;
    let productsStat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      rootReal = await fs.realpath(this.uploadsRoot);
      productsStat = await fs.lstat(productsDir);
      if (productsStat.isSymbolicLink() || !productsStat.isDirectory()) {
        throw new BadRequestError('Invalid media storage root directory.', 'INVALID_MEDIA_TARGET');
      }
      productsReal = await fs.realpath(productsDir);
    } catch (err) {
      if (!createIfMissing && isEnoent(err)) {
        return null;
      }
      throw err;
    }

    if (productsReal !== path.join(rootReal, 'products')) {
      throw new BadRequestError(
        'Media storage directory escaped allowlisted root.',
        'INVALID_MEDIA_TARGET',
      );
    }

    return productsReal;
  }

  private resolveSafeTargetPath(productsReal: string, filename: string): string {
    const targetPath = path.join(productsReal, filename);
    const relative = path.relative(productsReal, targetPath);
    if (
      relative !== filename ||
      relative.includes('/') ||
      relative.includes('\\') ||
      relative === '' ||
      relative.startsWith('..')
    ) {
      throw new BadRequestError('Invalid media target path.', 'INVALID_MEDIA_KEY');
    }
    return targetPath;
  }

  async uploadProductImage(params: {
    key: string;
    buffer: Buffer;
    contentType: 'image/webp';
  }): Promise<StoredMediaObject> {
    const key = assertValidProductMediaKey(params.key);
    const filename = assertValidProductMediaFilename(key.slice('products/'.length));

    const productsReal = await this.resolveProductsDir(true);
    if (!productsReal) {
      throw new Error('Failed to resolve uploads/products directory.');
    }

    const targetPath = this.resolveSafeTargetPath(productsReal, filename);
    const tempPath = path.join(productsReal, `.tmp-${crypto.randomUUID()}.webp`);

    try {
      await fs.writeFile(tempPath, params.buffer, { flag: 'wx' });
      await fs.rename(tempPath, targetPath);
    } catch (err) {
      await fs.unlink(tempPath).catch(() => undefined);
      throw err;
    }

    return {
      key,
      url: `/uploads/${key}`,
      contentType: 'image/webp',
      sizeBytes: params.buffer.length,
    };
  }

  async readProductImage(filename: string): Promise<Buffer | null> {
    const safeFilename = assertValidProductMediaFilename(filename);
    const productsReal = await this.resolveProductsDir(false);
    if (!productsReal) {
      return null;
    }

    const targetPath = this.resolveSafeTargetPath(productsReal, safeFilename);
    try {
      const stat = await fs.lstat(targetPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new BadRequestError('Invalid media target.', 'INVALID_MEDIA_TARGET');
      }
      const realTarget = await fs.realpath(targetPath);
      if (realTarget !== targetPath) {
        throw new BadRequestError('Media file escaped storage root.', 'INVALID_MEDIA_TARGET');
      }
      return await fs.readFile(realTarget);
    } catch (err) {
      if (isEnoent(err)) {
        return null;
      }
      throw err;
    }
  }

  async deleteByKey(key: string): Promise<boolean> {
    const validKey = assertValidProductMediaKey(key);
    const safeFilename = assertValidProductMediaFilename(validKey.slice('products/'.length));

    const productsReal = await this.resolveProductsDir(false);
    if (!productsReal) {
      return false;
    }

    const targetPath = this.resolveSafeTargetPath(productsReal, safeFilename);
    try {
      const stat = await fs.lstat(targetPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new BadRequestError(
          'Refusing to delete non-regular media file.',
          'INVALID_MEDIA_TARGET',
        );
      }
      await fs.unlink(targetPath);
      return true;
    } catch (err) {
      if (isEnoent(err)) {
        return false;
      }
      throw err;
    }
  }

  extractManagedKey(imageUrl: string | null | undefined): string | null {
    if (!imageUrl) {
      return null;
    }
    const trimmed = imageUrl.trim();
    if (trimmed.length === 0) {
      return null;
    }

    let pathname = trimmed;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      try {
        pathname = new URL(trimmed).pathname;
      } catch {
        return null;
      }
    }

    if (!pathname.startsWith('/uploads/')) {
      return null;
    }

    const key = pathname.slice('/uploads/'.length);
    return PRODUCT_MEDIA_KEY_PATTERN.test(key) ? key : null;
  }
}
