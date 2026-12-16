import crypto from 'node:crypto';

import type { AuditLogger } from '../../infra/db/audit-logger.js';
import {
  assertValidProductMediaFilename,
  type MediaStoragePort,
} from '../../infra/storage/media-storage.port.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import type { RequestContext } from '../auth/auth.types.js';
import { processProductImage } from './image-processor.js';

export interface UploadedProductImageResult {
  key: string;
  url: string;
  contentType: 'image/webp';
  sizeBytes: number;
  width: number;
  height: number;
}

export interface MediaServiceDeps {
  mediaStorage: MediaStoragePort;
  auditLogger: AuditLogger;
}

export class MediaService {
  private readonly storage: MediaStoragePort;
  private readonly audit: AuditLogger;

  constructor(deps: MediaServiceDeps) {
    this.storage = deps.mediaStorage;
    this.audit = deps.auditLogger;
  }

  get driver(): MediaStoragePort['driver'] {
    return this.storage.driver;
  }

  async uploadProductImage(
    rawBuffer: Buffer,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<UploadedProductImageResult> {
    const processed = await processProductImage(rawBuffer);
    const key = `products/${crypto.randomUUID()}.webp`;

    const stored = await this.storage.uploadProductImage({
      key,
      buffer: processed.buffer,
      contentType: processed.contentType,
    });

    await this.audit.record({
      actorUserId,
      action: 'media.product_image_uploaded',
      entityType: 'media',
      entityId: stored.key,
      metadata: {
        driver: this.storage.driver,
        sizeBytes: stored.sizeBytes,
        width: processed.width,
        height: processed.height,
      },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });

    return {
      key: stored.key,
      url: stored.url,
      contentType: stored.contentType,
      sizeBytes: stored.sizeBytes,
      width: processed.width,
      height: processed.height,
    };
  }

  async deleteProductImageByFilename(
    filename: string,
    actorUserId: string,
    ctx: RequestContext,
  ): Promise<{ deleted: true; key: string }> {
    const validFilename = assertValidProductMediaFilename(filename);
    const key = `products/${validFilename}`;

    const deleted = await this.storage.deleteByKey(key);
    if (!deleted) {
      throw new NotFoundError('Media object not found.', 'MEDIA_NOT_FOUND');
    }

    await this.audit.record({
      actorUserId,
      action: 'media.product_image_deleted',
      entityType: 'media',
      entityId: key,
      metadata: {
        driver: this.storage.driver,
      },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });

    return {
      deleted: true,
      key,
    };
  }

  async cleanupOrphanedProductImage(imageUrl: string | null | undefined): Promise<boolean> {
    const managedKey = this.storage.extractManagedKey(imageUrl);
    if (!managedKey) {
      return false;
    }
    return this.storage.deleteByKey(managedKey);
  }

  async readLocalProductImage(filename: string): Promise<Buffer | null> {
    if (!this.storage.readProductImage) {
      return null;
    }
    return this.storage.readProductImage(filename);
  }
}
