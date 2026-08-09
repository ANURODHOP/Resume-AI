/**
 * middleware/internalAuth.ts
 *
 * Express middleware that verifies HMAC-SHA256 signatures on internal
 * service-to-service callbacks.
 *
 * This is specifically designed to protect the Flask → Node.js parsed-data
 * callback endpoint.  The Flask parser service signs its requests with the
 * same INTERNAL_SERVICE_SECRET it uses to verify requests FROM Node.js —
 * the protocol is perfectly symmetric.
 *
 * Protocol (mirrors apps/parser/middleware/auth.py):
 *   Header X-Request-Timestamp : current Unix timestamp as a decimal string
 *   Header X-Internal-Secret   : HMAC-SHA256(key=SECRET, msg=TIMESTAMP).hexdigest()
 *
 * Security properties:
 *   • Replay-attack prevention — timestamp must be within ±60 seconds of server time
 *   • Constant-time comparison  — uses crypto.timingSafeEqual to prevent timing attacks
 *   • Rejects user JWTs         — this path is NEVER authenticated via requireAuth
 */

import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';

export async function requireInternalAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const secretHeader = req.headers['x-internal-secret'] as string | undefined;
  const timestampHeader = req.headers['x-request-timestamp'] as string | undefined;

  // ── 1. Presence check ──────────────────────────────────────────────────────
  if (!secretHeader || !timestampHeader) {
    res.status(401).json({
      success: false,
      error: {
        code: 'MISSING_INTERNAL_HEADERS',
        message: 'X-Internal-Secret and X-Request-Timestamp headers are required.',
      },
    });
    return;
  }

  // ── 2. Timestamp staleness check (replay-attack prevention) ───────────────
  const requestTime = parseInt(timestampHeader, 10);
  if (isNaN(requestTime)) {
    res.status(401).json({
      success: false,
      error: { code: 'INVALID_TIMESTAMP', message: 'X-Request-Timestamp must be a Unix integer.' },
    });
    return;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - requestTime) > 60) {
    res.status(401).json({
      success: false,
      error: { code: 'EXPIRED_TIMESTAMP', message: 'Request timestamp expired — possible replay attack.' },
    });
    return;
  }

  // ── 3. HMAC verification (constant-time) ───────────────────────────────────
  const expectedMac = crypto
    .createHmac('sha256', config.internalServiceSecret)
    .update(timestampHeader)
    .digest('hex');

  // timingSafeEqual prevents timing-side-channel leakage of the secret.
  // Both buffers must be the same byte length for the comparison to be valid.
  const expectedBuf = Buffer.from(expectedMac, 'hex');
  const receivedBuf = Buffer.from(secretHeader, 'hex');

  const signaturesMatch =
    expectedBuf.length === receivedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, receivedBuf);

  if (!signaturesMatch) {
    logger.warn('Internal auth failed: HMAC signature mismatch');
    res.status(401).json({
      success: false,
      error: { code: 'INVALID_INTERNAL_SIGNATURE', message: 'Invalid HMAC signature.' },
    });
    return;
  }

  next();
}
