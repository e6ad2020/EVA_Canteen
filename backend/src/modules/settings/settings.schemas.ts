import { z } from 'zod';

export const paymentMethodsSchema = z.object({
  cash: z.boolean(),
  card: z.boolean(),
  wallet: z.boolean(),
});

export const settingsDtoSchema = z.object({
  canteenOpen: z.boolean(),
  paymentMethods: paymentMethodsSchema,
  currencySymbol: z.string(),
  currencySymbolAr: z.string(),
  catalogVersion: z.number().int().nonnegative(),
});

export const updateSettingsBodySchema = z.object({
  canteenOpen: z.boolean().optional(),
  paymentMethods: paymentMethodsSchema.partial().optional(),
  currencySymbol: z.string().min(1).max(16).optional(),
  currencySymbolAr: z.string().min(1).max(16).optional(),
});

export const updateSettingsResponseSchema = z.object({
  settings: settingsDtoSchema,
});

export type PaymentMethodsDto = z.infer<typeof paymentMethodsSchema>;
export type SettingsDto = z.infer<typeof settingsDtoSchema>;
export type UpdateSettingsBody = z.infer<typeof updateSettingsBodySchema>;
export type UpdateSettingsResponse = z.infer<typeof updateSettingsResponseSchema>;
