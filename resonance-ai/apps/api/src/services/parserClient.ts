import axios, { AxiosError } from 'axios';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';

function generateHmacHeaders(): Record<string, string> {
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

export type ParsedResumeResponse = {
  full_name: string;
  email: string;
  phone: string | null;
  linkedin: string | null;
  summary: string | null;
  skills: string[];
  experience: Array<{
    company: string;
    title: string;
    start_date: string;
    end_date: string | null;
    bullets: string[];
  }>;
  education: Array<{
    institution: string;
    degree: string;
    field: string;
    graduation_year: number | null;
  }>;
  certifications: string[];
  raw_text: string;
};

type ParserErrorResponse = {
  detail?: string;
};

export async function callParserService(
  storagePath: string,
  userId: string,
  resumeId: string,
): Promise<ParsedResumeResponse> {
  try {
    const response = await axios.post<ParsedResumeResponse>(
      `${config.parserServiceUrl}/parse`,
      { storage_path: storagePath, user_id: userId, resume_id: resumeId },
      {
        headers: {
          'Content-Type': 'application/json',
          ...generateHmacHeaders(),
        },
        timeout: 60_000, // 60s timeout — large PDFs can take a moment
      },
    );
    return response.data;
  } catch (err) {
    if (err instanceof AxiosError) {
      const errorData = err.response?.data as ParserErrorResponse | undefined;
      logger.error(
        { status: err.response?.status, data: errorData },
        'Parser service error',
      );
      throw new Error(
        `Parser service failed: ${errorData?.detail ?? err.message}`,
      );
    }
    throw err;
  }
}

/**
 * Fires the async /process-resume webhook on the Flask service.
 *
 * This is the NEW preferred trigger for upload and set-active events.
 * It returns 202 immediately — Flask runs the pipeline in a BackgroundTask
 * and POSTs the structured result back to the Node.js callback URL once done.
 *
 * The callback URL must be the full URL of the Node.js /api/v1/resumes/:id/parsed-data
 * endpoint, which is protected by requireInternalAuth (HMAC only).
 *
 * This function is fire-and-forget from the caller's perspective — it logs
 * errors but does NOT throw, so a Flask service outage never breaks an upload.
 *
 * @param storagePath   - Path within the Supabase Storage bucket
 * @param userId        - UUID of the owning user
 * @param resumeId      - UUID of the resume DB record
 * @param apiBaseUrl    - Base URL of the Node.js API (e.g. http://api:4000)
 */
export async function triggerProcessResume(
  storagePath: string,
  userId: string,
  resumeId: string,
  apiBaseUrl: string,
): Promise<void> {
  const callbackUrl = `${apiBaseUrl}/api/v1/resumes/${resumeId}/parsed-data`;

  try {
    await axios.post(
      `${config.parserServiceUrl}/process-resume`,
      {
        storage_path: storagePath,
        user_id: userId,
        resume_id: resumeId,
        api_callback_url: callbackUrl,
      },
      {
        headers: {
          'Content-Type': 'application/json',
          ...generateHmacHeaders(),
        },
        timeout: 10_000, // Short timeout — this is a fire-and-forget trigger
      },
    );
    logger.info({ resumeId }, 'Process-resume webhook triggered successfully');
  } catch (err) {
    // Non-fatal: log the error but let the upload succeed.
    // The resume will remain in 'pending' status; a future retry mechanism
    // or manual re-trigger can kick off processing.
    if (err instanceof AxiosError) {
      logger.error(
        { status: err.response?.status, resumeId },
        'Failed to trigger process-resume webhook (non-fatal)',
      );
    } else {
      logger.error({ err, resumeId }, 'Unexpected error triggering process-resume webhook (non-fatal)');
    }
  }
}
