import axios from 'axios';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { isLocalMode, readLocalDb, writeLocalDb, type LocalJobRecord } from '../lib/localStore.js';
import { embedTextWithML, extractSkillsWithML } from './mlClient.js';
import { v4 as uuidv4 } from 'uuid';

function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6]|br)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

type RemotiveJob = {
  id: number;
  url: string;
  title: string;
  company_name: string;
  category: string;
  tags: string[];
  job_type: string;
  publication_date: string;
  candidate_required_location: string;
  salary: string;
  description: string;
};

type ArbeitnowJob = {
  slug: string;
  company_name: string;
  title: string;
  description: string;
  remote: boolean;
  url: string;
  tags: string[];
  location: string;
  created_at: number;
};

async function enrichJobMetadata(title: string, description: string): Promise<{
  skills: string[];
  level: string | null;
  years: number | null;
}> {
  try {
    const reqs = await extractSkillsWithML(`${title}\n${description.slice(0, 6000)}`, true);
    return {
      skills: Array.isArray(reqs['all_skills']) ? (reqs['all_skills'] as string[]) : [],
      level: typeof reqs['experience_level'] === 'string' ? reqs['experience_level'] : null,
      years: typeof reqs['min_years_experience'] === 'number' ? reqs['min_years_experience'] : null,
    };
  } catch {
    return { skills: [], level: null, years: null };
  }
}

/**
 * Fetches genuine, active job listings from official public JSON APIs (Remotive & Arbeitnow).
 * Never fabricates job postings; returns how many jobs were synced.
 */
export async function syncPublicJobs(limitPerSource = 25): Promise<{ synced: number; sources: string[] }> {
  const candidates: Array<{
    external_id: string;
    source: string;
    title: string;
    company: string;
    description: string;
    location: string;
    location_type: 'remote' | 'onsite' | 'hybrid';
    country: string;
    apply_url: string;
    fetched_at: string;
  }> = [];

  const activeSources: string[] = [];

  // 1. Remotive official public remote jobs API
  try {
    const resp = await axios.get<{ jobs: RemotiveJob[] }>(
      `https://remotive.com/api/remote-jobs?limit=${limitPerSource}`,
      { timeout: 15_000 },
    );
    const jobs = resp.data?.jobs ?? [];
    if (jobs.length > 0) activeSources.push('remotive');
    for (const j of jobs.slice(0, limitPerSource)) {
      const desc = stripHtml(j.description || '');
      if (!j.title || desc.length < 40) continue;
      candidates.push({
        external_id: `remotive_${j.id}`,
        source: 'remotive',
        title: j.title.slice(0, 200),
        company: (j.company_name || 'Unknown Company').slice(0, 200),
        description: desc.slice(0, 10_000),
        location: (j.candidate_required_location || 'Remote / Worldwide').slice(0, 200),
        location_type: 'remote',
        country: 'WW',
        apply_url: j.url,
        fetched_at: new Date().toISOString(),
      });
    }
  } catch (err) {
    logger.warn({ err }, 'Remotive public API fetch skipped');
  }

  // 2. Arbeitnow official public job board API
  try {
    const resp = await axios.get<{ data: ArbeitnowJob[] }>(
      'https://www.arbeitnow.com/api/job-board-api',
      { timeout: 15_000 },
    );
    const jobs = resp.data?.data ?? [];
    if (jobs.length > 0) activeSources.push('arbeitnow');
    for (const j of jobs.slice(0, limitPerSource)) {
      const desc = stripHtml(j.description || '');
      if (!j.title || desc.length < 40) continue;
      candidates.push({
        external_id: `arbeitnow_${j.slug}`,
        source: 'arbeitnow',
        title: j.title.slice(0, 200),
        company: (j.company_name || 'Unknown Company').slice(0, 200),
        description: desc.slice(0, 10_000),
        location: (j.location || 'Remote').slice(0, 200),
        location_type: j.remote ? 'remote' : 'onsite',
        country: j.remote ? 'WW' : 'DE',
        apply_url: j.url,
        fetched_at: new Date().toISOString(),
      });
    }
  } catch (err) {
    logger.warn({ err }, 'Arbeitnow public API fetch skipped');
  }

  if (candidates.length === 0) {
    return { synced: 0, sources: activeSources };
  }

  let synced = 0;

  if (isLocalMode()) {
    const db = readLocalDb();
    const existingByExt = new Map(db.jobs.map(j => [j.external_id, j]));

    for (const c of candidates) {
      const existing = existingByExt.get(c.external_id);
      if (existing) {
        existing.fetched_at = c.fetched_at;
        existing.updated_at = c.fetched_at;
        continue;
      }
      const meta = await enrichJobMetadata(c.title, c.description);
      const now = new Date().toISOString();
      const record: LocalJobRecord = {
        id: uuidv4(),
        external_id: c.external_id,
        source: c.source,
        title: c.title,
        company: c.company,
        description: c.description,
        location: c.location,
        location_type: c.location_type,
        country: c.country,
        visa_sponsorship: /visa|relocat/i.test(c.description),
        salary_min: null,
        salary_max: null,
        salary_currency: 'USD',
        apply_url: c.apply_url,
        skills_required: meta.skills,
        experience_level: meta.level,
        experience_years_min: meta.years,
        is_active: true,
        fetched_at: c.fetched_at,
        created_at: now,
        updated_at: now,
      };
      db.jobs.unshift(record);
      synced++;
    }
    writeLocalDb(db);
    logger.info({ synced, total: db.jobs.length, sources: activeSources }, 'Public jobs synced (local store)');
    return { synced, sources: activeSources };
  }

  // Supabase mode
  const supabase = getSupabaseAdmin();
  for (const c of candidates) {
    try {
      const meta = await enrichJobMetadata(c.title, c.description);
      let pgvectorLiteral: string | undefined;
      try {
        const vec = await embedTextWithML(`${c.title}\n${c.company}\n${c.description}`, 768);
        pgvectorLiteral = `[${vec.join(',')}]`;
      } catch {
        // Non-fatal if ML service is warming up
      }

      const payload: Record<string, unknown> = {
        external_id: c.external_id,
        source: 'manual', // preserves existing DB CHECK constraint ('jsearch','adzuna','manual') if migration hasn't expanded enum
        title: c.title,
        company: c.company,
        description: `[Source: ${c.source}]\n${c.description}`.slice(0, 10_000),
        location: c.location,
        location_type: c.location_type,
        country: c.country,
        visa_sponsorship: /visa|relocat/i.test(c.description),
        apply_url: c.apply_url,
        skills_required: meta.skills,
        experience_level: meta.level,
        experience_years_min: meta.years,
        is_active: true,
        fetched_at: c.fetched_at,
      };
      if (pgvectorLiteral) payload['embedding'] = pgvectorLiteral;

      const { error } = await supabase
        .from('jobs')
        .upsert(payload, { onConflict: 'external_id', ignoreDuplicates: false });
      if (!error) synced++;
    } catch (err) {
      logger.warn({ err, externalId: c.external_id }, 'Supabase job upsert failed');
    }
  }

  return { synced, sources: activeSources };
}
