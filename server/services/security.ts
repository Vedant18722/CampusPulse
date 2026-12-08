import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const SCRYPT_KEYLEN = 64;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
    const storedBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateId(prefix: string): string {
  const randomPart = crypto.randomBytes(4).toString('hex').toUpperCase();
  const timePart = Date.now().toString(36).toUpperCase().slice(-4);
  return `${prefix}-${timePart}${randomPart}`;
}

export interface ValidatedImageResult {
  valid: boolean;
  error?: string;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  extension?: '.jpg' | '.png' | '.webp';
}

export function validateImageBuffer(
  buffer: Buffer,
  declaredMime: string | undefined
): ValidatedImageResult {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'Uploaded image file is empty.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { valid: false, error: 'Image exceeds the 5 MB file size limit.' };
  }
  if (!declaredMime || !ALLOWED_MIME_TYPES.has(declaredMime)) {
    return { valid: false, error: 'Only JPEG, PNG, and WebP images are permitted.' };
  }

  // Verify actual magic bytes rather than trusting MIME header or extension
  const isJpeg =
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;

  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (declaredMime === 'image/jpeg' && isJpeg) {
    return { valid: true, mimeType: 'image/jpeg', extension: '.jpg' };
  }
  if (declaredMime === 'image/png' && isPng) {
    return { valid: true, mimeType: 'image/png', extension: '.png' };
  }
  if (declaredMime === 'image/webp' && isWebp) {
    return { valid: true, mimeType: 'image/webp', extension: '.webp' };
  }

  return {
    valid: false,
    error: 'File content does not match the declared image format.',
  };
}

export function resolveSafeUploadPath(uploadsDir: string, filename: string): string | null {
  // Reject directory separators, null bytes, or unexpected characters
  if (!/^[A-Za-z0-9_-]+\.(jpg|png|webp)$/.test(filename)) {
    return null;
  }
  const baseDir = path.resolve(uploadsDir);
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

export function saveValidatedImage(
  uploadsDir: string,
  buffer: Buffer,
  extension: '.jpg' | '.png' | '.webp'
): string {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const filename = `${crypto.randomUUID()}${extension}`;
  const fullPath = resolveSafeUploadPath(uploadsDir, filename);
  if (!fullPath) {
    throw new Error('Failed to generate a confined upload filename.');
  }
  fs.writeFileSync(fullPath, buffer);
  return filename;
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Mitigate spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = hits.get(key);

    if (!existing || now > existing.resetAt) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: options.message || 'Too many requests. Please wait before trying again.',
      });
    }

    existing.count += 1;
    return next();
  };
}
