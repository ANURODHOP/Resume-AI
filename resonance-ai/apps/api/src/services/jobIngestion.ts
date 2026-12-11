import axios from 'axios';
import cron from 'node-cron';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { embedTextWithML } from './mlClient.js';

// ─── JSearch API Response Types ───────────────────────────────────────────────
type JSearchJob = {
  job_id: string;
  job_title: string;
  employer_name: string;
  job_description: string;
  job_city: string;
  job_country: string;
  job_is_remote: boolean;
  job_min_salary: number | null;
  job_max_salary: number | null;
  job_salary_currency: string | null;
  job_apply_link: string;
  job_offer_expiration_datetime_utc: string | null;
};

type JSearchResponse = {
  data: JSearchJob[];
  status: string;
};

type NormalizedJob = {
  external_id: string;
  source: 'jsearch';
  title: string;
  company: string;
  description: string;
  location: string;
  location_type: 'remote' | 'onsite';
  country: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  apply_url: string;
  expires_at: string | null;
  is_active: boolean;
  fetched_at: string;
};

// ─── Normalization ─────────────────────────────────────────────────────────────
function normalizeJob(job: JSearchJob): NormalizedJob {
  return {
    external_id: `jsearch_${job.job_id}`,
    source: 'jsearch' as const,
    title: job.job_title,
    company: job.employer_name,
    description: job.job_description.slice(0, 10000), // Cap at 10k chars
    location: `${job.job_city ?? 'Remote'}, ${job.job_country ?? 'US'}`,
    location_type: job.job_is_remote ? ('remote' as const) : ('onsite' as const),
    country: job.job_country ?? 'US',
    salary_min: job.job_min_salary ?? null,
    salary_max: job.job_max_salary ?? null,
    salary_currency: job.job_salary_currency ?? 'USD',
    apply_url: job.job_apply_link,
    expires_at: job.job_offer_expiration_datetime_utc ?? null,
    is_active: true,
    fetched_at: new Date().toISOString(),
  };
}

// ─── Main Ingestion Function ───────────────────────────────────────────────────
export async function ingestJobs(
  query: string = 'software engineer',
  location: string = 'United States',
): Promise<void> {
  logger.info({ query, location }, 'Starting job ingestion');

  let jobs: JSearchJob[] = [];

  try {
    const response = await axios.get<JSearchResponse>(
      'https://jsearch.p.rapidapi.com/search',
      {
        params: { query: `${query} in ${location}`, num_pages: 1, page: 1 },
        headers: {
          'x-rapidapi-key': config.jsearchApiKey,
          'x-rapidapi-host': 'jsearch.p.rapidapi.com',
        },
        timeout: 30_000,
      },
    );
    jobs = response.data.data;
  } catch (err) {
    logger.error({ err }, 'Failed to fetch jobs from JSearch');
    return;
  }

  const supabase = getSupabaseAdmin();
  let inserted = 0;
  let skipped = 0;
  let failed = 0;

  // Process jobs sequentially to avoid rate-limiting Gemini embeddings
  for (const rawJob of jobs.slice(0, config.jobIngestLimit)) {
    try {
      const normalized = normalizeJob(rawJob);

      // Generate embedding from title + description
      const textToEmbed = `${normalized.title}\n${normalized.company}\n${normalized.description}`;
      const embedding = await embedTextWithML(textToEmbed, 768);

      // Upsert to DB — ON CONFLICT external_id updates embedding and metadata
      const { error } = await supabase.from('jobs').upsert(
        { ...normalized, embedding: JSON.stringify(embedding) },
        { onConflict: 'external_id', ignoreDuplicates: false },
      );

      if (error) {
        logger.error({ error, external_id: normalized.external_id }, 'Failed to upsert job');
        failed++;
      } else {
        inserted++;
      }

      // Rate limit: 100ms pause between embeddings to avoid hitting Gemini quota
      await new Promise<void>(resolve => setTimeout(resolve, 100));
    } catch (err) {
      logger.error({ err, jobId: rawJob.job_id }, 'Error processing job');
      failed++;
    }
  }

  logger.info({ inserted, skipped, failed, total: jobs.length }, 'Job ingestion complete');
}

// ─── Cron Job Registration ─────────────────────────────────────────────────────
export function startJobIngestionCron(): void {
  if (!cron.validate(config.jobCronSchedule)) {
    logger.error(
      { schedule: config.jobCronSchedule },
      'Invalid cron schedule — job ingestion disabled',
    );
    return;
  }

  cron.schedule(config.jobCronSchedule, async () => {
    logger.info('Job ingestion cron triggered');
    // Ingest for multiple job categories
    const queries = [
      'software engineer',
      'data scientist',
      'product manager',
      'devops engineer',
    ];
    for (const query of queries) {
      await ingestJobs(query);
    }
  });

  logger.info({ schedule: config.jobCronSchedule }, 'Job ingestion cron registered');
}
