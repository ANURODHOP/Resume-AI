import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export type LocalResumeRecord = {
  id: string;
  user_id: string;
  storage_path: string;
  file_name: string;
  file_url: string;
  file_size_bytes: number;
  status: 'pending' | 'parsing' | 'embedding' | 'ready' | 'error';
  is_primary: boolean;
  parsed_json: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

export type LocalJobRecord = {
  id: string;
  external_id: string | null;
  source: string;
  title: string;
  company: string;
  description: string;
  location: string;
  location_type: 'remote' | 'onsite' | 'hybrid';
  country: string;
  visa_sponsorship: boolean;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_text?: string | null;
  apply_url: string | null;
  skills_required: string[];
  experience_level: string | null;
  experience_years_min: number | null;
  is_active: boolean;
  fetched_at: string;
  created_at: string;
  updated_at: string;
};

export type LocalAnalysisRecord = {
  id: string;
  user_id: string;
  resume_id: string;
  job_id: string | null;
  job_title: string;
  job_description: string;
  overall_score: number;
  ats_score: number;
  skill_match_score: number;
  experience_match_score: number;
  project_relevance_score: number;
  education_match_score: number;
  semantic_similarity: number;
  matching_skills: string[];
  missing_skills: string[];
  partial_skills: string[];
  feature_vector: Record<string, unknown>;
  explanation: Record<string, unknown>;
  ats_details: Record<string, unknown>;
  recommendations: string[];
  model_version: string;
  created_at: string;
};

export type LocalDbShape = {
  profiles: Record<string, { id: string; full_name: string | null; email: string; country: string | null; onboarded_at: string | null; created_at: string; updated_at: string }>;
  resumes: LocalResumeRecord[];
  jobs: LocalJobRecord[];
  analyses: LocalAnalysisRecord[];
  saved_jobs: Array<{ id: string; user_id: string; job_id: string; created_at: string }>;
};

const DATA_DIR = path.resolve(process.cwd(), '.local-data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export function readLocalDb(): LocalDbShape {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    const empty: LocalDbShape = {
      profiles: {},
      resumes: [],
      jobs: [],
      analyses: [],
      saved_jobs: [],
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(empty, null, 2), 'utf-8');
    return empty;
  }
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf-8')) as LocalDbShape;
  } catch {
    return { profiles: {}, resumes: [], jobs: [], analyses: [], saved_jobs: [] };
  }
}

export function writeLocalDb(data: LocalDbShape): void {
  ensureDirs();
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

export function saveLocalUpload(storagePath: string, buffer: Buffer): string {
  ensureDirs();
  const safeRel = storagePath.replace(/\.\./g, '_');
  const fullPath = path.join(UPLOAD_DIR, safeRel);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buffer);
  return fullPath;
}

export function readLocalUpload(storagePath: string): Buffer | null {
  const fullPath = path.join(UPLOAD_DIR, storagePath.replace(/\.\./g, '_'));
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath);
}

export function deleteLocalUpload(storagePath: string): void {
  const fullPath = path.join(UPLOAD_DIR, storagePath.replace(/\.\./g, '_'));
  if (fs.existsSync(fullPath)) {
    try { fs.unlinkSync(fullPath); } catch {}
  }
}

export function isLocalMode(): boolean {
  return config.storageMode === 'local';
}
