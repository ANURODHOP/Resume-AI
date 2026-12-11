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
import { jobsRouter } from './routes/jobs.js';
import { analysisRouter } from './routes/analysis.js';
import { startJobIngestionCron } from './services/jobIngestion.js';
import { startAdzunaCron } from './jobs/adzunaSync.js';
import { getMlHealth } from './services/mlClient.js';
import { syncPublicJobs } from './services/publicJobSync.js';
import { isLocalMode, readLocalDb } from './lib/localStore.js';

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
        : ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://web:3000'],
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);

app.use(express.json({ limit: '10mb' }));
app.use(requestLogger);
app.use(apiRateLimit);

// ─── Routes (v1 canonical + clean /api aliases) ───────────────────────────────
app.use('/api/v1/resumes', resumesRouter);
app.use('/api/v1/jobs', jobsRouter);
app.use('/api/v1/analysis', analysisRouter);
app.use('/api/v1/interview', interviewRouter);
app.use('/api/v1/user', userRouter);
app.use('/api/v1/util', utilRouter);

app.use('/api/resumes', resumesRouter);
app.use('/api/jobs', jobsRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/users', userRouter);

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', async (_req, res) => {
  let mlHealth: Record<string, unknown> | null = null;
  try {
    mlHealth = await getMlHealth();
  } catch {
    mlHealth = { status: 'unreachable', model_loaded: false };
  }

  res.json({
    status: 'ok',
    service: 'resonance-api',
    version: '2.0.0',
    storageMode: config.storageMode,
    geminiConfigured: Boolean(config.geminiApiKey),
    mlService: mlHealth,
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

// ─── Global Error Handler (handles multer validation & unexpected errors) ───────
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const msg = err.message || 'Internal server error';
  const isValidation =
    err.name === 'MulterError' ||
    msg.includes('Unsupported file type') ||
    msg.includes('Only PDF and DOCX');

  if (isValidation) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_UPLOAD', message: msg },
    });
    return;
  }

  logger.error({ err }, 'Unhandled Express error');
  res.status(500).json({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
  });
});

// ─── Server Bootstrap ─────────────────────────────────────────────────────────
const httpServer = http.createServer(app);

httpServer.listen(config.port, () => {
  logger.info(
    { port: config.port, env: config.nodeEnv, storageMode: config.storageMode },
    'Resonance API server started',
  );
  if (config.hasSupabase) {
    if (config.jsearchApiKey) startJobIngestionCron();
    if (config.adzunaAppId && config.adzunaAppKey) startAdzunaCron();
  }
  if (isLocalMode()) {
    const db = readLocalDb();
    if (db.jobs.length === 0) {
      void syncPublicJobs(25);
    }
  }
});

httpServer.timeout = 120_000;
httpServer.keepAliveTimeout = 130_000;

const shutdown = (signal: string): void => {
  logger.info({ signal }, 'Shutdown signal received');
  httpServer.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
