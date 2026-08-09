import type { Request, Response, NextFunction } from 'express';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

type TurnstileVerifyResponse = {
  success: boolean;
  'error-codes'?: string[];
};

export async function verifyTurnstile(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = (req.body as Record<string, unknown>)['cf_turnstile_token'];

  if (typeof token !== 'string' || !token) {
    res.status(400).json({
      success: false,
      error: { code: 'MISSING_TURNSTILE', message: 'Turnstile token required' },
    });
    return;
  }

  try {
    const body = new URLSearchParams({
      secret: config.cfTurnstileSecretKey,
      response: token,
      remoteip: req.ip ?? '',
    });

    const resp = await fetch(TURNSTILE_VERIFY_URL, { method: 'POST', body });
    const data = (await resp.json()) as TurnstileVerifyResponse;

    if (!data.success) {
      logger.warn({ errorCodes: data['error-codes'] }, 'Turnstile verification failed');
      res.status(403).json({
        success: false,
        error: { code: 'TURNSTILE_FAILED', message: 'Human verification failed' },
      });
      return;
    }

    next();
  } catch (err) {
    logger.error({ err }, 'Turnstile API call failed');
    res.status(500).json({
      success: false,
      error: { code: 'TURNSTILE_ERROR', message: 'Verification service unavailable' },
    });
  }
}
