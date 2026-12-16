import { z } from 'zod';

const parseBooleanFlag = (defaultValue: boolean) =>
  z
    .string()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val.trim() === '') {
        return defaultValue;
      }
      const normalized = val.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
        return true;
      }
      if (normalized === 'false' || normalized === '0' || normalized === 'no') {
        return false;
      }
      ctx.addIssue({
        code: 'custom',
        message: `Invalid boolean flag value "${val}". Expected true/false or 1/0.`,
      });
      return z.NEVER;
    });

const optionalNonEmptyString = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().trim().min(1).optional(),
);

const optionalUrlString = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.url().optional(),
);

const optionalEmailString = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.email().optional(),
);

const optionalMinString = (minLength: number) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().min(minLength).optional(),
  );

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().trim().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
    TRUST_PROXY: z.string().optional(),
    ENABLE_SWAGGER: z.string().optional(),

    DATABASE_URL: optionalNonEmptyString,
    DIRECT_URL: optionalNonEmptyString,
    DATABASE_SSL: z.enum(['auto', 'disable', 'require', 'verify-full']).default('auto'),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL: z
      .string()
      .trim()
      .regex(
        /^(?:\d+[smhd]|\d+)$/,
        'JWT_ACCESS_TTL must be a positive duration such as 15m, 900s, 1h, or 900',
      )
      .refine((val) => Number.parseInt(val, 10) > 0, 'JWT_ACCESS_TTL must be greater than zero')
      .default('15m'),
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000,http://localhost:8080')
      .transform((raw) =>
        raw
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      ),

    CANTEEN_TIMEZONE: z
      .string()
      .trim()
      .min(1)
      .default('Africa/Cairo')
      .refine((tz) => {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'CANTEEN_TIMEZONE must be a valid IANA timezone identifier'),

    MEDIA_STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
    LOCAL_UPLOADS_DIR: z.string().trim().min(1).default('./uploads'),
    SUPABASE_URL: optionalUrlString,
    SUPABASE_SERVICE_ROLE_KEY: optionalNonEmptyString,
    SUPABASE_STORAGE_BUCKET: z.string().trim().min(1).default('product-images'),

    FIREBASE_SERVICE_ACCOUNT_B64: optionalNonEmptyString,
    FIREBASE_SERVICE_ACCOUNT_JSON: optionalNonEmptyString,
    PUBLIC_APP_URL: optionalUrlString,

    BOOTSTRAP_ADMIN_EMAIL: optionalEmailString,
    BOOTSTRAP_ADMIN_PASSWORD: optionalMinString(8),
  })
  .transform((raw, ctx) => {
    const trustProxyResult = parseBooleanFlag(raw.NODE_ENV === 'production').safeParse(
      raw.TRUST_PROXY,
    );
    if (!trustProxyResult.success) {
      for (const issue of trustProxyResult.error.issues) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUST_PROXY'],
          message: issue.message,
        });
      }
      return z.NEVER;
    }

    const swaggerResult = parseBooleanFlag(raw.NODE_ENV !== 'production').safeParse(
      raw.ENABLE_SWAGGER,
    );
    if (!swaggerResult.success) {
      for (const issue of swaggerResult.error.issues) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENABLE_SWAGGER'],
          message: issue.message,
        });
      }
      return z.NEVER;
    }

    const logLevel = raw.LOG_LEVEL ?? (raw.NODE_ENV === 'test' ? 'silent' : 'info');

    return {
      ...raw,
      LOG_LEVEL: logLevel,
      TRUST_PROXY: trustProxyResult.data,
      ENABLE_SWAGGER: swaggerResult.data,
    };
  })
  .superRefine((env, ctx) => {
    const validatePgUrl = (field: 'DATABASE_URL' | 'DIRECT_URL', value: string | undefined) => {
      if (!value) {
        return;
      }
      try {
        const parsedUrl = new URL(value);
        if (parsedUrl.protocol !== 'postgres:' && parsedUrl.protocol !== 'postgresql:') {
          ctx.addIssue({
            code: 'custom',
            path: [field],
            message: `${field} must use postgres:// or postgresql:// scheme.`,
          });
        }
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `${field} must be a valid PostgreSQL connection URL.`,
        });
      }
    };

    if (env.NODE_ENV !== 'test' && !env.DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required outside test mode.',
      });
    }
    validatePgUrl('DATABASE_URL', env.DATABASE_URL);
    validatePgUrl('DIRECT_URL', env.DIRECT_URL);

    if (env.NODE_ENV === 'production') {
      if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_SECRET'],
          message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET in production.',
        });
      }
      if (env.JWT_ACCESS_SECRET.toLowerCase().includes('change-me')) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_ACCESS_SECRET'],
          message: 'JWT_ACCESS_SECRET must not contain placeholder text in production.',
        });
      }
      if (env.JWT_REFRESH_SECRET.toLowerCase().includes('change-me')) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_SECRET'],
          message: 'JWT_REFRESH_SECRET must not contain placeholder text in production.',
        });
      }
    }

    if (env.MEDIA_STORAGE_DRIVER === 'supabase') {
      if (!env.SUPABASE_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['SUPABASE_URL'],
          message: 'SUPABASE_URL is required when MEDIA_STORAGE_DRIVER=supabase.',
        });
      }
      if (!env.SUPABASE_SERVICE_ROLE_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['SUPABASE_SERVICE_ROLE_KEY'],
          message: 'SUPABASE_SERVICE_ROLE_KEY is required when MEDIA_STORAGE_DRIVER=supabase.',
        });
      }
      if (!env.SUPABASE_STORAGE_BUCKET) {
        ctx.addIssue({
          code: 'custom',
          path: ['SUPABASE_STORAGE_BUCKET'],
          message: 'SUPABASE_STORAGE_BUCKET is required when MEDIA_STORAGE_DRIVER=supabase.',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}
