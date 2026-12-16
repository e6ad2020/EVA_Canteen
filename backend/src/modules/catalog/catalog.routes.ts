import type { FastifyReply } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';

import { UnauthorizedError } from '../../shared/errors/app-error.js';
import { ADMIN_ONLY, type AuthGuards } from '../../shared/http/auth-guards.js';
import {
  bootstrapResponseSchema,
  bundleMutationResponseSchema,
  categoryMutationResponseSchema,
  configExportSchema,
  configImportBodySchema,
  configImportResponseSchema,
  createBundleBodySchema,
  createCategoryBodySchema,
  createProductBodySchema,
  deleteCatalogResourceResponseSchema,
  productMutationResponseSchema,
  reorderCategoriesBodySchema,
  reorderCategoriesResponseSchema,
  updateBundleBodySchema,
  updateCategoryBodySchema,
  updateProductBodySchema,
  uuidParamsSchema,
} from './catalog.schemas.js';
import type { CatalogService } from './catalog.service.js';

export interface CatalogRoutesOptions {
  catalogService: CatalogService;
  guards: AuthGuards;
}

function matchesIfNoneMatch(headerValue: string | string[] | undefined, etag: string): boolean {
  if (!headerValue) {
    return false;
  }
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  return raw
    .split(',')
    .map((part) => part.trim())
    .some((candidate) => candidate === '*' || candidate === etag);
}

export const catalogRoutes: FastifyPluginCallbackZod<CatalogRoutesOptions> = (app, opts, done) => {
  const { catalogService, guards } = opts;

  app.get(
    '/api/v1/bootstrap',
    {
      schema: {
        tags: ['Catalog'],
        summary:
          'Fetch full catalog, bundles, translations, and operational settings with ETag caching',
        response: {
          200: bootstrapResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const { payload, etag } = await catalogService.getBootstrap();

      reply.header('etag', etag);
      reply.header('cache-control', 'public, max-age=0, must-revalidate');

      if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
        return (reply as unknown as FastifyReply).status(304).send();
      }

      return reply.status(200).send(payload);
    },
  );

  app.post(
    '/api/v1/admin/categories',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Create a new menu category',
        security: [{ bearerAuth: [] }],
        body: createCategoryBodySchema,
        response: {
          201: categoryMutationResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const category = await catalogService.createCategory(request.body, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(201).send({ category });
    },
  );

  app.put(
    '/api/v1/admin/categories/order',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Reorder menu categories transactionally',
        security: [{ bearerAuth: [] }],
        body: reorderCategoriesBodySchema,
        response: {
          200: reorderCategoriesResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const categories = await catalogService.reorderCategories(
        request.body.categoryIds,
        request.authUser.id,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      return reply.status(200).send({ categories });
    },
  );

  app.patch(
    '/api/v1/admin/categories/:id',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Update a menu category',
        security: [{ bearerAuth: [] }],
        params: uuidParamsSchema,
        body: updateCategoryBodySchema,
        response: {
          200: categoryMutationResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const category = await catalogService.updateCategory(
        request.params.id,
        request.body,
        request.authUser.id,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      return reply.status(200).send({ category });
    },
  );

  app.delete(
    '/api/v1/admin/categories/:id',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Delete an empty non-archive category',
        security: [{ bearerAuth: [] }],
        params: uuidParamsSchema,
        response: {
          200: deleteCatalogResourceResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await catalogService.deleteCategory(request.params.id, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/admin/products',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Create a product',
        security: [{ bearerAuth: [] }],
        body: createProductBodySchema,
        response: {
          201: productMutationResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const product = await catalogService.createProduct(request.body, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(201).send({ product });
    },
  );

  app.patch(
    '/api/v1/admin/products/:id',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Update a product and schedule best-effort cleanup of replaced images',
        security: [{ bearerAuth: [] }],
        params: uuidParamsSchema,
        body: updateProductBodySchema,
        response: {
          200: productMutationResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const product = await catalogService.updateProduct(
        request.params.id,
        request.body,
        request.authUser.id,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      return reply.status(200).send({ product });
    },
  );

  app.delete(
    '/api/v1/admin/products/:id',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Delete a product and schedule best-effort cleanup of its managed image',
        security: [{ bearerAuth: [] }],
        params: uuidParamsSchema,
        response: {
          200: deleteCatalogResourceResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await catalogService.deleteProduct(request.params.id, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/admin/bundles',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Create a bundle or combo suggestion',
        security: [{ bearerAuth: [] }],
        body: createBundleBodySchema,
        response: {
          201: bundleMutationResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const bundle = await catalogService.createBundle(request.body, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(201).send({ bundle });
    },
  );

  app.patch(
    '/api/v1/admin/bundles/:id',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Update a bundle or combo suggestion',
        security: [{ bearerAuth: [] }],
        params: uuidParamsSchema,
        body: updateBundleBodySchema,
        response: {
          200: bundleMutationResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const bundle = await catalogService.updateBundle(
        request.params.id,
        request.body,
        request.authUser.id,
        {
          ipAddress: request.ip,
          requestId: request.id,
        },
      );
      return reply.status(200).send({ bundle });
    },
  );

  app.delete(
    '/api/v1/admin/bundles/:id',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Delete a bundle',
        security: [{ bearerAuth: [] }],
        params: uuidParamsSchema,
        response: {
          200: deleteCatalogResourceResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await catalogService.deleteBundle(request.params.id, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(200).send(result);
    },
  );

  app.get(
    '/api/v1/admin/config/export',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Export the full catalog, bundles, and translations configuration',
        security: [{ bearerAuth: [] }],
        response: {
          200: configExportSchema,
        },
      },
    },
    async (_request, reply) => {
      const exported = await catalogService.exportConfig();
      return reply.status(200).send(exported);
    },
  );

  app.post(
    '/api/v1/admin/config/import',
    {
      preHandler: [guards.authenticate, guards.requireRoles(...ADMIN_ONLY)],
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
      schema: {
        tags: ['Admin Catalog'],
        summary: 'Validate (dry-run) or transactionally import catalog configuration',
        security: [{ bearerAuth: [] }],
        body: configImportBodySchema,
        response: {
          200: configImportResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.authUser) {
        throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
      }
      const result = await catalogService.importConfig(request.body, request.authUser.id, {
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(200).send(result);
    },
  );

  done();
};
