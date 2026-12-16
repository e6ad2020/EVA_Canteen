import multipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { PRODUCT_MEDIA_FILENAME_PATTERN } from '../../infra/storage/media-storage.port.js';
import {
  AppError,
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from '../../shared/errors/app-error.js';
import { ADMIN_ONLY, type AuthGuards } from '../../shared/http/auth-guards.js';
import { MAX_IMAGE_BYTES } from './image-processor.js';
import type { MediaService } from './media.service.js';

export interface MediaRoutesOptions {
  mediaService: MediaService;
  guards: AuthGuards;
}

const uploadMediaResponseSchema = z.object({
  key: z.string(),
  url: z.string(),
  contentType: z.literal('image/webp'),
  sizeBytes: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

const deleteMediaParamsSchema = z.object({
  filename: z.string().regex(PRODUCT_MEDIA_FILENAME_PATTERN, 'Invalid product image filename.'),
});

const deleteMediaResponseSchema = z.object({
  deleted: z.literal(true),
  key: z.string(),
});

const localReadParamsSchema = z.object({
  filename: z.string(),
});

export const mediaRoutes: FastifyPluginAsyncZod<MediaRoutesOptions> = async (app, opts) => {
  const { mediaService, guards } = opts;

  await app.register(multipart, {
    limits: {
      fileSize: MAX_IMAGE_BYTES,
      files: 1,
      fields: 4,
      headerPairs: 50,
    },
  });

  app.post(
    '/api/v1/admin/media/products',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Media'],
        summary: 'Upload and sanitize a product image as WebP',
        consumes: ['multipart/form-data'],
        security: [{ bearerAuth: [] }],
        response: {
          201: uploadMediaResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }

      if (!request.isMultipart()) {
        throw new AppError({
          statusCode: 415,
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'Content-Type must be multipart/form-data.',
        });
      }

      const filePart = await request.file();
      if (!filePart) {
        throw new BadRequestError('An image file field is required.', 'MISSING_FILE');
      }

      const rawBuffer = await filePart.toBuffer();
      if (filePart.file.truncated) {
        throw new AppError({
          statusCode: 413,
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Image exceeds maximum allowed size of 5 MiB.',
        });
      }

      const result = await mediaService.uploadProductImage(rawBuffer, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(201).send(result);
    },
  );

  app.delete(
    '/api/v1/admin/media/products/:filename',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Media'],
        summary: 'Delete an uploaded product image',
        security: [{ bearerAuth: [] }],
        params: deleteMediaParamsSchema,
        response: {
          200: deleteMediaResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }

      const result = await mediaService.deleteProductImageByFilename(
        request.params.filename,
        request.authUser.id,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );

      return reply.status(200).send(result);
    },
  );

  if (mediaService.driver === 'local') {
    app.get(
      '/uploads/products/:filename',
      {
        schema: {
          hide: true,
          params: localReadParamsSchema,
        },
      },
      async (request, reply) => {
        const { filename } = request.params;
        if (!PRODUCT_MEDIA_FILENAME_PATTERN.test(filename)) {
          throw new NotFoundError('Media object not found.', 'MEDIA_NOT_FOUND');
        }

        const buffer = await mediaService.readLocalProductImage(filename);
        if (!buffer) {
          throw new NotFoundError('Media object not found.', 'MEDIA_NOT_FOUND');
        }

        return reply
          .status(200)
          .header('Content-Type', 'image/webp')
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Disposition', 'inline')
          .header('Cache-Control', 'public, max-age=31536000, immutable')
          .send(buffer);
      },
    );
  }
};
