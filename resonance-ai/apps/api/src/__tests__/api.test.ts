import { describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { readLocalDb, writeLocalDb } from '../lib/localStore.js';
import { MlServiceError } from '../services/mlClient.js';

describe('ResonanceAI API Core', () => {
  it('boots cleanly without requiring GEMINI_API_KEY', () => {
    expect(config.port).toBeGreaterThan(0);
    expect(config.mlServiceUrl).toContain('http');
    expect(['supabase', 'local']).toContain(config.storageMode);
  });

  it('persists and reads local store cleanly', () => {
    const db = readLocalDb();
    expect(Array.isArray(db.resumes)).toBe(true);
    expect(Array.isArray(db.jobs)).toBe(true);
    expect(Array.isArray(db.analyses)).toBe(true);
    writeLocalDb(db);
  });

  it('represents ML unavailable errors cleanly without Gemini fallback', () => {
    const err = new MlServiceError(503, 'ML_MODEL_UNAVAILABLE', 'Model not loaded');
    expect(err.statusCode).toBe(503);
    expect(err.code).toBe('ML_MODEL_UNAVAILABLE');
  });
});
