import type { Request, Response, NextFunction } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { config, supabaseJwksUrl, supabaseIssuer } from '../config.js';
import { logger } from '../lib/logger.js';

declare global {
  namespace Express {
    interface Request {
      userId: string;
      userEmail: string;
    }
  }
}

export const LOCAL_DEV_USER_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_DEV_USER_EMAIL = 'demo@resonance-ai.local';

const JWKS = supabaseJwksUrl
  ? createRemoteJWKSet(new URL(supabaseJwksUrl))
  : null;

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (config.storageMode === 'local') {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({
        success: false,
        error: { code: 'MISSING_TOKEN', message: 'Authorization header required' },
      });
      return;
    }
    req.userId = LOCAL_DEV_USER_ID;
    req.userEmail = LOCAL_DEV_USER_EMAIL;
    next();
    return;
  }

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
    if (!JWKS) {
      throw new Error('Supabase JWKS URL not configured');
    }
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: supabaseIssuer,
    });

    if (!payload.sub) {
      throw new Error('No user ID in token payload');
    }

    req.userId = payload.sub;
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
