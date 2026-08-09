import rateLimit from 'express-rate-limit';

// Global API rate limit — 500 req per 15min per IP.
// Higher limit is intentional: the frontend polls GET /api/v1/resumes every 5s
// while a resume is processing, so we need headroom for active sessions.
export const apiRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later' },
  },
});

export const resumeProcessingLimit = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20, // Max 20 resume parses per hour per IP (increased from 10 for dev)
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Resume processing limit reached' },
  },
});
