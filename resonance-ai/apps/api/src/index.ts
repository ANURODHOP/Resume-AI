import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { apiRateLimit } from './middleware/rateLimit.js';
import { requestLogger } from './middleware/requestLogger.js';
import { resumesRouter } from './routes/resumes.js';
import { interviewRouter } from './routes/interview.js';
import { userRouter } from './routes/user.js';
import { utilRouter } from './routes/util.js';
import { startJobIngestionCron } from './services/jobIngestion.js';
import { startAdzunaCron } from './jobs/adzunaSync.js';

const app = express();

// ─── Security Headers ──────────────────────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
  }),
);

// ─── CORS ──────────────────────────────────────────────────────────────────────
app.use(
  cors({
    origin:
      config.nodeEnv === 'production'
        ? ['https://your-production-domain.com']
        : ['http://localhost:3000', 'http://web:3000'],
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);

// JSON body parser — raised to 10 MB to handle large fix payloads (resume download route).
// Multipart file uploads are handled by multer inside the upload route
// and bypass this limit entirely (multer has its own per-file limit).
app.use(express.json({ limit: '10mb' }));
app.use(requestLogger);
app.use(apiRateLimit);

// ─── Routes ───────────────────────────────────────────────────────────────────
app.use('/api/v1/resumes', resumesRouter);
app.use('/api/v1/interview', interviewRouter);
app.use('/api/v1/user', userRouter);
app.use('/api/v1/util', utilRouter);

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'resonance-api',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ─── 404 Handler ──────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Route not found' },
  });
});

// ─── Server Bootstrap ─────────────────────────────────────────────────────────
const httpServer = http.createServer(app);

httpServer.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, 'Resonance API server started');
  startJobIngestionCron();
  startAdzunaCron();
});

// Increase server timeout for long-running document generation (DOCX/PDF can take 30–60s)
httpServer.timeout = 120_000;        // 120s socket timeout
httpServer.keepAliveTimeout = 130_000;

// ─── Graceful Shutdown ─────────────────────────────────────────────────────────
const shutdown = (signal: string): void => {
  logger.info({ signal }, 'Shutdown signal received');
  httpServer.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
