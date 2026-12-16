import type { FastifyError, FastifyInstance } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';
import { z } from 'zod';

import { AppError } from './app-error.js';

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});

export type ErrorResponseBody = z.infer<typeof errorResponseSchema>;

function isFastifyErrorLike(err: unknown): err is FastifyError {
  return typeof err === 'object' && err !== null && ('statusCode' in err || 'validation' in err);
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    const body: ErrorResponseBody = {
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
        requestId: request.id,
      },
    };
    return reply.status(404).send(body);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        request.log.error({ err: error, event: 'app_error', code: error.code }, error.message);
      } else {
        request.log.warn(
          { event: 'client_error', code: error.code, statusCode: error.statusCode },
          error.message,
        );
      }

      const body: ErrorResponseBody = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
          requestId: request.id,
        },
      };
      return reply.status(error.statusCode).send(body);
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      const issues = error.validation.map((issue) => ({
        path: issue.instancePath || '/',
        message: issue.message ?? 'Invalid value',
      }));
      const body: ErrorResponseBody = {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details: { issues },
          requestId: request.id,
        },
      };
      return reply.status(422).send(body);
    }

    if (isResponseSerializationError(error)) {
      request.log.error(
        { err: error, event: 'response_serialization_error' },
        'Response payload failed schema serialization',
      );
      const body: ErrorResponseBody = {
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected internal error occurred.',
          requestId: request.id,
        },
      };
      return reply.status(500).send(body);
    }

    if (isFastifyErrorLike(error)) {
      if (error.statusCode === 429) {
        const body: ErrorResponseBody = {
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: error.message || 'Too many requests. Please try again later.',
            requestId: request.id,
          },
        };
        return reply.status(429).send(body);
      }

      if (error.validation) {
        const body: ErrorResponseBody = {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request validation failed.',
            details: { issues: error.validation },
            requestId: request.id,
          },
        };
        return reply.status(422).send(body);
      }

      const status = typeof error.statusCode === 'number' ? error.statusCode : 500;
      if (status >= 400 && status < 500) {
        const code =
          status === 400
            ? 'BAD_REQUEST'
            : status === 401
              ? 'UNAUTHORIZED'
              : status === 403
                ? 'FORBIDDEN'
                : status === 404
                  ? 'NOT_FOUND'
                  : status === 409
                    ? 'CONFLICT'
                    : status === 413
                      ? 'PAYLOAD_TOO_LARGE'
                      : status === 415
                        ? 'UNSUPPORTED_MEDIA_TYPE'
                        : 'CLIENT_ERROR';

        const body: ErrorResponseBody = {
          error: {
            code,
            message: error.message || 'Request failed.',
            requestId: request.id,
          },
        };
        return reply.status(status).send(body);
      }
    }

    request.log.error({ err: error, event: 'unhandled_error' }, 'Unhandled request error');
    const body: ErrorResponseBody = {
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred.',
        requestId: request.id,
      },
    };
    return reply.status(500).send(body);
  });
}
