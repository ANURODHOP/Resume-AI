/**
 * jobs/adzunaSync.ts
 *
 * Live Adzuna Job Synchronisation Service
 * ─────────────────────────────────────────────────────────────────────────────
 * Runs on a daily cron schedule (configurable via JOB_CRON_SCHEDULE env var).
 *
 * Pipeline per sync run:
 *   1. FETCH  — Pull fresh jobs from Adzuna API across tech role categories.
 *   2. FILTER — Compare external_ids against DB; skip any already stored.
 *   3. EMBED  — For each new job, call Gemini to produce a 768-dim vector.
 *   4. STORE  — Bulk upsert new jobs + vectors into the `jobs` table.
 *   5. GC     — Delete any rows older than `jobTtlDays` days (default 30).
 *
 * Security: All credentials read from env via config.ts — never hardcoded.
 * Resilience: Each job processes independently — failures don't abort the batch.
 * Rate limiting: 150ms delay between Gemini embedding calls to respect quota.
 */

import axios from 'axios';
import cron from 'node-cron';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { embedTextWithML } from '../services/mlClient.js';

// ─── Adzuna API Types ──────────────────────────────────────────────────────────

type AdzunaJob = {
  id: string;
  title: string;
  company: { display_name: string };
  description: string;
  location: { display_name: string; area: string[] };
  salary_min: number | null;
  salary_max: number | null;
  contract_type: string | null;
  redirect_url: string;
  created: string;         // ISO date string
  category: { label: string; tag: string };
};

type AdzunaResponse = {
  results: AdzunaJob[];
  count: number;
};

// ─── Normalised internal job type ─────────────────────────────────────────────

type NormalisedJob = {
  external_id: string;
  source: 'adzuna';
  title: string;
  company: string;
  description: string;
  location: string;
  location_type: 'remote' | 'onsite' | 'hybrid';
  country: string;
  visa_sponsorship: boolean;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  apply_url: string;
  expires_at: string | null;
  is_active: boolean;
  fetched_at: string;
};

// ─── Supported countries & job categories ─────────────────────────────────────
// To add a new market: append its Adzuna country code to SUPPORTED_COUNTRIES.
// Note: 5 countries × 4 categories = 20 queries/sync. On a daily cron that
// exceeds Adzuna's free-tier 250 calls/month (~620/month). Consider setting
// JOB_CRON_SCHEDULE to every 3 days ("0 2 */3 * *") or trimming categories.

const SUPPORTED_COUNTRIES = ['us', 'in', 'gb', 'ca', 'au'] as const;
type AdzunaCountry = (typeof SUPPORTED_COUNTRIES)[number];

const JOB_CATEGORIES: string[] = [
  'software engineer',
  'data scientist',
  'devops engineer',
  'product manager',
];

const TECH_QUERIES: { what: string; where: AdzunaCountry }[] =
  SUPPORTED_COUNTRIES.flatMap((country) =>
    JOB_CATEGORIES.map((what) => ({ what, where: country })),
  );

// ─── Normalisation ─────────────────────────────────────────────────────────────

const CURRENCY_MAP: Record<string, string> = {
  us: 'USD',
  in: 'INR',
  gb: 'GBP',
  ca: 'CAD',
  au: 'AUD',
};

function inferLocationType(job: AdzunaJob): 'remote' | 'onsite' | 'hybrid' {
  const combined = `${job.title} ${job.description} ${job.location.display_name}`.toLowerCase();
  // Check hybrid before remote — it's the more specific signal
  if (/hybrid|flexible working|part.?remote|flexible arrangement/.test(combined)) return 'hybrid';
  if (/\bremote\b|work from home|\bwfh\b|fully remote|100%\s*remote/.test(combined)) return 'remote';
  return 'onsite';
}

function inferVisaSponsorship(job: AdzunaJob): boolean {
  const combined = `${job.title} ${job.description}`.toLowerCase();
  return /visa spon|work permit|relocation (package|support|assist|benefit)|open to international|sponsor.{0,30}visa|global candidates?|right to work|tier 2/.test(combined);
}

function normaliseJob(job: AdzunaJob, country: string): NormalisedJob {
  return {
    external_id: `adzuna_${job.id}`,
    source: 'adzuna',
    title: job.title.slice(0, 200),
    company: job.company.display_name.slice(0, 200),
    description: job.description.slice(0, 10_000),
    location: job.location.display_name.slice(0, 200),
    location_type: inferLocationType(job),
    country: country.toUpperCase(),
    visa_sponsorship: inferVisaSponsorship(job),
    // Round to integer — Adzuna returns floats (e.g. 48148.55) but DB column is integer
    salary_min: job.salary_min != null ? Math.round(job.salary_min) : null,
    salary_max: job.salary_max != null ? Math.round(job.salary_max) : null,
    salary_currency: CURRENCY_MAP[country] ?? 'USD',
    apply_url: job.redirect_url,
    // Adzuna jobs don't carry an expiry date; calculate 30 days from fetched_at
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    is_active: true,
    fetched_at: new Date().toISOString(),
  };
}

// ─── Fetch from Adzuna ─────────────────────────────────────────────────────────

async function fetchAdzunaJobs(
  what: string,
  where: string,
  page = 1,
  resultsPerPage = 50,
): Promise<AdzunaJob[]> {
  const { adzunaAppId, adzunaAppKey } = config;
  if (!adzunaAppId || !adzunaAppKey) {
    logger.warn('ADZUNA_APP_ID or ADZUNA_APP_KEY not configured — skipping Adzuna fetch');
    return [];
  }

  try {
    const response = await axios.get<AdzunaResponse>(
      `https://api.adzuna.com/v1/api/jobs/${where}/search/${page}`,
      {
        params: {
          app_id: adzunaAppId,
          app_key: adzunaAppKey,
          results_per_page: resultsPerPage,
          what,
          sort_by: 'date',
        },
        headers: {
          Accept: 'application/json',
        },
        timeout: 30_000,
      },
    );

    logger.info({ what, where, page, count: response.data.results?.length ?? 0 }, 'Adzuna fetch successful');
    return response.data.results ?? [];
  } catch (err) {
    logger.error({ err, what, where, page }, 'Adzuna fetch failed');
    return [];
  }
}

// ─── Deduplication: find which external_ids are already in the DB ──────────────

async function getExistingExternalIds(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('jobs')
    .select('external_id')
    .in('external_id', ids);

  if (error) {
    logger.error({ error }, 'Failed to query existing external_ids');
    return new Set();
  }
  return new Set((data ?? []).map(r => r.external_id as string));
}

// ─── 30-day TTL Garbage Collection ────────────────────────────────────────────

async function runGarbageCollection(): Promise<void> {
  const supabase = getSupabaseAdmin();
  const ttlDays = config.jobTtlDays;
  const cutoffDate = new Date(Date.now() - ttlDays * 24 * 60 * 60 * 1000).toISOString();

  const { error, count } = await supabase
    .from('jobs')
    .delete({ count: 'exact' })
    .lt('created_at', cutoffDate);

  if (error) {
    logger.error({ error, cutoffDate }, 'TTL garbage collection failed');
  } else {
    logger.info({ deletedCount: count ?? 0, cutoffDate, ttlDays }, 'Job GC complete');
  }
}

// ─── Main Sync Function ────────────────────────────────────────────────────────

export async function runAdzunaSync(): Promise<void> {
  logger.info('Adzuna sync started');
  const supabase = getSupabaseAdmin();

  let totalInserted = 0;
  let totalSkipped = 0;
  let totalFailed = 0;

  for (const { what, where } of TECH_QUERIES) {
    logger.info({ what, where }, 'Fetching Adzuna category');

    const rawJobs = await fetchAdzunaJobs(what, where, 1, config.jobIngestLimit);
    if (rawJobs.length === 0) continue;

    // ── Deduplication in a single batch query ─────────────────────────────
    const externalIds = rawJobs.map(j => `adzuna_${j.id}`);
    const alreadyStored = await getExistingExternalIds(externalIds);

    const newJobs = rawJobs
      .filter(j => !alreadyStored.has(`adzuna_${j.id}`))
      .slice(0, config.jobIngestLimit);

    logger.info({ total: rawJobs.length, newJobs: newJobs.length, skipped: rawJobs.length - newJobs.length }, `Adzuna dedup: ${what} in ${where}`);
    totalSkipped += rawJobs.length - newJobs.length;

    // ── Embed and store each new job ──────────────────────────────────────
    for (const rawJob of newJobs) {
      try {
        const normalised = normaliseJob(rawJob, where);

        // Construct embedding text: title + company + description
        const textToEmbed = [
          normalised.title,
          normalised.company,
          normalised.description,
        ].join('\n');

        const embedding = await embedTextWithML(textToEmbed, 768);
        // pgvector requires the literal array format: '[0.1,0.2,...]'
        const pgvectorLiteral = `[${embedding.join(',')}]`;

        const { error } = await supabase.from('jobs').upsert(
          { ...normalised, embedding: pgvectorLiteral },
          { onConflict: 'external_id', ignoreDuplicates: true },
        );

        if (error) {
          logger.error({ error, externalId: normalised.external_id }, 'Failed to upsert Adzuna job');
          totalFailed++;
        } else {
          totalInserted++;
        }

        // 150ms pause between embeddings to respect Gemini rate limits
        await new Promise<void>(resolve => setTimeout(resolve, 150));
      } catch (err) {
        logger.error({ err, jobId: rawJob.id }, 'Error processing Adzuna job');
        totalFailed++;
      }
    }

    // 500ms pause between categories to be a good API citizen
    await new Promise<void>(resolve => setTimeout(resolve, 500));
  }

  logger.info({ totalInserted, totalSkipped, totalFailed }, 'Adzuna sync complete — running GC');

  // ── Garbage Collection: delete stale jobs ─────────────────────────────────
  await runGarbageCollection();
}

// ─── Cron Registration ────────────────────────────────────────────────────────

export function startAdzunaCron(): void {
  const schedule = config.jobCronSchedule;

  if (!cron.validate(schedule)) {
    logger.error({ schedule }, 'Invalid JOB_CRON_SCHEDULE — Adzuna sync disabled');
    return;
  }

  cron.schedule(schedule, async () => {
    logger.info({ schedule }, 'Adzuna sync cron triggered');
    try {
      await runAdzunaSync();
    } catch (err) {
      logger.error({ err }, 'Adzuna sync cron failed');
    }
  });

  logger.info({ schedule }, '✅ Adzuna job sync cron registered');
}

