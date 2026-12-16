import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  detectImageFormatFromMagicBytes,
  MAX_DIMENSION_PX,
  MAX_IMAGE_BYTES,
  processProductImage,
} from '../../src/modules/media/image-processor.js';

async function createSamplePng(width = 160, height = 100): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 220, g: 120, b: 40, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

describe('processProductImage', () => {
  it('converts PNG, WebP, and EXIF-bearing oversized JPEGs into resized metadata-free WebP images', async () => {
    const pngBuffer = await createSamplePng(320, 240);
    expect(detectImageFormatFromMagicBytes(pngBuffer)).toBe('png');
    const processedPng = await processProductImage(pngBuffer);
    expect(processedPng.contentType).toBe('image/webp');
    expect(processedPng.width).toBe(320);
    expect(processedPng.height).toBe(240);
    expect(detectImageFormatFromMagicBytes(processedPng.buffer)).toBe('webp');

    const oversizedExifJpeg = await sharp({
      create: {
        width: 2000,
        height: 1500,
        channels: 3,
        background: { r: 30, g: 100, b: 200 },
      },
    })
      .withExif({
        IFD0: {
          Copyright: 'PrivateDeviceOwner',
          Artist: 'SensitiveCameraTag',
        },
      })
      .jpeg({ quality: 85 })
      .toBuffer();

    expect(detectImageFormatFromMagicBytes(oversizedExifJpeg)).toBe('jpeg');
    const processedJpeg = await processProductImage(oversizedExifJpeg);
    const outMetadata = await sharp(processedJpeg.buffer).metadata();
    expect(outMetadata.format).toBe('webp');
    expect(processedJpeg.width).toBe(MAX_DIMENSION_PX);
    expect(processedJpeg.height).toBe(900);
    expect(outMetadata.exif).toBeUndefined();

    const validWebp = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 10, g: 180, b: 80 },
      },
    })
      .webp()
      .toBuffer();
    const processedWebp = await processProductImage(validWebp);
    expect(processedWebp.contentType).toBe('image/webp');
    expect(processedWebp.width).toBe(100);
  });

  it('rejects empty, oversized, non-image, SVG, corrupted, and polyglot buffers', async () => {
    await expect(processProductImage(Buffer.alloc(0))).rejects.toMatchObject({
      statusCode: 400,
      code: 'EMPTY_FILE',
    });

    await expect(processProductImage(Buffer.alloc(MAX_IMAGE_BYTES + 1))).rejects.toMatchObject({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });

    await expect(processProductImage(Buffer.from('plain text file'))).rejects.toMatchObject({
      statusCode: 422,
      code: 'INVALID_IMAGE_FORMAT',
    });

    await expect(
      processProductImage(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'INVALID_IMAGE_FORMAT',
    });

    const validPng = await createSamplePng();
    const pngWithScript = Buffer.concat([validPng, Buffer.from('<script>alert(1)</script>')]);
    await expect(processProductImage(pngWithScript)).rejects.toMatchObject({
      statusCode: 422,
      code: 'INVALID_IMAGE_CONTENT',
    });

    const pngWithExtraTail = Buffer.concat([validPng, Buffer.from('trailing-zip-bytes')]);
    await expect(processProductImage(pngWithExtraTail)).rejects.toMatchObject({
      statusCode: 422,
      code: 'INVALID_IMAGE_CONTENT',
    });

    const validJpeg = await sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .jpeg()
      .toBuffer();

    const jpegPolyglot = Buffer.concat([validJpeg, Buffer.from('<?php system($_GET["c"]); ?>')]);
    await expect(processProductImage(jpegPolyglot)).rejects.toMatchObject({
      statusCode: 422,
      code: 'INVALID_IMAGE_CONTENT',
    });

    const validWebp = await sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .webp()
      .toBuffer();

    const webpTrailing = Buffer.concat([validWebp, Buffer.from('extra-payload')]);
    await expect(processProductImage(webpTrailing)).rejects.toMatchObject({
      statusCode: 422,
      code: 'INVALID_IMAGE_CONTENT',
    });

    const fakePngHeader = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    await expect(processProductImage(fakePngHeader)).rejects.toMatchObject({
      statusCode: 422,
      code: 'INVALID_IMAGE_CONTENT',
    });
  });
});
