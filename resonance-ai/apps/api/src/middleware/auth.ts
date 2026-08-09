import type { Request, Response, NextFunction } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { supabaseJwksUrl, supabaseIssuer } from '../config.js';
import { logger } from '../lib/logger.js';

declare global {
  namespace Express {
    interface Request {
      userId: string;
      userEmail: string;
    }
  }
}

// Initialise the remote JWKS client once at module load.
// jose caches the fetched keys and auto-rotates them — no manual caching needed.
const JWKS = createRemoteJWKSet(new URL(supabaseJwksUrl));

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      error: { code: 'MISSING_TOKEN', message: 'Authorization header required' },
    });
    return;
  }

  const token = authHeader.slice(7);

  try {
    // jwtVerify validates the signature against the JWKS public keys,
    // checks the issuer claim, and rejects expired tokens automatically.
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: supabaseIssuer,
    });

    if (!payload.sub) {
      throw new Error('No user ID in token payload');
    }

    req.userId    = payload.sub;
    req.userEmail = (payload['email'] as string | undefined) ?? '';
    next();
  } catch (error) {
    logger.warn(
      { error: error instanceof Error ? error.message : String(error) },
      'JWT validation failed',
    );
    res.status(401).json({
      success: false,
      error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' },
    });
  }
}
