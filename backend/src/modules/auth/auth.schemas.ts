import { z } from 'zod';

import { PROFILE_PICS, USER_ROLES } from './auth.types.js';

export const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.enum(USER_ROLES),
  profilePic: z.string(),
  balanceMinor: z.number().int().nonnegative(),
  balance: z.number().nonnegative(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export const authTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
});

export const authResponseSchema = z.object({
  user: authUserSchema,
  tokens: authTokensSchema,
});

export const registerBodySchema = z.object({
  email: z.email().max(254),
  password: z.string().min(8).max(128),
  profilePic: z.enum(PROFILE_PICS).default('pic2'),
});

export const loginBodySchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
});

export const refreshBodySchema = z.object({
  refreshToken: z.string().min(16).max(512),
});

export const logoutBodySchema = z.object({
  refreshToken: z.string().min(16).max(512).optional(),
  allDevices: z.boolean().default(false),
});

export const logoutResponseSchema = z.object({
  ok: z.literal(true),
});

export const meResponseSchema = z.object({
  user: authUserSchema,
});

export const updateMeBodySchema = z.object({
  profilePic: z.enum(PROFILE_PICS).optional(),
  currentPassword: z.string().min(1).max(128).optional(),
  newPassword: z.string().min(8).max(128).optional(),
  currentRefreshToken: z.string().min(16).max(512).optional(),
});

export const updateMeResponseSchema = z.object({
  user: authUserSchema,
  revokedSessionsCount: z.number().int().nonnegative(),
});

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type RefreshBody = z.infer<typeof refreshBodySchema>;
export type LogoutBody = z.infer<typeof logoutBodySchema>;
export type UpdateMeBody = z.infer<typeof updateMeBodySchema>;
