import { z } from 'zod';

const ConfigSchema = z.object({
  port: z.coerce.number().int().positive().default(4000),
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  supabaseUrl: z.string().url().optional(),
  supabaseServiceRoleKey: z.string().min(20).optional(),
  // Optional: Resume scoring and job matching use the local ML service, NOT Gemini.
  geminiApiKey: z.string().min(10).optional(),
  internalServiceSecret: z.string().min(32).default('local-dev-internal-secret-change-in-production-0000'),
  cfTurnstileSecretKey: z.string().min(10).optional(),
  parserServiceUrl: z.string().url().default('http://localhost:8000'),
  mlServiceUrl: z.string().url().default('http://localhost:8000'),
  apiSelfUrl: z.string().url().default('http://localhost:4000'),
  jsearchApiKey: z.string().min(10).optional(),
  adzunaAppId: z.string().min(1).optional(),
  adzunaAppKey: z.string().min(1).optional(),
  jobCronSchedule: z.string().default('0 2 * * *'),
  jobIngestLimit: z.coerce.number().int().positive().default(50),
  jobTtlDays: z.coerce.number().int().positive().default(30),
});

const parsed = ConfigSchema.safeParse({
  port: process.env['PORT'],
  nodeEnv: process.env['NODE_ENV'],
  supabaseUrl: process.env['SUPABASE_URL'] || undefined,
  supabaseServiceRoleKey: process.env['SUPABASE_SERVICE_ROLE_KEY'] || undefined,
  geminiApiKey: process.env['GEMINI_API_KEY'] || undefined,
  internalServiceSecret: process.env['INTERNAL_SERVICE_SECRET'] || undefined,
  cfTurnstileSecretKey: process.env['CF_TURNSTILE_SECRET_KEY'] || undefined,
  parserServiceUrl: process.env['PARSER_SERVICE_URL'] || undefined,
  mlServiceUrl: process.env['ML_SERVICE_URL'] || process.env['PARSER_SERVICE_URL'] || undefined,
  apiSelfUrl: process.env['API_SELF_URL'] || undefined,
  jsearchApiKey: process.env['JSEARCH_API_KEY'] || undefined,
  adzunaAppId: process.env['ADZUNA_APP_ID'] || undefined,
  adzunaAppKey: process.env['ADZUNA_APP_KEY'] || undefined,
  jobCronSchedule: process.env['JOB_CRON_SCHEDULE'] || undefined,
  jobIngestLimit: process.env['JOB_INGEST_LIMIT'] || undefined,
  jobTtlDays: process.env['JOB_TTL_DAYS'] || undefined,
});

if (!parsed.success) {
  console.error('❌ Invalid environment configuration:');
  console.error(parsed.error.flatten());
  process.exit(1);
}

const data = parsed.data;
const hasSupabase = Boolean(data.supabaseUrl && data.supabaseServiceRoleKey);

if (data.nodeEnv === 'production' && !hasSupabase) {
  console.error('❌ SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required in production.');
  process.exit(1);
}

export const config = {
  ...data,
  hasSupabase,
  storageMode: hasSupabase ? ('supabase' as const) : ('local' as const),
  supabaseUrl: data.supabaseUrl ?? '',
  supabaseServiceRoleKey: data.supabaseServiceRoleKey ?? '',
  geminiApiKey: data.geminiApiKey ?? '',
  cfTurnstileSecretKey: data.cfTurnstileSecretKey ?? '',
};

export type Config = typeof config;

export const supabaseJwksUrl = config.supabaseUrl
  ? `${config.supabaseUrl}/auth/v1/.well-known/jwks.json`
  : '';
export const supabaseIssuer = config.supabaseUrl
  ? `${config.supabaseUrl}/auth/v1`
  : '';
