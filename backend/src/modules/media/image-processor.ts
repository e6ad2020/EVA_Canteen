import sharp from 'sharp';

import { AppError, ValidationError } from '../../shared/errors/app-error.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_INPUT_PIXELS = 25_000_000;
export const MAX_DIMENSION_PX = 1200;
export const WEBP_QUALITY = 82;

export type DetectedImageFormat = 'jpeg' | 'png' | 'webp';

export interface ProcessedProductImage {
  buffer: Buffer;
  width: number;
  height: number;
  sizeBytes: number;
  contentType: 'image/webp';
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND_TRAILER = Buffer.from([
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);

const FORBIDDEN_POLYGLOT_MARKERS = [
  '<?php',
  '<script',
  '</script>',
  '<svg',
  '<!doctype html',
  '<html',
] as const;

export function detectImageFormatFromMagicBytes(buffer: Buffer): DetectedImageFormat | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }

  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'png';
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

export function assertNoPolyglotOrTrailingData(buffer: Buffer, format: DetectedImageFormat): void {
  const asciiLower = buffer.toString('latin1').toLowerCase();
  for (const marker of FORBIDDEN_POLYGLOT_MARKERS) {
    if (asciiLower.includes(marker)) {
      throw new ValidationError(
        'Image contains disallowed embedded content.',
        { reason: 'POLYGLOT_MARKER_DETECTED' },
        'INVALID_IMAGE_CONTENT',
      );
    }
  }

  if (format === 'png') {
    if (buffer.length < 20 || !buffer.subarray(buffer.length - 12).equals(PNG_IEND_TRAILER)) {
      throw new ValidationError(
        'PNG image is truncated or contains trailing data after IEND.',
        { reason: 'INVALID_PNG_TRAILER' },
        'INVALID_IMAGE_CONTENT',
      );
    }
    return;
  }

  if (format === 'webp') {
    if (buffer.length < 12) {
      throw new ValidationError(
        'WebP image header is truncated.',
        undefined,
        'INVALID_IMAGE_CONTENT',
      );
    }
    const riffSize = buffer.readUInt32LE(4);
    const exactMatch = buffer.length === riffSize + 8;
    const paddedMatch = riffSize % 2 === 1 && buffer.length === riffSize + 9;
    if (!exactMatch && !paddedMatch) {
      throw new ValidationError(
        'WebP container size does not match payload length.',
        { reason: 'INVALID_WEBP_RIFF_LENGTH' },
        'INVALID_IMAGE_CONTENT',
      );
    }
    return;
  }

  const lastEoiIndex = buffer.lastIndexOf(JPEG_EOI);
  if (lastEoiIndex < 2) {
    throw new ValidationError(
      'JPEG image is missing its end-of-image marker.',
      { reason: 'MISSING_JPEG_EOI' },
      'INVALID_IMAGE_CONTENT',
    );
  }

  for (let i = lastEoiIndex + 2; i < buffer.length; i += 1) {
    if (buffer[i] !== 0x00) {
      throw new ValidationError(
        'JPEG image contains unexpected trailing data after end-of-image marker.',
        { reason: 'TRAILING_JPEG_DATA' },
        'INVALID_IMAGE_CONTENT',
      );
    }
  }
}

export async function processProductImage(rawBuffer: Buffer): Promise<ProcessedProductImage> {
  if (rawBuffer.length === 0) {
    throw new AppError({
      statusCode: 400,
      code: 'EMPTY_FILE',
      message: 'Uploaded image file is empty.',
    });
  }

  if (rawBuffer.length > MAX_IMAGE_BYTES) {
    throw new AppError({
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Image exceeds maximum allowed size of 5 MiB.',
    });
  }

  const detectedFormat = detectImageFormatFromMagicBytes(rawBuffer);
  if (!detectedFormat) {
    throw new ValidationError(
      'Unsupported image format. Only JPEG, PNG, and WebP images are allowed.',
      undefined,
      'INVALID_IMAGE_FORMAT',
    );
  }

  assertNoPolyglotOrTrailingData(rawBuffer, detectedFormat);

  try {
    const metadata = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: MAX_INPUT_PIXELS,
    }).metadata();

    if (
      metadata.format !== detectedFormat ||
      typeof metadata.width !== 'number' ||
      metadata.width <= 0 ||
      typeof metadata.height !== 'number' ||
      metadata.height <= 0
    ) {
      throw new ValidationError(
        'Image metadata does not match detected image format.',
        undefined,
        'INVALID_IMAGE_CONTENT',
      );
    }

    const { data, info } = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize({
        width: MAX_DIMENSION_PX,
        height: MAX_DIMENSION_PX,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({
        quality: WEBP_QUALITY,
        effort: 4,
      })
      .toBuffer({ resolveWithObject: true });

    return {
      buffer: data,
      width: info.width,
      height: info.height,
      sizeBytes: info.size,
      contentType: 'image/webp',
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new ValidationError(
      'Image file is corrupted or exceeds allowed dimensions.',
      undefined,
      'INVALID_IMAGE_CONTENT',
    );
  }
}
