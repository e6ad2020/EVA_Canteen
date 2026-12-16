export interface AppErrorOptions {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  isOperational?: boolean;
  cause?: unknown;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;
  public readonly isOperational: boolean;

  constructor(options: AppErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = this.constructor.name;
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.details = options.details;
    this.isOperational = options.isOperational ?? true;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Bad request.', code = 'BAD_REQUEST', details?: unknown) {
    super({ statusCode: 400, code, message, details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required.', code = 'UNAUTHORIZED', details?: unknown) {
    super({ statusCode: 401, code, message, details });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Insufficient permissions.', code = 'FORBIDDEN', details?: unknown) {
    super({ statusCode: 403, code, message, details });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found.', code = 'NOT_FOUND', details?: unknown) {
    super({ statusCode: 404, code, message, details });
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict.', code = 'CONFLICT', details?: unknown) {
    super({ statusCode: 409, code, message, details });
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed.', details?: unknown, code = 'VALIDATION_ERROR') {
    super({ statusCode: 422, code, message, details });
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests. Please try again later.', details?: unknown) {
    super({ statusCode: 429, code: 'RATE_LIMIT_EXCEEDED', message, details });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    message = 'Service temporarily unavailable.',
    code = 'SERVICE_UNAVAILABLE',
    details?: unknown,
  ) {
    super({ statusCode: 503, code, message, details });
  }
}
