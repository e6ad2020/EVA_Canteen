import { z } from 'zod';

export const registerPushTokenBodySchema = z.object({
  token: z.string().min(16).max(1024),
  platform: z.enum(['android', 'ios', 'web']),
  locale: z.enum(['en', 'ar']).default('en'),
});

export const registerPushTokenResponseSchema = z.object({
  registered: z.literal(true),
  platform: z.enum(['android', 'ios', 'web']),
  locale: z.enum(['en', 'ar']),
});

export const unregisterPushTokenBodySchema = z.object({
  token: z.string().min(16).max(1024),
});

export const unregisterPushTokenResponseSchema = z.object({
  deleted: z.boolean(),
});

export type RegisterPushTokenBody = z.infer<typeof registerPushTokenBodySchema>;
export type UnregisterPushTokenBody = z.infer<typeof unregisterPushTokenBodySchema>;
