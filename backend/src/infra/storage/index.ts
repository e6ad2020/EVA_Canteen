import type { Env } from '../../config/env.js';
import { LocalDiskMediaStorage } from './local-disk-media.storage.js';
import type { MediaStoragePort } from './media-storage.port.js';
import { SupabaseMediaStorage } from './supabase-media.storage.js';

export * from './local-disk-media.storage.js';
export * from './media-storage.port.js';
export * from './supabase-media.storage.js';

export function createMediaStorage(env: Env): MediaStoragePort {
  if (env.MEDIA_STORAGE_DRIVER === 'supabase') {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error(
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set when MEDIA_STORAGE_DRIVER=supabase.',
      );
    }
    return new SupabaseMediaStorage({
      supabaseUrl: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: env.SUPABASE_STORAGE_BUCKET,
    });
  }

  return new LocalDiskMediaStorage({
    uploadsDir: env.LOCAL_UPLOADS_DIR,
  });
}
