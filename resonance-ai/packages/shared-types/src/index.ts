/**
 * @fileoverview @resonance-ai/shared-types
 *
 * Single source of truth for all TypeScript types and Zod runtime schemas
 * shared across the Next.js frontend, Node.js API, and Python-bridge clients.
 *
 * Conventions:
 *  - Every exported Zod schema is named `<Entity>Schema` (PascalCase + "Schema").
 *  - The corresponding TypeScript type is inferred via `z.infer<>` and exported
 *    alongside its schema.
 *  - Dates from Supabase arrive as ISO 8601 strings over the wire; they are
 *    modelled as `string` here (with `.datetime()` constraint) and should be
 *    converted to `Date` objects at the application boundary if needed.
 *  - DB `vector(768)` columns are not represented here — they are never
 *    returned in JSON API responses; they live exclusively inside PostgreSQL.
 *
 * @module @resonance-ai/shared-types
 */

import { z } from 'zod';

// =============================================================================
// SECTION A — Branded UUID type
// =============================================================================

/**
 * Internal branding symbol — never exported; only used to build the Brand
 * utility type below.
 */
declare const __brand: unique symbol;

/**
 * Generic branding utility.  Attaches a compile-time phantom tag to a base
 * type so that structurally identical types cannot be accidentally mixed.
 *
 * @example
 * type UserId = Brand<string, 'UserId'>;
 * type PostId = Brand<string, 'PostId'>;
 * declare const uid: UserId;
 * const pid: PostId = uid; // ✗ Type error — brands differ
 */
type Brand<T, TBrand extends string> = T & { readonly [__brand]: TBrand };

/**
 * Branded UUID string.  Prevents mixing raw `string` values with typed
 * identifiers throughout the codebase.
 *
 * Construct one via the {@link toUUID} helper after validating with
 * `z.string().uuid()`.
 *
 * @example
 * const id = toUUID('550e8400-e29b-41d4-a716-446655440000');
 */
export type UUID = Brand<string, 'UUID'>;

/**
 * Casts a pre-validated UUID string to the branded {@link UUID} type.
 * Caller is responsible for ensuring the input is a valid v4 UUID string —
 * use `z.string().uuid().parse()` before calling this at runtime boundaries.
 *
 * @param raw - A validated UUID string.
 * @returns The same string narrowed to the {@link UUID} branded type.
 */
export function toUUID(raw: string): UUID {
  return raw as UUID;
}

// =============================================================================
// SECTION B — Enums (Zod schemas + inferred TypeScript types)
// =============================================================================

/**
 * Resume pipeline lifecycle states.
 * Maps exactly to the DB CHECK constraint on `resumes.status`.
 *
 * ```
 * pending → parsing → embedding → ready
 *                                  ↘ error (any step)
 * ```
 */
export const ResumeStatusSchema = z.enum([
  'pending',
  'parsing',
  'embedding',
  'ready',
  'error',
]);
/** @see {@link ResumeStatusSchema} */
export type ResumeStatus = z.infer<typeof ResumeStatusSchema>;

/**
 * Job posting data source.
 * Maps exactly to the DB CHECK constraint on `jobs.source`.
 */
export const JobSourceSchema = z.enum(['jsearch', 'adzuna', 'manual']);
/** @see {@link JobSourceSchema} */
export type JobSource = z.infer<typeof JobSourceSchema>;

/**
 * Work-location model for a job posting.
 * Maps exactly to the DB CHECK constraint on `jobs.location_type`.
 */
export const LocationTypeSchema = z.enum(['onsite', 'remote', 'hybrid']);
/** @see {@link LocationTypeSchema} */
export type LocationType = z.infer<typeof LocationTypeSchema>;

/**
 * AI mock-interview session lifecycle states.
 * Maps exactly to the DB CHECK constraint on `interview_sessions.status`.
 */
export const InterviewStatusSchema = z.enum([
  'pending',
  'active',
  'completed',
  'error',
]);
/** @see {@link InterviewStatusSchema} */
export type InterviewStatus = z.infer<typeof InterviewStatusSchema>;

// =============================================================================
// SECTION C — Database entity schemas
// =============================================================================

// ─── C.1  profiles ────────────────────────────────────────────────────────────

/**
 * Zod schema for the `public.profiles` table row.
 *
 * - `id` mirrors `auth.users.id` — not a surrogate key.
 * - `avatar_url` / `full_name` are nullable; filled by Google OAuth metadata.
 * - `created_at` / `updated_at` are ISO 8601 datetime strings on the wire.
 */
export const ProfileSchema = z.object({
  /** UUID matching `auth.users.id` */
  id: z.string().uuid(),
  full_name: z.string().nullable(),
  /** Must be a valid absolute URL when non-null */
  avatar_url: z.string().url().nullable(),
  email: z.string().email(),
  /** ISO 8601 datetime string — convert to Date at the application boundary */
  created_at: z.string().datetime(),
  /** ISO 8601 datetime string — convert to Date at the application boundary */
  updated_at: z.string().datetime(),
});
/** @see {@link ProfileSchema} */
export type Profile = z.infer<typeof ProfileSchema>;

// ─── C.2  ParsedResumeJson (nested inside Resume) ────────────────────────────

/**
 * Zod schema for a single work-experience entry produced by the Python parser.
 *
 * `start_date` and `end_date` are stored as `YYYY-MM` partial dates, not full
 * ISO datetimes, matching the parser's output format.
 */
export const ExperienceEntrySchema = z.object({
  company: z.string(),
  title: z.string(),
  /** Partial date string — format: `YYYY-MM` */
  start_date: z.string().regex(/^\d{4}-\d{2}$/, {
    message: 'start_date must be in YYYY-MM format',
  }),
  /** Partial date string — format: `YYYY-MM`, or null for current roles */
  end_date: z
    .string()
    .regex(/^\d{4}-\d{2}$/, { message: 'end_date must be in YYYY-MM format' })
    .nullable(),
  /** Achievement / responsibility bullets */
  bullets: z.array(z.string()),
});
/** @see {@link ExperienceEntrySchema} */
export type ExperienceEntry = z.infer<typeof ExperienceEntrySchema>;

/**
 * Zod schema for a single education entry produced by the Python parser.
 */
export const EducationEntrySchema = z.object({
  institution: z.string(),
  degree: z.string(),
  field: z.string(),
  /** Four-digit graduation year, or null if still in progress */
  graduation_year: z.number().int().nullable(),
});
/** @see {@link EducationEntrySchema} */
export type EducationEntry = z.infer<typeof EducationEntrySchema>;

/**
 * Zod schema for the structured JSON the Python parsing service writes into
 * `resumes.parsed_json` (JSONB column).
 *
 * This is the canonical contract between the Python parser and all TypeScript
 * consumers.  Validate inbound parser responses with `.safeParse()`.
 */
export const ParsedResumeJsonSchema = z.object({
  full_name: z.string(),
  email: z.string().email(),
  /** E.164 or free-form phone string; null when absent from the document */
  phone: z.string().nullable(),
  /** LinkedIn profile URL; null when absent */
  linkedin: z.string().url().nullable(),
  /** Professional summary / objective paragraph; null when absent */
  summary: z.string().nullable(),
  /** Flat list of skill keywords extracted by the parser */
  skills: z.array(z.string()),
  experience: z.array(ExperienceEntrySchema),
  education: z.array(EducationEntrySchema),
  /** Professional certification names */
  certifications: z.array(z.string()),
  /** Full raw text of the original resume document (used for embedding) */
  raw_text: z.string(),
});
/** @see {@link ParsedResumeJsonSchema} */
export type ParsedResumeJson = z.infer<typeof ParsedResumeJsonSchema>;

// ─── C.3  resumes ─────────────────────────────────────────────────────────────

/**
 * Zod schema for the `public.resumes` table row.
 *
 * Notes:
 * - `embedding` (vector(768)) is NOT included — it is never returned in JSON.
 * - `parsed_json` is validated against {@link ParsedResumeJsonSchema} when
 *   non-null; unknown shape is rejected by the schema.
 * - `file_size_bytes` maps to `INTEGER` in Postgres (int32 safe range).
 */
export const ResumeSchema = z.object({
  /** UUID primary key — `gen_random_uuid()` */
  id: z.string().uuid(),
  /** FK → `profiles.id` */
  user_id: z.string().uuid(),
  /** Object key inside the `resumes` Supabase Storage bucket */
  storage_path: z.string().min(1),
  /** Original filename as uploaded by the user */
  file_name: z.string().min(1),
  /** File size in bytes — Postgres INTEGER, so max ~2.1 GB */
  file_size_bytes: z.number().int().positive(),
  status: ResumeStatusSchema,
  /**
   * Structured extraction from the Python parser.
   * Null while `status` is `pending` | `parsing` | `error`.
   */
  parsed_json: ParsedResumeJsonSchema.nullable(),
  /** Populated when `status === 'error'`; null otherwise */
  error_message: z.string().nullable(),
  /** ISO 8601 datetime string */
  created_at: z.string().datetime(),
  /** ISO 8601 datetime string */
  updated_at: z.string().datetime(),
});
/** @see {@link ResumeSchema} */
export type Resume = z.infer<typeof ResumeSchema>;

// ─── C.4  jobs ────────────────────────────────────────────────────────────────

/**
 * Zod schema for the `public.jobs` table row.
 *
 * Notes:
 * - `embedding` (vector(768)) is NOT included.
 * - `salary_currency` is constrained to exactly 3 characters (ISO 4217).
 * - `external_id` is nullable because manual jobs may have no external ID.
 */
export const JobSchema = z.object({
  /** UUID primary key */
  id: z.string().uuid(),
  /** Provider-assigned job ID; unique within Postgres */
  external_id: z.string().nullable(),
  source: JobSourceSchema,
  title: z.string().min(1),
  company: z.string().min(1),
  description: z.string().min(1),
  location: z.string().min(1),
  location_type: LocationTypeSchema,
  /** Minimum salary in local currency; null if not disclosed */
  salary_min: z.number().int().nullable(),
  /** Maximum salary in local currency; null if not disclosed */
  salary_max: z.number().int().nullable(),
  /** ISO 4217 three-letter currency code, e.g. `"USD"` */
  salary_currency: z.string().length(3).nullable(),
  /** Absolute URL to the application page; null for some sources */
  apply_url: z.string().url().nullable(),
  /** Whether the posting is currently surfaced to users */
  is_active: z.boolean(),
  /** ISO 8601 datetime — null means no explicit expiry */
  expires_at: z.string().datetime().nullable(),
  /** ISO 8601 datetime — when this row was last fetched from the source API */
  fetched_at: z.string().datetime(),
  /** ISO 8601 datetime */
  created_at: z.string().datetime(),
  /** ISO 8601 datetime */
  updated_at: z.string().datetime(),
});
/** @see {@link JobSchema} */
export type Job = z.infer<typeof JobSchema>;

// ─── C.5  matches ─────────────────────────────────────────────────────────────

/**
 * Zod schema for the `public.matches` table row.
 *
 * `similarity_score` is a cosine similarity value ∈ [0, 1]; higher = better.
 * Written exclusively by the `match_jobs_for_resume()` PL/pgSQL function
 * running under `service_role`.
 */
export const MatchSchema = z.object({
  /** UUID primary key */
  id: z.string().uuid(),
  /** FK → `resumes.id` */
  resume_id: z.string().uuid(),
  /** FK → `jobs.id` */
  job_id: z.string().uuid(),
  /** FK → `profiles.id` — denormalised for efficient RLS */
  user_id: z.string().uuid(),
  /**
   * Cosine similarity score ∈ [0, 1].
   * Maps to FLOAT8 (double precision) in Postgres.
   */
  similarity_score: z.number().min(0).max(1),
  /** Dense rank of this job among all matches for the given resume; nullable */
  rank: z.number().int().nullable(),
  /** ISO 8601 datetime */
  created_at: z.string().datetime(),
});
/** @see {@link MatchSchema} */
export type Match = z.infer<typeof MatchSchema>;

// ─── C.6  bullet_rewrites ─────────────────────────────────────────────────────

/**
 * Zod schema for the `public.bullet_rewrites` table row.
 *
 * Rows are immutable — there is no `updated_at` column on this table.
 * To iterate, create a new row.
 */
export const BulletRewriteSchema = z.object({
  /** UUID primary key */
  id: z.string().uuid(),
  /** FK → `resumes.id` */
  resume_id: z.string().uuid(),
  /** FK → `profiles.id` */
  user_id: z.string().uuid(),
  original_bullet: z.string().min(1),
  /** Gemini-generated XYZ-formula rewrite */
  rewritten_bullet: z.string().min(1),
  /**
   * Quality score ∈ [0, 10] assigned by Gemini.
   * Maps to FLOAT4 (single precision) in Postgres; null before scoring.
   */
  xyz_score: z.number().min(0).max(10).nullable(),
  /** Free-text feedback from Gemini alongside the rewrite */
  gemini_feedback: z.string().nullable(),
  /** ISO 8601 datetime — immutable, set once on insert */
  created_at: z.string().datetime(),
});
/** @see {@link BulletRewriteSchema} */
export type BulletRewrite = z.infer<typeof BulletRewriteSchema>;

// ─── C.7  interview_sessions ──────────────────────────────────────────────────

/**
 * Zod schema for a single AI-generated interview question.
 * Stored as elements of the `interview_sessions.questions` JSONB array.
 */
export const InterviewQuestionSchema = z.object({
  /** Zero-based index; determines question ordering in the session */
  index: z.number().int().nonnegative(),
  text: z.string().min(1),
  /**
   * Broad taxonomy of the question.
   * `opener` / `closer` are structural (intro / sign-off);
   * `behavioral` / `technical` / `situational` are substantive.
   */
  category: z.enum([
    'behavioral',
    'technical',
    'situational',
    'opener',
    'closer',
  ]),
});
/** @see {@link InterviewQuestionSchema} */
export type InterviewQuestion = z.infer<typeof InterviewQuestionSchema>;

/**
 * Zod schema for a single transcript entry — one question/answer pair.
 * Elements of the `interview_sessions.transcript` JSONB array.
 */
export const TranscriptEntrySchema = z.object({
  /** Zero-based index matching the corresponding {@link InterviewQuestion} */
  question_index: z.number().int(),
  question_text: z.string(),
  answer_text: z.string(),
  /**
   * Speech-recognition confidence ∈ [0, 1]; null if not available from the
   * STT provider for this segment.
   */
  confidence_score: z.number().min(0).max(1).nullable(),
  /** Wall-clock time taken to answer, in fractional seconds; null if unknown */
  duration_seconds: z.number().nonnegative().nullable(),
});
/** @see {@link TranscriptEntrySchema} */
export type TranscriptEntry = z.infer<typeof TranscriptEntrySchema>;

/**
 * Zod schema for the behavioural scoring dimensions in the AI report.
 * Each dimension is scored 0–10 by Gemini.
 */
export const BehavioralScoresSchema = z.object({
  confidence: z.number().min(0).max(10),
  clarity: z.number().min(0).max(10),
  relevance: z.number().min(0).max(10),
  /** How consistently the candidate applied the STAR storytelling method */
  star_method_usage: z.number().min(0).max(10),
  overall: z.number().min(0).max(10),
});
/** @see {@link BehavioralScoresSchema} */
export type BehavioralScores = z.infer<typeof BehavioralScoresSchema>;

/**
 * Zod schema for the AI-generated post-interview report stored in
 * `interview_sessions.ai_report` (JSONB).
 */
export const AIReportSchema = z.object({
  /** Paragraph-level narrative summary of the candidate's performance */
  summary: z.string(),
  scores: BehavioralScoresSchema,
  /** Top-N things the candidate did well */
  strengths: z.array(z.string()),
  /** Top-N areas for improvement */
  improvements: z.array(z.string()),
  /** Job-title suggestions based on the interview performance */
  recommended_roles: z.array(z.string()),
  /** True once the PDF report has been generated and stored in Storage */
  pdf_ready: z.boolean(),
});
/** @see {@link AIReportSchema} */
export type AIReport = z.infer<typeof AIReportSchema>;

/**
 * Zod schema for the `public.interview_sessions` table row.
 *
 * - `questions` and `transcript` are JSONB arrays in Postgres, validated here
 *   against their respective schemas.
 * - `ai_report` is null until the session reaches `completed` status and
 *   the Gemini worker finishes the report generation.
 * - `duration_seconds` is Postgres INTEGER (not a float).
 */
export const InterviewSessionSchema = z.object({
  /** UUID primary key */
  id: z.string().uuid(),
  /** FK → `profiles.id` */
  user_id: z.string().uuid(),
  /** FK → `resumes.id`; optional — session may be run without a resume */
  resume_id: z.string().uuid().nullable(),
  /** FK → `jobs.id`; optional — session may not be targeted at a specific job */
  job_id: z.string().uuid().nullable(),
  status: InterviewStatusSchema,
  /** Ordered list of questions generated at session start */
  questions: z.array(InterviewQuestionSchema),
  /** Accumulated transcript entries, appended after each answer */
  transcript: z.array(TranscriptEntrySchema),
  /**
   * Full AI report; null until `status === 'completed'` and the worker
   * finishes generation.
   */
  ai_report: AIReportSchema.nullable(),
  /** Storage key for the PDF report in the `interview-reports` bucket */
  pdf_report_path: z.string().nullable(),
  /** Total session wall-clock duration in integer seconds */
  duration_seconds: z.number().int().nonnegative().nullable(),
  /** ISO 8601 datetime — null until the session transitions to `active` */
  started_at: z.string().datetime().nullable(),
  /** ISO 8601 datetime — null until the session transitions to `completed` */
  completed_at: z.string().datetime().nullable(),
  /** ISO 8601 datetime */
  created_at: z.string().datetime(),
  /** ISO 8601 datetime */
  updated_at: z.string().datetime(),
});
/** @see {@link InterviewSessionSchema} */
export type InterviewSession = z.infer<typeof InterviewSessionSchema>;

// =============================================================================
// SECTION D — API Request / Response schemas
// =============================================================================

// ─── D.1  POST /api/v1/resumes/process ───────────────────────────────────────

/**
 * Request body for `POST /api/v1/resumes/process`.
 *
 * Sent by the frontend immediately after a successful Supabase Storage upload
 * to trigger the parsing + embedding pipeline.
 */
export const ProcessResumeRequestSchema = z.object({
  /** The Storage object key that was just uploaded, e.g. `"user-uuid/my-cv.pdf"` */
  storage_path: z.string().min(1),
  /** Original filename — stored for display purposes */
  file_name: z.string().min(1),
  /** File size in bytes; must be a positive integer */
  file_size_bytes: z.number().int().positive(),
});
/** @see {@link ProcessResumeRequestSchema} */
export type ProcessResumeRequest = z.infer<typeof ProcessResumeRequestSchema>;

// ─── D.2  POST /api/v1/resumes/:id/rewrite ───────────────────────────────────

/**
 * Request body for `POST /api/v1/resumes/:id/rewrite`.
 *
 * Submits a batch of bullet points (1–20) for XYZ-formula rewriting by Gemini.
 */
export const RewriteRequestSchema = z.object({
  /** Non-empty list of bullet text strings — maximum 20 per request */
  bullets: z.array(z.string().min(1)).min(1).max(20),
});
/** @see {@link RewriteRequestSchema} */
export type RewriteRequest = z.infer<typeof RewriteRequestSchema>;

/**
 * A single bullet rewrite result returned inside {@link RewriteResponseSchema}.
 */
export const BulletRewriteResultSchema = z.object({
  /** The submitted original bullet text */
  original: z.string(),
  /** Gemini XYZ-formula rewrite */
  rewritten: z.string(),
  /** Quality score ∈ [0, 10] */
  xyz_score: z.number().min(0).max(10),
  /** Explanation of why the rewrite improves on the original */
  feedback: z.string(),
});
/** @see {@link BulletRewriteResultSchema} */
export type BulletRewriteResult = z.infer<typeof BulletRewriteResultSchema>;

/**
 * Response body for `POST /api/v1/resumes/:id/rewrite`.
 */
export const RewriteResponseSchema = z.object({
  rewrites: z.array(BulletRewriteResultSchema),
  /** UUID of the resume that was rewritten */
  resume_id: z.string().uuid(),
});
/** @see {@link RewriteResponseSchema} */
export type RewriteResponse = z.infer<typeof RewriteResponseSchema>;

// ─── D.3  Generic API response envelopes ─────────────────────────────────────

/**
 * Factory that wraps a data schema in a typed success envelope.
 *
 * Usage:
 * ```typescript
 * const ResumeResponseSchema = ApiSuccessSchema(ResumeSchema);
 * type ResumeResponse = z.infer<typeof ResumeResponseSchema>;
 * ```
 *
 * The `meta` field is optional — include it when you want to surface tracing
 * or pagination information without breaking strict consumers.
 *
 * @param dataSchema - Any Zod schema representing the `data` payload.
 */
export const ApiSuccessSchema = <T extends z.ZodTypeAny>(dataSchema: T) =>
  z.object({
    success: z.literal(true),
    data: dataSchema,
    meta: z
      .object({
        /** Correlation ID for distributed tracing */
        request_id: z.string(),
        /** ISO 8601 datetime of when the response was generated */
        timestamp: z.string().datetime(),
      })
      .optional(),
  });

/**
 * Standard error envelope returned for all non-2xx API responses.
 *
 * `details` carries additional context (validation errors, upstream messages,
 * etc.) without a fixed schema — consumers must narrow the type explicitly.
 */
export const ApiErrorSchema = z.object({
  success: z.literal(false),
  error: z.object({
    /** Machine-readable error code, e.g. `"RESUME_NOT_FOUND"` */
    code: z.string(),
    /** Human-readable error message suitable for logging */
    message: z.string(),
    /**
     * Arbitrary additional context.
     * Typed as `unknown` — narrow before accessing.
     */
    details: z.unknown().optional(),
  }),
});
/** @see {@link ApiErrorSchema} */
export type ApiError = z.infer<typeof ApiErrorSchema>;

// =============================================================================
// SECTION E — WebSocket message protocol schemas
// =============================================================================
//
// Transport: native WebSocket (ws/wss).
// Framing:   JSON text frames for all messages EXCEPT audio data.
// Audio:     Raw ArrayBuffer binary frames — no JSON schema is defined here.
//
// All messages follow a discriminated-union pattern on the `type` field.
// Validate inbound frames with ServerWsMessageSchema.safeParse(JSON.parse(raw)).

// ─── E.1  Client → Server ─────────────────────────────────────────────────────

/**
 * Client sends this to begin a new AI mock-interview session.
 *
 * `job_id` is optional — omit when the session is not targeted at a
 * specific posting.
 */
export const WsStartInterviewSchema = z.object({
  type: z.literal('START_INTERVIEW'),
  payload: z.object({
    /** The resume to use as context for question generation */
    resume_id: z.string().uuid(),
    /** Optional job posting to anchor the interview questions */
    job_id: z.string().uuid().optional(),
    /** Pre-created session ID (client creates via REST before opening WS) */
    session_id: z.string().uuid(),
  }),
});
/** @see {@link WsStartInterviewSchema} */
export type WsStartInterview = z.infer<typeof WsStartInterviewSchema>;

/**
 * Client sends this to gracefully end the current interview session.
 * The server will flush the transcript and enqueue the AI report job.
 */
export const WsEndInterviewSchema = z.object({
  type: z.literal('END_INTERVIEW'),
  payload: z.object({
    session_id: z.string().uuid(),
  }),
});
/** @see {@link WsEndInterviewSchema} */
export type WsEndInterview = z.infer<typeof WsEndInterviewSchema>;

// NOTE: AUDIO_CHUNK is transmitted as a raw ArrayBuffer binary frame.
// The binary payload is: [4-byte session_id length][session_id UTF-8 bytes][PCM audio bytes]
// No JSON schema is defined — framing is handled at the transport layer.

// ─── E.2  Server → Client ─────────────────────────────────────────────────────

/**
 * Server sends this to deliver the next question the candidate should answer.
 */
export const WsQuestionSchema = z.object({
  type: z.literal('QUESTION'),
  payload: InterviewQuestionSchema,
});
/** @see {@link WsQuestionSchema} */
export type WsQuestion = z.infer<typeof WsQuestionSchema>;

/**
 * Server sends this while the STT engine is producing a streaming partial
 * transcript — i.e., the candidate is still speaking.
 *
 * `is_final: false` is a literal discriminator; pair with
 * {@link WsTranscriptFinalSchema} (`is_final: true`) in the discriminated union.
 */
export const WsTranscriptPartialSchema = z.object({
  type: z.literal('TRANSCRIPT_PARTIAL'),
  payload: z.object({
    /** Partial transcript text so far */
    text: z.string(),
    /** Index of the question currently being answered */
    question_index: z.number().int(),
    /** Discriminator — always false for partial transcripts */
    is_final: z.literal(false),
  }),
});
/** @see {@link WsTranscriptPartialSchema} */
export type WsTranscriptPartial = z.infer<typeof WsTranscriptPartialSchema>;

/**
 * Server sends this once the STT engine finalises a transcript segment.
 * The `confidence_score` from the provider is attached when available.
 */
export const WsTranscriptFinalSchema = z.object({
  type: z.literal('TRANSCRIPT_FINAL'),
  payload: z.object({
    /** Final, committed transcript text */
    text: z.string(),
    /** Index of the question that was just answered */
    question_index: z.number().int(),
    /** Discriminator — always true for final transcripts */
    is_final: z.literal(true),
    /** Provider STT confidence ∈ [0, 1]; null when unavailable */
    confidence_score: z.number().min(0).max(1).nullable(),
  }),
});
/** @see {@link WsTranscriptFinalSchema} */
export type WsTranscriptFinal = z.infer<typeof WsTranscriptFinalSchema>;

/**
 * Server sends this once the AI report has been generated and (optionally)
 * the PDF stored in Supabase Storage.
 *
 * The client should navigate the user to the report page on receipt.
 */
export const WsReportReadySchema = z.object({
  type: z.literal('REPORT_READY'),
  payload: z.object({
    session_id: z.string().uuid(),
    /** Signed Supabase Storage URL for the PDF; absent when PDF generation failed */
    report_url: z.string().url().optional(),
  }),
});
/** @see {@link WsReportReadySchema} */
export type WsReportReady = z.infer<typeof WsReportReadySchema>;

/**
 * Server sends this for any error that occurs during the session.
 * The client should surface `message` to the user and handle `code`
 * programmatically (e.g. to decide whether to allow a retry).
 */
export const WsErrorSchema = z.object({
  type: z.literal('ERROR'),
  payload: z.object({
    /** Machine-readable error code, e.g. `"STT_UNAVAILABLE"` */
    code: z.string(),
    /** Human-readable description for logging / display */
    message: z.string(),
  }),
});
/** @see {@link WsErrorSchema} */
export type WsError = z.infer<typeof WsErrorSchema>;

/**
 * Discriminated union of every message the server can send to the client.
 *
 * Usage at the WS `message` handler:
 * ```typescript
 * const result = ServerWsMessageSchema.safeParse(JSON.parse(event.data));
 * if (!result.success) { /* handle parse error *\/ }
 * const msg = result.data;
 * switch (msg.type) {
 *   case 'QUESTION': /* msg.payload is InterviewQuestion *\/ break;
 *   case 'TRANSCRIPT_PARTIAL': break;
 *   case 'TRANSCRIPT_FINAL': break;
 *   case 'REPORT_READY': break;
 *   case 'ERROR': break;
 * }
 * ```
 */
export const ServerWsMessageSchema = z.discriminatedUnion('type', [
  WsQuestionSchema,
  WsTranscriptPartialSchema,
  WsTranscriptFinalSchema,
  WsReportReadySchema,
  WsErrorSchema,
]);
/** @see {@link ServerWsMessageSchema} */
export type ServerWsMessage = z.infer<typeof ServerWsMessageSchema>;

/**
 * Discriminated union of every JSON message the client can send to the server.
 *
 * (Audio data is sent as binary frames — not covered by this union.)
 */
export const ClientWsMessageSchema = z.discriminatedUnion('type', [
  WsStartInterviewSchema,
  WsEndInterviewSchema,
]);
/** @see {@link ClientWsMessageSchema} */
export type ClientWsMessage = z.infer<typeof ClientWsMessageSchema>;

// =============================================================================
// SECTION F — Parser service internal contract
// =============================================================================
//
// These schemas define the RPC boundary between the Node.js API gateway and
// the Python FastAPI parsing microservice (called over HTTP, not a public API).

/**
 * Payload the Node.js API sends to the Python parser service.
 *
 * The Python service uses `storage_path` to download the file from Supabase
 * Storage (via a service-role signed URL), then emits
 * {@link ParserServiceResponseSchema} back.
 */
export const ParserServiceRequestSchema = z.object({
  /** Supabase Storage object key for the uploaded resume file */
  storage_path: z.string().min(1),
  /** UUID of the user who owns this resume */
  user_id: z.string().uuid(),
  /** UUID of the resume row to update on completion */
  resume_id: z.string().uuid(),
});
/** @see {@link ParserServiceRequestSchema} */
export type ParserServiceRequest = z.infer<typeof ParserServiceRequestSchema>;

/**
 * Response the Python parser service sends back to Node.js.
 *
 * This is structurally identical to {@link ParsedResumeJsonSchema} — the
 * parser's output is the canonical parsed shape.  The alias makes the
 * internal RPC contract explicit and decoupled from the DB-storage type.
 */
export const ParserServiceResponseSchema = ParsedResumeJsonSchema;
/** @see {@link ParserServiceResponseSchema} */
export type ParserServiceResponse = z.infer<typeof ParserServiceResponseSchema>;

// =============================================================================
// SECTION G — Job ingestion schema
// =============================================================================
//
// The Node.js cron job fetches postings from JSearch and Adzuna, normalises
// them into this shape, and upserts into the `public.jobs` table.

/**
 * Normalised job posting shape produced after transforming a raw JSearch or
 * Adzuna API response.
 *
 * All provider-specific fields are mapped here before the DB upsert, so the
 * rest of the application never needs to know which API sourced the data.
 *
 * Notes:
 * - `salary_currency` is validated to exactly 3 chars (ISO 4217 code).
 * - `expires_at` is nullable — not all providers expose an expiry date.
 */
export const NormalizedJobSchema = z.object({
  /** Provider's own unique identifier for the job posting */
  external_id: z.string().min(1),
  source: JobSourceSchema,
  title: z.string().min(1),
  company: z.string().min(1),
  /** Full job description text */
  description: z.string().min(1),
  /** Human-readable location string, e.g. `"San Francisco, CA"` */
  location: z.string().min(1),
  location_type: LocationTypeSchema,
  /** Minimum salary in the listing's currency; null when not disclosed */
  salary_min: z.number().int().nullable(),
  /** Maximum salary in the listing's currency; null when not disclosed */
  salary_max: z.number().int().nullable(),
  /** ISO 4217 currency code (exactly 3 chars); null when salary not disclosed */
  salary_currency: z.string().length(3).nullable(),
  /** Direct application URL; null when only a scrape-URL is available */
  apply_url: z.string().url().nullable(),
  /** ISO 8601 datetime after which the listing should be considered stale */
  expires_at: z.string().datetime().nullable(),
});
/** @see {@link NormalizedJobSchema} */
export type NormalizedJob = z.infer<typeof NormalizedJobSchema>;
