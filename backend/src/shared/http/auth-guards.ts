import type { FastifyRequest } from 'fastify';

import type { UserRole } from '../../modules/auth/auth.types.js';
import { ForbiddenError, UnauthorizedError } from '../errors/app-error.js';
import type { AccessTokenPayload } from '../security/jwt.js';
import type { AuthenticatedUser } from './fastify.d.js';

export const ADMIN_ONLY: readonly UserRole[] = ['admin'];
export const STAFF_OR_ADMIN: readonly UserRole[] = ['staff', 'admin'];

export interface AuthGuardsDeps {
  verifyAccessToken: (token: string) => Promise<AccessTokenPayload>;
  findActiveUserById: (id: string) => Promise<AuthenticatedUser | null>;
}

export interface AuthGuards {
  authenticate: (request: FastifyRequest) => Promise<void>;
  optionalAuthenticate: (request: FastifyRequest) => Promise<void>;
  requireRoles: (...roles: readonly UserRole[]) => (request: FastifyRequest) => Promise<void>;
}

export function extractBearerToken(authorizationHeader: string | undefined): {
  present: boolean;
  token: string | null;
} {
  if (authorizationHeader === undefined) {
    return { present: false, token: null };
  }

  const trimmed = authorizationHeader.trim();
  const match = /^Bearer\s+([^\s]+)$/i.exec(trimmed);
  if (!match?.[1]) {
    return { present: true, token: null };
  }

  return { present: true, token: match[1] };
}

export function createAuthGuards(deps: AuthGuardsDeps): AuthGuards {
  const verifyAndAttachUser = async (request: FastifyRequest, token: string): Promise<void> => {
    const payload = await deps.verifyAccessToken(token);
    const activeUser = await deps.findActiveUserById(payload.sub);
    if (!activeUser) {
      throw new UnauthorizedError('Account is disabled or no longer exists.', 'ACCOUNT_DISABLED');
    }
    request.authUser = activeUser;
  };

  const authenticate = async (request: FastifyRequest): Promise<void> => {
    const { present, token } = extractBearerToken(request.headers.authorization);
    if (!present) {
      throw new UnauthorizedError('Authentication required.', 'UNAUTHORIZED');
    }
    if (!token) {
      throw new UnauthorizedError('Invalid Authorization header format.', 'INVALID_AUTH_HEADER');
    }
    await verifyAndAttachUser(request, token);
  };

  const optionalAuthenticate = async (request: FastifyRequest): Promise<void> => {
    const { present, token } = extractBearerToken(request.headers.authorization);
    if (!present) {
      return;
    }
    if (!token) {
      throw new UnauthorizedError('Invalid Authorization header format.', 'INVALID_AUTH_HEADER');
    }
    await verifyAndAttachUser(request, token);
  };

  const requireRoles =
    (...roles: readonly UserRole[]) =>
    (request: FastifyRequest): Promise<void> => {
      if (!request.authUser) {
        return Promise.reject(new UnauthorizedError('Authentication required.', 'UNAUTHORIZED'));
      }
      if (!roles.includes(request.authUser.role)) {
        return Promise.reject(
          new ForbiddenError('You do not have permission to perform this action.', 'FORBIDDEN'),
        );
      }
      return Promise.resolve();
    };

  return {
    authenticate,
    optionalAuthenticate,
    requireRoles,
  };
}
