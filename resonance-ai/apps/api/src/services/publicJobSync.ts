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

type JobicyJob = {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobGeo?: string;
  jobDescription?: string;
  jobExcerpt?: string;
  jobLevel?: string;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: string | null;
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

function parseSalaryRange(raw: string | undefined): { min: number | null; max: number | null; text: string | null } {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return { min: null, max: null, text: null };
  const nums: number[] = [];
  const matches = cleaned.matchAll(/(\d+(?:[.,]\d+)?)\s*(k)?/gi);
  for (const m of matches) {
    let val = Number((m[1] ?? '').replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) continue;
    if (m[2] && val < 1000) val *= 1000;
    if (val >= 1000 && val <= 1_000_000) nums.push(Math.round(val));
  }
  return {
    min: nums[0] ?? null,
    max: nums[1] ?? nums[0] ?? null,
    text: cleaned.slice(0, 120),
  };
}

/**
 * Fetches genuine, active job listings from official public JSON APIs (Remotive & Arbeitnow).
 * Optionally accepts domain/skill search queries to discover role-relevant listings.
 * Never fabricates job postings; returns synced counts, sources, and any provider error message.
 */
export async function syncPublicJobs(
  limitPerSource = 25,
  searchQueries: string[] = [],
): Promise<{ synced: number; sources: string[]; providerError: string | null }> {
  const candidates: Array<{
    external_id: string;
    source: string;
    title: string;
    company: string;
    description: string;
    location: string;
    location_type: 'remote' | 'onsite' | 'hybrid';
    country: string;
    salary_min: number | null;
    salary_max: number | null;
    salary_text: string | null;
    apply_url: string;
    fetched_at: string;
  }> = [];

  const seenExternalIds = new Set<string>();
  const activeSources: string[] = [];
  const providerErrors: string[] = [];

  // 1. Remotive official public remote jobs API
  try {
    const resp = await axios.get<{ jobs: RemotiveJob[] }>(
      `https://remotive.com/api/remote-jobs?limit=${limitPerSource}`,
      { timeout: 12_000 },
    );
    const jobs = resp.data?.jobs ?? [];
    if (jobs.length > 0) activeSources.push('remotive');
    for (const j of jobs.slice(0, limitPerSource)) {
      const extId = `remotive_${j.id}`;
      if (seenExternalIds.has(extId)) continue;
      const desc = stripHtml(j.description || '');
      if (!j.title || desc.length < 40) continue;
      seenExternalIds.add(extId);
      const sal = parseSalaryRange(j.salary);
      candidates.push({
        external_id: extId,
        source: 'remotive',
        title: j.title.slice(0, 200),
        company: (j.company_name || 'Unknown Company').slice(0, 200),
        description: desc.slice(0, 10_000),
        location: (j.candidate_required_location || 'Remote / Worldwide').slice(0, 200),
        location_type: 'remote',
        country: 'WW',
        salary_min: sal.min,
        salary_max: sal.max,
        salary_text: sal.text,
        apply_url: j.url,
        fetched_at: new Date().toISOString(),
      });
    }
  } catch (err) {
    logger.warn({ err }, 'Remotive public API fetch skipped');
    providerErrors.push('Remotive job feed unreachable');
  }

  // 2. Jobicy official public remote jobs API (supports profile tag search + salary fields)
  const cleanQueries = searchQueries
    .map((q) => q.trim())
    .filter((q) => q.length >= 2 && q.length <= 40);
  const tagCandidates = cleanQueries
    .map((q) => q.split(/\s+/)[0] ?? '')
    .filter((t) => t.length >= 2)
    .slice(0, 2);
  const jobicyUrls = [
    ...tagCandidates.map(
      (tag) => `https://jobicy.com/api/v2/remote-jobs?count=15&tag=${encodeURIComponent(tag)}`,
    ),
    `https://jobicy.com/api/v2/remote-jobs?count=${limitPerSource}`,
  ];
  let jobicyOk = false;
  for (const url of jobicyUrls) {
    try {
      const resp = await axios.get<{ jobs: JobicyJob[] }>(url, { timeout: 12_000 });
      const jobs = resp.data?.jobs ?? [];
      if (jobs.length > 0) jobicyOk = true;
      for (const j of jobs.slice(0, limitPerSource)) {
        const extId = `jobicy_${j.id}`;
        if (seenExternalIds.has(extId)) continue;
        const desc = stripHtml(j.jobDescription || j.jobExcerpt || '');
        if (!j.jobTitle || desc.length < 40) continue;
        seenExternalIds.add(extId);
        const sMin = typeof j.salaryMin === 'number' && j.salaryMin > 0 ? Math.round(j.salaryMin) : null;
        const sMax = typeof j.salaryMax === 'number' && j.salaryMax > 0 ? Math.round(j.salaryMax) : null;
        const sCur = j.salaryCurrency || (sMin || sMax ? 'USD' : null);
        candidates.push({
          external_id: extId,
          source: 'jobicy',
          title: j.jobTitle.slice(0, 200),
          company: (j.companyName || 'Unknown Company').slice(0, 200),
          description: desc.slice(0, 10_000),
          location: (j.jobGeo || 'Remote').slice(0, 200),
          location_type: 'remote',
          country: 'WW',
          salary_min: sMin,
          salary_max: sMax,
          salary_text: sMin && sMax ? `${sCur ?? 'USD'} ${sMin.toLocaleString()} - ${sMax.toLocaleString()}` : null,
          apply_url: j.url,
          fetched_at: new Date().toISOString(),
        });
      }
    } catch (err) {
      logger.warn({ err, url }, 'Jobicy public API fetch skipped');
    }
  }
  if (jobicyOk) {
    activeSources.push('jobicy');
  } else {
    providerErrors.push('Jobicy job feed unreachable');
  }

  // 3. Arbeitnow official public job board API (pages 1-2, prioritizing query-matching jobs)
  try {
    const [p1, p2] = await Promise.allSettled([
      axios.get<{ data: ArbeitnowJob[] }>('https://www.arbeitnow.com/api/job-board-api?page=1', { timeout: 12_000 }),
      axios.get<{ data: ArbeitnowJob[] }>('https://www.arbeitnow.com/api/job-board-api?page=2', { timeout: 12_000 }),
    ]);
    const rawArbeit: ArbeitnowJob[] = [
      ...(p1.status === 'fulfilled' ? (p1.value.data?.data ?? []) : []),
      ...(p2.status === 'fulfilled' ? (p2.value.data?.data ?? []) : []),
    ];
    const sortedArbeit = cleanQueries.length
      ? [...rawArbeit].sort((a, b) => {
          const scoreJob = (j: ArbeitnowJob): number => {
            const hay = `${j.title} ${(j.tags ?? []).join(' ')}`.toLowerCase();
            return cleanQueries.reduce((acc, q) => (hay.includes(q.toLowerCase()) ? acc + 1 : acc), 0);
          };
          return scoreJob(b) - scoreJob(a);
        })
      : rawArbeit;

    if (sortedArbeit.length > 0) activeSources.push('arbeitnow');
    for (const j of sortedArbeit.slice(0, limitPerSource)) {
      const extId = `arbeitnow_${j.slug}`;
      if (seenExternalIds.has(extId)) continue;
      const desc = stripHtml(j.description || '');
      if (!j.title || desc.length < 40) continue;
      seenExternalIds.add(extId);
      candidates.push({
        external_id: extId,
        source: 'arbeitnow',
        title: j.title.slice(0, 200),
        company: (j.company_name || 'Unknown Company').slice(0, 200),
        description: desc.slice(0, 10_000),
        location: (j.location || 'Remote').slice(0, 200),
        location_type: j.remote ? 'remote' : 'onsite',
        country: j.remote ? 'WW' : 'DE',
        salary_min: null,
        salary_max: null,
        salary_text: null,
        apply_url: j.url,
        fetched_at: new Date().toISOString(),
      });
    }
  } catch (err) {
    logger.warn({ err }, 'Arbeitnow public API fetch skipped');
    providerErrors.push('Arbeitnow job feed unreachable');
  }

  if (candidates.length === 0) {
    return {
      synced: 0,
      sources: activeSources,
      providerError: providerErrors.length > 0 ? providerErrors.join('; ') : null,
    };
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
        if (!existing.salary_text && c.salary_text) existing.salary_text = c.salary_text;
        if (existing.salary_min === null && c.salary_min !== null) existing.salary_min = c.salary_min;
        if (existing.salary_max === null && c.salary_max !== null) existing.salary_max = c.salary_max;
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
        salary_min: c.salary_min,
        salary_max: c.salary_max,
        salary_currency: c.salary_min || c.salary_text ? 'USD' : null,
        salary_text: c.salary_text,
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
    return {
      synced,
      sources: activeSources,
      providerError: activeSources.length === 0 ? providerErrors.join('; ') : null,
    };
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
        salary_min: c.salary_min,
        salary_max: c.salary_max,
        salary_currency: c.salary_min ? 'USD' : null,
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

  return {
    synced,
    sources: activeSources,
    providerError: activeSources.length === 0 ? providerErrors.join('; ') : null,
  };
}
