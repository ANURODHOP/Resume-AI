import { z } from 'zod';

const ConfigSchema = z.object({
  port: z.coerce.number().int().positive().default(4000),
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  supabaseUrl: z.string().url(),
  supabaseServiceRoleKey: z.string().min(20),
  geminiApiKey: z.string().min(10),
  internalServiceSecret: z.string().min(32),
  cfTurnstileSecretKey: z.string().min(10),
  parserServiceUrl: z.string().url().default('http://localhost:8000'),
  // Self-referencing URL used to construct the Flask→Node callback URL.
  // In Docker this should be 'http://api:4000'; in dev 'http://localhost:4000'.
  apiSelfUrl: z.string().url().default('http://localhost:4000'),
  // JSearch (optional — kept for backward compat)
  jsearchApiKey: z.string().min(10).optional(),
  // Adzuna job sync credentials
  adzunaAppId: z.string().min(1).optional(),
  adzunaAppKey: z.string().min(1).optional(),
  // Cron schedule for job ingestion — defaults to daily at 2am
  jobCronSchedule: z.string().default('0 2 * * *'),
  jobIngestLimit: z.coerce.number().int().positive().default(50),
  // Jobs older than this many days are automatically purged (TTL)
  jobTtlDays: z.coerce.number().int().positive().default(30),
  // jwksUrl and issuer are derived from supabaseUrl — no secret needed for asymmetric verification
});

const parsed = ConfigSchema.safeParse({
  port: process.env['PORT'],
  nodeEnv: process.env['NODE_ENV'],
  supabaseUrl: process.env['SUPABASE_URL'],
  supabaseServiceRoleKey: process.env['SUPABASE_SERVICE_ROLE_KEY'],
  geminiApiKey: process.env['GEMINI_API_KEY'],
  internalServiceSecret: process.env['INTERNAL_SERVICE_SECRET'],
  cfTurnstileSecretKey: process.env['CF_TURNSTILE_SECRET_KEY'],
  parserServiceUrl: process.env['PARSER_SERVICE_URL'],
  apiSelfUrl: process.env['API_SELF_URL'],
  jsearchApiKey: process.env['JSEARCH_API_KEY'],
  adzunaAppId: process.env['ADZUNA_APP_ID'],
  adzunaAppKey: process.env['ADZUNA_APP_KEY'],
  jobCronSchedule: process.env['JOB_CRON_SCHEDULE'],
  jobIngestLimit: process.env['JOB_INGEST_LIMIT'],
  jobTtlDays: process.env['JOB_TTL_DAYS'],
});

if (!parsed.success) {
  console.error('❌ Invalid environment configuration:');
  console.error(parsed.error.flatten());
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;

// Derived from SUPABASE_URL — constructed once at startup
export const supabaseJwksUrl = `${config.supabaseUrl}/auth/v1/.well-known/jwks.json`;
export const supabaseIssuer  = `${config.supabaseUrl}/auth/v1`;
