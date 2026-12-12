import axios, { AxiosError } from 'axios';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';

export class MlServiceError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MlServiceError';
  }
}

function makeHmacHeaders(): Record<string, string> {
  if (!config.internalServiceSecret) return {};
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto
    .createHmac('sha256', config.internalServiceSecret)
    .update(timestamp)
    .digest('hex');
  return {
    'X-Internal-Secret': signature,
    'X-Request-Timestamp': timestamp,
  };
}

function mapAxiosError(err: unknown, fallbackMsg: string): MlServiceError {
  if (err instanceof AxiosError) {
    const status = err.response?.status ?? 503;
    const detail = (err.response?.data as { detail?: string } | undefined)?.detail ?? err.message;
    const code = status === 503 ? 'ML_MODEL_UNAVAILABLE' : status === 422 ? 'INVALID_DOCUMENT' : 'ML_SERVICE_ERROR';
    return new MlServiceError(status, code, detail || fallbackMsg);
  }
  return new MlServiceError(503, 'ML_SERVICE_UNAVAILABLE', err instanceof Error ? err.message : fallbackMsg);
}

export async function parseResumeBufferWithML(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<Record<string, unknown>> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
  form.append('file', blob, fileName);
  try {
    const resp = await fetch(`${config.mlServiceUrl}/parse-file`, {
      method: 'POST',
      headers: makeHmacHeaders(),
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    const json = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok) {
      const detail = typeof json['detail'] === 'string' ? json['detail'] : `Parser returned ${resp.status}`;
      const code = resp.status === 503 ? 'ML_MODEL_UNAVAILABLE' : resp.status === 422 ? 'INVALID_DOCUMENT' : 'ML_SERVICE_ERROR';
      throw new MlServiceError(resp.status, code, detail);
    }
    return json;
  } catch (err) {
    if (err instanceof MlServiceError) throw err;
    logger.error({ err, fileName }, 'ML parse-file request failed');
    throw mapAxiosError(err, 'Resume parsing service failed');
  }
}

export async function analyzeResumeWithML(payload: {
  parsed_resume?: Record<string, unknown> | undefined;
  resume_text?: string | undefined;
  job_title: string;
  job_description: string;
  layout_metadata?: Record<string, unknown> | undefined;
}): Promise<Record<string, unknown>> {
  try {
    const resp = await axios.post<Record<string, unknown>>(
      `${config.mlServiceUrl}/analyze`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          ...makeHmacHeaders(),
        },
        timeout: 60_000,
      },
    );
    return resp.data;
  } catch (err) {
    logger.error({ err }, 'ML analyze request failed');
    throw mapAxiosError(err, 'ML analysis service unavailable');
  }
}

export async function checkAtsWithML(payload: {
  parsed_resume?: Record<string, unknown>;
  resume_text?: string;
  job_title: string;
  job_description: string;
}): Promise<Record<string, unknown>> {
  try {
    const resp = await axios.post<Record<string, unknown>>(
      `${config.mlServiceUrl}/ats-check`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          ...makeHmacHeaders(),
        },
        timeout: 30_000,
      },
    );
    return resp.data;
  } catch (err) {
    throw mapAxiosError(err, 'ATS checker failed');
  }
}

export async function matchJobsWithML(payload: {
  parsed_resume?: Record<string, unknown>;
  resume_text?: string;
  jobs: Array<{ job_id: string; title: string; company: string; description: string }>;
}): Promise<Array<Record<string, unknown>>> {
  try {
    const resp = await axios.post<Array<Record<string, unknown>>>(
      `${config.mlServiceUrl}/match-jobs`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          ...makeHmacHeaders(),
        },
        timeout: 90_000,
      },
    );
    return resp.data;
  } catch (err) {
    logger.error({ err }, 'ML match-jobs request failed');
    throw mapAxiosError(err, 'ML job matching service unavailable');
  }
}

export async function recommendProfileWithML(payload: {
  parsed_resume?: Record<string, unknown> | undefined;
  resume_text?: string | undefined;
  layout_metadata?: Record<string, unknown> | undefined;
}): Promise<Record<string, unknown>> {
  try {
    const resp = await axios.post<Record<string, unknown>>(
      `${config.mlServiceUrl}/recommend-profile`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          ...makeHmacHeaders(),
        },
        timeout: 90_000,
      },
    );
    return resp.data;
  } catch (err) {
    logger.error({ err }, 'ML recommend-profile request failed');
    throw mapAxiosError(err, 'ML profiling & recommendation service unavailable');
  }
}

export async function embedTextWithML(text: string, targetDim: number = 768): Promise<number[]> {
  try {
    const resp = await axios.post<{ embedding: number[] }>(
      `${config.mlServiceUrl}/embed`,
      { text: text.slice(0, 20000), target_dim: targetDim },
      {
        headers: {
          'Content-Type': 'application/json',
          ...makeHmacHeaders(),
        },
        timeout: 30_000,
      },
    );
    return resp.data.embedding;
  } catch (err) {
    logger.error({ err }, 'ML embed request failed');
    throw mapAxiosError(err, 'Embedding service unavailable');
  }
}

export async function extractSkillsWithML(
  text: string,
  isJobDescription: boolean = false,
): Promise<Record<string, unknown>> {
  try {
    const resp = await axios.post<Record<string, unknown>>(
      `${config.mlServiceUrl}/extract-skills`,
      { text, is_job_description: isJobDescription },
      {
        headers: {
          'Content-Type': 'application/json',
          ...makeHmacHeaders(),
        },
        timeout: 30_000,
      },
    );
    return resp.data;
  } catch (err) {
    throw mapAxiosError(err, 'Skill extraction service unavailable');
  }
}

export async function getMlModelInfo(): Promise<Record<string, unknown>> {
  try {
    const resp = await axios.get<Record<string, unknown>>(`${config.mlServiceUrl}/model-info`, {
      timeout: 10_000,
    });
    return resp.data;
  } catch (err) {
    throw mapAxiosError(err, 'ML model info unavailable');
  }
}

export async function getMlHealth(): Promise<Record<string, unknown>> {
  try {
    const resp = await axios.get<Record<string, unknown>>(`${config.mlServiceUrl}/health`, {
      timeout: 5_000,
    });
    return resp.data;
  } catch (err) {
    throw mapAxiosError(err, 'ML service unreachable');
  }
}
