import { z } from 'zod';

import { BadRequestError } from '../errors/app-error.js';

export interface TimestampCursor {
  createdAt: string;
  id: string;
}

const cursorPayloadSchema = z.object({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

export const paginationMetaSchema = z.object({
  limit: z.number().int().min(1),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export function encodeTimestampCursor(cursor: TimestampCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeTimestampCursor(raw: string): TimestampCursor {
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    const validated = cursorPayloadSchema.safeParse(parsed);
    if (!validated.success) {
      throw new BadRequestError('Invalid pagination cursor.', 'INVALID_CURSOR');
    }
    return validated.data;
  } catch (err) {
    if (err instanceof BadRequestError) {
      throw err;
    }
    throw new BadRequestError('Invalid pagination cursor.', 'INVALID_CURSOR');
  }
}
