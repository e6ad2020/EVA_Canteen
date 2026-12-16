import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalDiskMediaStorage, SupabaseMediaStorage } from '../../src/infra/storage/index.js';

describe('MediaStoragePort adapters', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('LocalDiskMediaStorage stores, reads, extracts keys, and safely deletes WebP objects', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eva-media-local-'));
    tempDirs.push(tempDir);

    const storage = new LocalDiskMediaStorage({ uploadsDir: tempDir });
    const id = crypto.randomUUID();
    const key = `products/${id}.webp`;
    const sampleBytes = Buffer.from('RIFF\x04\x00\x00\x00WEBP');

    const stored = await storage.uploadProductImage({
      key,
      buffer: sampleBytes,
      contentType: 'image/webp',
    });

    expect(stored).toEqual({
      key,
      url: `/uploads/${key}`,
      contentType: 'image/webp',
      sizeBytes: sampleBytes.length,
    });

    const readBack = await storage.readProductImage(`${id}.webp`);
    expect(readBack).toEqual(sampleBytes);

    expect(storage.extractManagedKey(`/uploads/${key}`)).toBe(key);
    expect(storage.extractManagedKey(`https://api.example.com/uploads/${key}`)).toBe(key);
    expect(storage.extractManagedKey('https://cdn.example.com/other/photo.png')).toBeNull();
    expect(storage.extractManagedKey('/uploads/products/not-a-uuid.webp')).toBeNull();

    await expect(storage.deleteByKey(key)).resolves.toBe(true);
    await expect(storage.deleteByKey(key)).resolves.toBe(false);
    await expect(storage.readProductImage(`${id}.webp`)).resolves.toBeNull();
  });

  it('LocalDiskMediaStorage rejects path traversal keys and symlinks', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'eva-media-sec-'));
    tempDirs.push(tempDir);

    const storage = new LocalDiskMediaStorage({ uploadsDir: tempDir });

    await expect(storage.deleteByKey('../etc/passwd')).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_MEDIA_KEY',
    });
    await expect(storage.deleteByKey('products/../evil.webp')).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_MEDIA_KEY',
    });

    const productsDir = path.join(tempDir, 'products');
    await fs.mkdir(productsDir, { recursive: true });
    const outsideFile = path.join(tempDir, 'secret.txt');
    await fs.writeFile(outsideFile, 'do-not-delete');

    const symlinkName = `${crypto.randomUUID()}.webp`;
    await fs.symlink(outsideFile, path.join(productsDir, symlinkName));

    await expect(storage.readProductImage(symlinkName)).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_MEDIA_TARGET',
    });
    await expect(storage.deleteByKey(`products/${symlinkName}`)).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_MEDIA_TARGET',
    });
    expect(await fs.readFile(outsideFile, 'utf8')).toBe('do-not-delete');
  });

  it('SupabaseMediaStorage uploads and deletes via Supabase Storage REST API v1 without leaking secrets', async () => {
    const secretKey = 'super-secret-supabase-service-role-token';
    const mockFetch = vi.fn<typeof fetch>();

    const storage = new SupabaseMediaStorage({
      supabaseUrl: 'https://demo.supabase.co/',
      serviceRoleKey: secretKey,
      bucket: 'product-images',
      fetchFn: mockFetch,
    });

    const id = crypto.randomUUID();
    const key = `products/${id}.webp`;
    const buffer = Buffer.from('webp-bytes');

    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ Key: key }), { status: 200 }));

    const stored = await storage.uploadProductImage({
      key,
      buffer,
      contentType: 'image/webp',
    });

    expect(stored).toEqual({
      key,
      url: `https://demo.supabase.co/storage/v1/object/public/product-images/${key}`,
      contentType: 'image/webp',
      sizeBytes: buffer.length,
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [uploadUrl, uploadInit] = mockFetch.mock.calls[0] ?? [];
    expect(uploadUrl).toBe(`https://demo.supabase.co/storage/v1/object/product-images/${key}`);
    expect(uploadInit?.method).toBe('POST');
    expect(uploadInit?.headers).toMatchObject({
      Authorization: `Bearer ${secretKey}`,
      apikey: secretKey,
      'Content-Type': 'image/webp',
      'Cache-Control': 'max-age=31536000',
      'x-upsert': 'true',
    });

    expect(
      storage.extractManagedKey(
        `https://demo.supabase.co/storage/v1/object/public/product-images/${key}`,
      ),
    ).toBe(key);
    expect(
      storage.extractManagedKey(
        `https://other.supabase.co/storage/v1/object/public/product-images/${key}`,
      ),
    ).toBeNull();

    mockFetch.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(storage.deleteByKey(key)).resolves.toBe(true);

    mockFetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(storage.deleteByKey(key)).resolves.toBe(false);

    mockFetch.mockResolvedValueOnce(
      new Response(`Upstream error with ${secretKey}`, { status: 500 }),
    );
    let capturedError: unknown;
    try {
      await storage.uploadProductImage({ key, buffer, contentType: 'image/webp' });
    } catch (err) {
      capturedError = err;
    }

    expect(capturedError).toMatchObject({
      statusCode: 503,
      code: 'MEDIA_STORAGE_ERROR',
    });
    expect(JSON.stringify(capturedError)).not.toContain(secretKey);
    expect(String(capturedError)).not.toContain(secretKey);
  });
});
