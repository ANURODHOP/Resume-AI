import { GoogleGenerativeAI, SchemaType, TaskType } from '@google/generative-ai';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { z } from 'zod';

let _genAI: GoogleGenerativeAI | null = null;
function getGenAI(): GoogleGenerativeAI {
  if (!config.geminiApiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Optional text-generation features (bullet rewrite / mock interview) require GEMINI_API_KEY; ML resume scoring works without Gemini.',
    );
  }
  if (!_genAI) {
    _genAI = new GoogleGenerativeAI(config.geminiApiKey);
  }
  return _genAI;
}

// ─── Retry utility ─────────────────────────────────────────────────────────────

// Parse the suggested retry delay from Gemini 429 error messages.
// The error body contains either "Please retry in Xs" or a retryDelay JSON field.
function parseRetryAfterMs(errMessage: string): number {
  // "Please retry in 24.27s" / "retry in 24s"
  const match = /retry in ([\d.]+)s/i.exec(errMessage);
  if (match?.[1]) return Math.ceil(parseFloat(match[1]) * 1000) + 500; // add 500ms buffer
  return 30_000; // sensible fallback if not found
}

// If the error is a per-day quota exhaustion there is no point retrying.
function isDailyQuotaExhausted(errMessage: string): boolean {
  return errMessage.includes('PerDay') || errMessage.includes('per_day');
}

async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts: number = 3,
): Promise<T> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      const msg = err instanceof Error ? (err.message ?? '') : '';
      const is429 = msg.includes('429');
      const is503 = msg.includes('503');

      if (!is429 && !is503) throw err;          // not retryable
      if (attempt === maxAttempts) throw err;   // out of attempts

      // Daily limit — no point retrying, surface a clear message
      if (is429 && isDailyQuotaExhausted(msg)) {
        throw new Error(
          'Gemini free-tier daily quota exhausted. Please wait until midnight Pacific time or upgrade your Google AI plan at https://ai.google.dev/gemini-api/docs/rate-limits',
        );
      }

      const delay = is429 ? parseRetryAfterMs(msg) : 2000 * attempt;
      logger.warn({ attempt, delayMs: delay }, 'Gemini rate limited — waiting before retry');
      await new Promise<void>(resolve => setTimeout(resolve, delay));
    }
  }
  throw new Error('Retry exhausted');
}

// ─── 1. Bullet Point Rewriter ──────────────────────────────────────────────────
const BulletRewriteOutputSchema = z.object({
  rewrites: z
    .array(
      z.object({
        original: z.string(),
        rewritten: z.string(),
        xyz_score: z.number().min(0).max(10),
        feedback: z.string(),
        action_verb: z.string(),
        keywords_used: z.array(z.string()),
      }),
    )
    .min(1),
});

export type BulletRewriteOutput = z.infer<typeof BulletRewriteOutputSchema>;

export type RewriteOptions = {
  jobDescription?: string | undefined;
  notes?: string | undefined;
};

export async function rewriteBullets(
  bullets: string[],
  options: RewriteOptions = {},
): Promise<BulletRewriteOutput> {
  const model = getGenAI().getGenerativeModel({
    model: 'gemini-3.1-flash-lite',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          rewrites: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                original:      { type: SchemaType.STRING },
                rewritten:     { type: SchemaType.STRING },
                xyz_score:     { type: SchemaType.NUMBER },
                feedback:      { type: SchemaType.STRING },
                action_verb:   { type: SchemaType.STRING },
                keywords_used: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
              },
              required: ['original', 'rewritten', 'xyz_score', 'feedback', 'action_verb', 'keywords_used'],
            },
          },
        },
        required: ['rewrites'],
      },
    },
    systemInstruction: `You are an elite executive recruiter and technical resume expert. Rewrite resume bullet points using the XYZ formula: "Accomplished [X] as measured by [Y], by doing [Z]."

RULES:
1. XYZ Formula: Start with "Accomplished [X]", quantify with "as measured by [Y]", explain method "by doing [Z]."
2. Action Verb: Begin every bullet with a strong past-tense verb (Architected, Spearheaded, Optimized, Engineered, Orchestrated, Delivered, etc.).
3. Metric Placeholders: NEVER invent fake numbers. If the original lacks metrics, insert placeholders like [Metric, e.g., 20%], [Timeframe, e.g., 2 months], [Count, e.g., 5 services]. Use square brackets exactly as shown.
4. Keyword Alignment: Seamlessly integrate relevant keywords from the Context Document (if provided) without keyword stuffing.
5. Tone: Professional, confident, highly technical. Under 25 words per bullet.
6. action_verb: the single opening verb used (e.g., "Architected").
7. keywords_used: list of keywords from the context document embedded in the rewrite (empty array if no document provided).
8. xyz_score 0–10: 10 = perfect formula with strong real metric, 8 = good with placeholder, 5 = partial XYZ, 0 = no formula.
9. feedback: one sentence — what was improved and what the user should fill in.

USER INTENT RULE: When the user provides notes or instructions, do NOT treat them as literal text to copy. Instead, deeply interpret the underlying career goal, target persona, or emphasis they want, then apply that understanding throughout every rewrite. Examples: "I want senior roles" → use authoritative language, emphasize scope and ownership; "highlight ML" → weave in ML/AI terminology; "career change to PM" → emphasize product thinking, stakeholder work, and business impact.`,
  });

  const contextSection = options.jobDescription
    ? `\nCONTEXT DOCUMENT (may be a job description, company notes, or reference material):\n${options.jobDescription.slice(0, 3000)}\n`
    : '';
  const intentSection = options.notes
    ? `\nUSER INTENT (interpret this as a career goal or emphasis instruction — do not copy literally):\n"${options.notes.slice(0, 500)}"\n`
    : '';

  const prompt = `${contextSection}${intentSection}
Rewrite each resume bullet below using the XYZ formula. Return a JSON object with a "rewrites" array (one element per bullet, in order).

BULLETS:
${bullets.map((b, i) => `${i + 1}. ${b}`).join('\n')}`;

  const result = await withRetry(() => model.generateContent(prompt));
  const raw = result.response.text();

  const parsed = BulletRewriteOutputSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    logger.error({ raw, error: parsed.error }, 'Gemini bullet rewrite schema mismatch');
    throw new Error('Gemini returned an unexpected schema for bullet rewrites');
  }

  return parsed.data;
}

// ─── 2. Full Resume Analyzer ───────────────────────────────────────────────────
const ResumeChangeSchema = z.object({
  priority:   z.enum(['critical', 'recommended', 'optional']),
  location:   z.string(),
  issue:      z.string(),
  suggestion: z.string(),
});

const ResumeSectionSchema = z.object({
  name:    z.string(),
  score:   z.number().min(0).max(10),
  changes: z.array(ResumeChangeSchema),
});

const ResumeAnalysisSchema = z.object({
  overall_score: z.number().min(0).max(10),
  summary:       z.string(),
  sections:      z.array(ResumeSectionSchema),
});

export type ResumeChange   = z.infer<typeof ResumeChangeSchema>;
export type ResumeSection  = z.infer<typeof ResumeSectionSchema>;
export type ResumeAnalysis = z.infer<typeof ResumeAnalysisSchema>;

export async function analyzeResumeForChanges(
  resumeText: string,
  options: RewriteOptions = {},
): Promise<ResumeAnalysis> {
  const model = getGenAI().getGenerativeModel({
    model: 'gemini-3.1-flash-lite',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          overall_score: { type: SchemaType.NUMBER },
          summary:       { type: SchemaType.STRING },
          sections: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                name:  { type: SchemaType.STRING },
                score: { type: SchemaType.NUMBER },
                changes: {
                  type: SchemaType.ARRAY,
                  items: {
                    type: SchemaType.OBJECT,
                    properties: {
                      priority:   { type: SchemaType.STRING },
                      location:   { type: SchemaType.STRING },
                      issue:      { type: SchemaType.STRING },
                      suggestion: { type: SchemaType.STRING },
                    },
                    required: ['priority', 'location', 'issue', 'suggestion'],
                  },
                },
              },
              required: ['name', 'score', 'changes'],
            },
          },
        },
        required: ['overall_score', 'summary', 'sections'],
      },
    },
    systemInstruction: `You are an elite executive recruiter reviewing resumes for senior technical roles. Provide a detailed, actionable analysis of the resume.

For each section (Summary, Experience, Education, Skills, Projects — only include sections present):
- Give a score 0-10
- List specific changes with priority: "critical" (will cost the candidate the job), "recommended" (strong improvement), "optional" (minor polish)
- location: pinpoint exactly where the change is needed (e.g., "Software Engineer at XYZ Corp — bullet 2")
- issue: what's wrong or weak
- suggestion: the exact improved text or a concrete directive

overall_score 0-10: holistic ATS + recruiter quality rating.
summary: 2-sentence executive assessment of the resume's current strength and biggest gap.

USER INTENT RULE: If the user provides notes or intent instructions, interpret them as a career goal or strategic direction — not literal text. Infer what role, seniority level, or skill emphasis they're targeting and shape your analysis and suggestions accordingly. Examples: "applying to FAANG" → focus on algorithmic thinking and scale; "pivot to ML engineering" → flag skill gaps, suggest ML-relevant rewording of existing bullets.`,
  });

  const contextSection = options.jobDescription
    ? `CONTEXT DOCUMENT (job description, company info, or reference material):\n${options.jobDescription.slice(0, 3000)}\n\n`
    : '';
  const intentSection = options.notes
    ? `USER INTENT (interpret as career goal / strategic direction, not literal instruction):\n"${options.notes.slice(0, 500)}"\n\n`
    : '';

  const prompt = `${contextSection}${intentSection}Analyze this resume and return a detailed JSON change report:\n\n${resumeText.slice(0, 12000)}`;

  const result = await withRetry(() => model.generateContent(prompt));
  const raw = result.response.text();

  const parsed = ResumeAnalysisSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    logger.error({ raw, error: parsed.error }, 'Gemini resume analysis schema mismatch');
    throw new Error('Gemini returned an unexpected schema for resume analysis');
  }

  return parsed.data;
}

// ─── 2. Text Embedding ────────────────────────────────────────────────────────

// Mathematical utility to mimic server-side dimensionality reduction.
// Re-normalizes the sliced vector so its magnitude (length) equals 1.0.
function normalizeVector(vector: number[]): number[] {
  const magnitude = Math.sqrt(vector.reduce((sum, val) => sum + val * val, 0));
  if (magnitude === 0) return vector; // Prevent division by zero
  return vector.map(val => val / magnitude);
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const model = getGenAI().getGenerativeModel({ model: 'gemini-embedding-001' });

  // Truncate text to stay within safe token limits
  const truncated = text.slice(0, 8000);

  const result = await withRetry(() =>
    model.embedContent({
      content: { role: 'user', parts: [{ text: truncated }] },
      taskType: TaskType.RETRIEVAL_DOCUMENT,
    })
  );

  // Get the full vector, slice it to 768 dims, and normalize it mathematically
  const slicedVector = result.embedding.values.slice(0, 768);
  return normalizeVector(slicedVector);
}

// ─── 4. Resume Auto-Fixer ───────────────────────────────────────────────────────────────

// User-provided facts that eliminate placeholder generation
export type ResumeContext = {
  yearsOfExperience?: string | undefined;
  currentJobTitle?:   string | undefined;
  companies?:         string | undefined;
  metrics?:           string | undefined;
  skills?:            string | undefined;
  education?:         string | undefined;
  targetRole?:        string | undefined;
  careerGapReason?:   string | undefined;
};

function buildContextBlock(context?: ResumeContext): string {
  if (!context) return '';
  const lines: string[] = [];
  if (context.yearsOfExperience) lines.push(`- Total years of experience: ${context.yearsOfExperience}`);
  if (context.currentJobTitle)   lines.push(`- Current/most recent job title: ${context.currentJobTitle}`);
  if (context.companies)         lines.push(`- Companies worked at: ${context.companies}`);
  if (context.metrics)           lines.push(`- Real metrics/achievements: ${context.metrics}`);
  if (context.skills)            lines.push(`- Skills/tools: ${context.skills}`);
  if (context.education)         lines.push(`- Education: ${context.education}`);
  if (context.targetRole)        lines.push(`- Target job title: ${context.targetRole}`);
  if (context.careerGapReason)   lines.push(`- Career gap explanation: ${context.careerGapReason}`);
  if (lines.length === 0) return '';
  return `\nUSER-PROVIDED FACTS (use these verbatim — NEVER insert placeholder tokens like [Metric] or [Count]):\n${lines.join('\n')}\n`;
}

const ResumeFixSchema = z.object({
  fixes: z.array(
    z.object({
      section:       z.string(),
      location:      z.string(),
      issue:         z.string(),
      original_text: z.string(),
      fixed_text:    z.string(),
      priority:      z.enum(['critical', 'recommended', 'optional']),
    }),
  ),
  fixed_summary: z.string(),
});

export type ResumeFix       = z.infer<typeof ResumeFixSchema>['fixes'][0];
export type ResumeFixResult = z.infer<typeof ResumeFixSchema>;

export async function generateResumeFixes(
  resumeText: string,
  analysis:   ResumeAnalysis,
  context?:   ResumeContext,
): Promise<ResumeFixResult> {
  const model = getGenAI().getGenerativeModel({
    model: 'gemini-3.1-flash-lite',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          fixes: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                section:       { type: SchemaType.STRING },
                location:      { type: SchemaType.STRING },
                issue:         { type: SchemaType.STRING },
                original_text: { type: SchemaType.STRING },
                fixed_text:    { type: SchemaType.STRING },
                priority:      { type: SchemaType.STRING },
              },
              required: ['section', 'location', 'issue', 'original_text', 'fixed_text', 'priority'],
            },
          },
          fixed_summary: { type: SchemaType.STRING },
        },
        required: ['fixes', 'fixed_summary'],
      },
    },
    systemInstruction: `You are an expert senior resume editor. You receive:
1. A full resume
2. A list of identified issues with locations and suggestions
3. (Optional) USER-PROVIDED FACTS — real numbers, titles, companies the user confirmed

Your task: for each issue, find the EXACT original text from the resume and write a professionally improved version.

RULES:
- original_text: CRITICAL! Quote the EXACT VERBATIM text (sentence, bullet, or phrase) directly copied character-for-character from the resume that needs fixing. Never paraphrase or alter a single character of the original text, as this is used for programmatic pattern matching and replacement.
- fixed_text: rewrite using the XYZ formula: strong past-tense action verb + quantified achievement + method. Under 30 words for bullets.
- If USER-PROVIDED FACTS are included: use them verbatim for all numbers, titles, and company names. NEVER use placeholder tokens like [Metric], [Count], or [Timeframe].
- If no USER-PROVIDED FACTS are provided: write qualitative, specific improvements without any placeholder tokens. Use relative terms ("significantly", "measurably") instead of made-up numbers.
- Only include critical and recommended issues. Skip optional.
- fixed_summary: 1-2 sentences summarizing what was most improved.
- Return fixes in order of priority (critical first).`,
  });

  // Build the issues list from the analysis (critical + recommended only)
  const issuesToFix = analysis.sections.flatMap(section =>
    section.changes
      .filter(c => c.priority !== 'optional')
      .map(change =>
        `Section: ${section.name}\nLocation: ${change.location}\nPriority: ${change.priority}\nIssue: ${change.issue}\nSuggestion: ${change.suggestion}`,
      ),
  ).join('\n\n---\n\n');

  const contextBlock = buildContextBlock(context);
  const prompt = `RESUME TEXT:\n${resumeText.slice(0, 9000)}${contextBlock}\n\n${'='.repeat(60)}\n\nISSUES TO FIX:\n${issuesToFix}`;

  const result = await withRetry(() => model.generateContent(prompt));
  const raw = result.response.text();

  const parsed = ResumeFixSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    logger.error({ raw, error: parsed.error }, 'Gemini resume fix schema mismatch');
    throw new Error('Gemini returned an unexpected schema for resume fixes');
  }

  return parsed.data;
}

// ─── 5. User-Guided Fix Generator ────────────────────────────────────────────

export type GuidedInput = {
  issue:      string;
  suggestion: string;
  location:   string;
  section:    string;
  user_input: string;   // raw content the user typed for this issue
};

const GuidedFixSchema = z.object({
  fixes: z.array(
    z.object({
      section:       z.string(),
      location:      z.string(),
      issue:         z.string(),
      original_text: z.string(),
      fixed_text:    z.string(),
      priority:      z.enum(['critical', 'recommended', 'optional']),
    }),
  ),
  fixed_summary: z.string(),
});

export type GuidedFixResult = z.infer<typeof GuidedFixSchema>;

export async function generateUserGuidedFixes(
  resumeText:   string,
  guidedInputs: GuidedInput[],
  context?:     ResumeContext,
): Promise<GuidedFixResult> {
  const model = getGenAI().getGenerativeModel({
    model: 'gemini-3.1-flash-lite',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          fixes: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                section:       { type: SchemaType.STRING },
                location:      { type: SchemaType.STRING },
                issue:         { type: SchemaType.STRING },
                original_text: { type: SchemaType.STRING },
                fixed_text:    { type: SchemaType.STRING },
                priority:      { type: SchemaType.STRING },
              },
              required: ['section', 'location', 'issue', 'original_text', 'fixed_text', 'priority'],
            },
          },
          fixed_summary: { type: SchemaType.STRING },
        },
        required: ['fixes', 'fixed_summary'],
      },
    },
    systemInstruction: `You are an expert resume editor working collaboratively with the user.
For each issue you receive:
- The ISSUE and AI SUGGESTION describe what needs improving
- The USER INPUT is raw context the user personally provided — treat it as the source of truth for content
- (Optional) USER-PROVIDED FACTS contain confirmed real data: use them verbatim

YOUR RULES:
1. Use user_input and USER-PROVIDED FACTS as the primary content source. Extract facts, roles, dates, achievements from them.
2. Apply the XYZ formula where possible: "Accomplished [X] as measured by [Y], by doing [Z]." Use strong past-tense verbs.
3. NEVER invent or fabricate any information not present in the user_input, USER-PROVIDED FACTS, or the original resume.
4. NEVER use generic metric placeholders like [Metric, e.g., 20%] or [Count] or [Timeframe]. If real metrics aren't available, write qualitatively and specifically.
5. EDGE CASE — "No Experience": If the user says they have NO work experience, DO NOT add fake jobs. Instead reframe existing content (projects, coursework, volunteer work, freelance, self-study).
6. EDGE CASE — Vague Input: If user_input is unclear or unrelated, produce the best fix from the original resume text and USER-PROVIDED FACTS.
7. original_text: CRITICAL! Quote the EXACT VERBATIM text from the resume being replaced directly copied character-for-character without paraphrasing or altering any characters. If nothing exists, use empty string.
8. fixed_text: the final polished text, under 30 words for bullets.
9. fixed_summary: 1–2 sentences summarizing what was improved using the user's real input.`,
  });

  const issueBlocks = guidedInputs
    .map((g, i) =>
      `--- Issue ${i + 1} ---
Section: ${g.section}
Location: ${g.location}
Issue: ${g.issue}
AI Suggestion: ${g.suggestion}
User Input: ${g.user_input || '(user skipped — use original resume content and USER-PROVIDED FACTS to make the best fix possible)'}`,
    )
    .join('\n\n');

  const contextBlock = buildContextBlock(context);
  const prompt = `RESUME TEXT:\n${resumeText.slice(0, 9000)}${contextBlock}\n\n${'='.repeat(60)}\n\nISSUES WITH USER INPUT:\n${issueBlocks}`;

  const result = await withRetry(() => model.generateContent(prompt));
  const raw = result.response.text();

  const parsed = GuidedFixSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    logger.error({ raw, error: parsed.error }, 'Gemini guided fix schema mismatch');
    throw new Error('Gemini returned an unexpected schema for guided fixes');
  }

  return parsed.data;
}

// ─── 3. Interview AI Services ─────────────────────────────────────────────────

// ─── Normalization Helpers ────────────────────────────────────────────────────
// These run BEFORE Zod validation and are the key resilience layer.
// Gemini with structured output still occasionally varies casing, spacing, or
// uses synonyms for enum values. We normalize here rather than weakening the
// Zod schema or relying solely on prompt compliance.

type QuestionType = 'behavioral' | 'technical' | 'coding' | 'system_design' | 'mixed';

/**
 * Maps any reasonable Gemini variant of a question type to the canonical enum value.
 * Returns the original value if no synonym matches — Zod will reject it with a clear error.
 */
function normalizeQuestionType(raw: string): QuestionType | string {
  const t = raw.toLowerCase().trim().replace(/[-\s]+/g, '_');

  // Behavioral variants
  if (['behavioral', 'behaviour', 'behavior', 'behavioral_interview', 'soft_skills', 'situational'].includes(t)) {
    return 'behavioral';
  }

  // Technical variants
  if (['technical', 'tech', 'technical_knowledge', 'technical_skills', 'technology'].includes(t)) {
    return 'technical';
  }

  // Coding variants
  if (['coding', 'coding_challenge', 'code', 'programming', 'algorithm', 'algorithmic', 'data_structures'].includes(t)) {
    return 'coding';
  }

  // System design variants
  if ([
    'system_design', 'system', 'design', 'systems_design',
    'architecture', 'system_architecture', 'distributed_systems',
    'infrastructure', 'scalability',
  ].includes(t)) {
    return 'system_design';
  }

  // Mixed variants
  if (['mixed', 'mix', 'general', 'all', 'comprehensive', 'various', 'combination'].includes(t)) {
    return 'mixed';
  }

  // Return unchanged — let Zod surface the error with full details
  return raw;
}

type Recommendation = 'Hire' | 'Borderline' | 'No Hire';

/**
 * Maps any reasonable Gemini recommendation string to the canonical enum value.
 * Uses explicit pattern matching rather than substring includes() to avoid false positives.
 */
function normalizeRecommendation(raw: string): Recommendation | string {
  const r = raw.toLowerCase().trim().replace(/[-_]+/g, ' ');

  // No Hire variants — check before 'Hire' to avoid substring traps
  const noHirePatterns = ['no hire', 'no', 'not hire', 'do not hire', 'reject', 'decline', 'pass', 'fail', 'not recommended'];
  if (noHirePatterns.some(p => r === p || r.startsWith('no hire') || r.startsWith('do not hire'))) {
    return 'No Hire';
  }

  // Borderline variants
  const borderlinePatterns = ['borderline', 'maybe', 'possibly', 'consider', 'on the fence', 'marginal', 'leaning hire', 'borderline hire', 'weak hire'];
  if (borderlinePatterns.some(p => r === p || r.includes('borderline') || r.includes('marginal'))) {
    return 'Borderline';
  }

  // Hire variants
  const hirePatterns = ['hire', 'yes', 'recommend', 'strong hire', 'strong yes', 'absolutely', 'definitely hire'];
  if (hirePatterns.some(p => r === p || r.includes('hire'))) {
    // Final guard: ensure 'no hire' doesn't slip through here
    if (r.includes('no ') || r.startsWith('no')) return 'No Hire';
    return 'Hire';
  }

  // Return unchanged — let Zod surface the error
  return raw;
}



export type InterviewQuestion = {
  id: string;
  title: string;
  question: string;
  category: string;
  difficulty: string;
  type: 'behavioral' | 'technical' | 'coding' | 'system_design' | 'mixed';
  expectedDuration: number;
  maxWords: number;
  evaluationRubric: string;
  tags: string[];
};

const GenerateQuestionsOutputSchema = z.object({
  questions: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      question: z.string(),
      category: z.string(),
      difficulty: z.string(),
      type: z.enum(['behavioral', 'technical', 'coding', 'system_design', 'mixed']),
      expectedDuration: z.number(),
      maxWords: z.number(),
      evaluationRubric: z.string(),
      tags: z.array(z.string()),
    })
  ).min(1),
});

export type GenerateQuestionsOutput = z.infer<typeof GenerateQuestionsOutputSchema>;

export async function generateInterviewQuestions(
  parsedJson: Record<string, unknown>,
  options: { difficulty?: string; type?: string; count?: number; jobDescription?: string } = {}
): Promise<GenerateQuestionsOutput> {
  const model = getGenAI().getGenerativeModel({
    model: 'gemini-2.0-flash',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          questions: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                id: { type: SchemaType.STRING },
                title: { type: SchemaType.STRING },
                question: { type: SchemaType.STRING },
                category: { type: SchemaType.STRING },
                difficulty: { type: SchemaType.STRING },
                type: { type: SchemaType.STRING },
                expectedDuration: { type: SchemaType.NUMBER },
                maxWords: { type: SchemaType.NUMBER },
                evaluationRubric: { type: SchemaType.STRING },
                tags: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
              },
              required: ['id', 'title', 'question', 'category', 'difficulty', 'type', 'expectedDuration', 'maxWords', 'evaluationRubric', 'tags'],
            },
          },
        },
        required: ['questions'],
      },
    },
    systemInstruction: `You are an elite technical interviewer designing a customized mock interview.
Based on the candidate's parsed resume and the requested interview type/difficulty, generate a list of highly personalized questions.

RULES:
1. NEVER generate generic questions like "What is your biggest weakness?".
2. Ground questions in the candidate's actual resume (e.g., "I see you used React at Company X. How did you handle state management?").
3. Generate exactly the requested number of questions.
4. Provide a detailed evaluationRubric for the AI grader to use later.
5. Provide realistic expectedDuration (in seconds) and maxWords for the UI limits.
6. Return a structured JSON object matching the schema.
7. The \`type\` field for each question MUST be EXACTLY one of these lowercase strings with no spaces:
   - 'behavioral'
   - 'technical'
   - 'coding'
   - 'system_design'
   - 'mixed'
   Do NOT use 'Behavioral', 'Technical', 'System Design', or any other casing or spacing.`,
  });

  const count = options.count ?? 5;

  // Normalize the user-supplied type to a clean, context-informative string for the prompt
  const normalizedTypeHint = normalizeQuestionType(options.type ?? 'mixed') ?? 'mixed';

  const prompt = `RESUME:
${JSON.stringify(parsedJson, null, 2)}

OPTIONS:
Difficulty: ${options.difficulty ?? 'Medium'}
Type: ${normalizedTypeHint}
Count: ${count}
${options.jobDescription ? 'JOB DESCRIPTION:\n' + options.jobDescription : ''}

Generate EXACTLY ${count} questions. Failure to generate exactly ${count} questions is unacceptable.
REMINDER: The 'type' field in EVERY question object MUST be one of: 'behavioral', 'technical', 'coding', 'system_design', 'mixed' — lowercase, no spaces.`;

  let raw = '';
  try {
    const result = await withRetry(() => model.generateContent(prompt));
    raw = result.response.text();
  } catch (err: unknown) {
    logger.warn({ err }, 'Gemini API failed to generate questions, falling back to mock data for development.');
    
    // Fallback Mock Data
    const mockQuestions: InterviewQuestion[] = [];
    for (let i = 0; i < count; i++) {
      mockQuestions.push({
        id: `mock-q-${Date.now()}-${i}`,
        title: `Mock Question ${i + 1}`,
        question: `This is a mock generated question based on your resume since the Gemini API quota is exhausted. How would you handle scenario ${i + 1}?`,
        category: 'Experience',
        difficulty: options.difficulty ?? 'Medium',
        type: 'behavioral',
        expectedDuration: 120,
        maxWords: 200,
        evaluationRubric: 'Look for clear communication and STAR method.',
        tags: ['mock', 'fallback']
      });
    }
    return { questions: mockQuestions };
  }

  let parsedData: any;
  try {
    parsedData = JSON.parse(raw);
  } catch (err) {
    logger.error({ raw, err }, 'Failed to parse Gemini questions response as JSON');
    throw new Error('Gemini returned invalid JSON for question generation');
  }

  // ── Normalization Layer ──────────────────────────────────────────────────────
  // Applied BEFORE Zod validation. Handles any casing/synonym Gemini may return.
  // This is intentionally broad — the goal is to never fail on a formatting
  // difference that is obviously semantically correct.
  if (parsedData && Array.isArray(parsedData.questions)) {
    parsedData.questions = parsedData.questions.map((q: any) => {
      if (q && typeof q.type === 'string') {
        q.type = normalizeQuestionType(q.type);
      }
      // Ensure numeric fields are actually numbers (Gemini occasionally returns strings)
      if (q && typeof q.expectedDuration === 'string') {
        q.expectedDuration = parseInt(q.expectedDuration, 10) || 120;
      }
      if (q && typeof q.maxWords === 'string') {
        q.maxWords = parseInt(q.maxWords, 10) || 250;
      }
      // Ensure tags is always an array
      if (q && !Array.isArray(q.tags)) {
        q.tags = q.tags ? [String(q.tags)] : [];
      }
      return q;
    });
  }

  const parsed = GenerateQuestionsOutputSchema.safeParse(parsedData);
  if (!parsed.success) {
    logger.error(
      { raw, normalized: JSON.stringify(parsedData?.questions?.map((q: any) => q?.type)), error: parsed.error },
      'Gemini question generation schema mismatch after normalization',
    );
    throw new Error('Gemini returned an unexpected schema for question generation');
  }

  return parsed.data;
}

const InterviewReportSchema = z.object({
  overallScore: z.number().min(0).max(10),
  technicalAccuracy: z.number().min(0).max(10),
  problemSolving: z.number().min(0).max(10),
  communication: z.number().min(0).max(10),
  completeness: z.number().min(0).max(10),
  clarity: z.number().min(0).max(10),
  recommendation: z.enum(['Hire', 'Borderline', 'No Hire']),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  questionBreakdown: z.array(
    z.object({
      questionId: z.string(),
      question: z.string(),
      userAnswer: z.string(),
      aiScore: z.number().min(0).max(10),
      feedback: z.string(),
      idealAnswer: z.string(),
      suggestedImprovement: z.string(),
    })
  ),
});

export type InterviewReport = z.infer<typeof InterviewReportSchema>;

export type SessionPayload = {
  answers: Array<{ questionId: string; text: string }>;
  metrics: Record<string, unknown>;
  violations: Array<Record<string, unknown>>;
};

export async function evaluateInterviewAnswers(
  questions: InterviewQuestion[],
  payload: SessionPayload
): Promise<InterviewReport> {
  const model = getGenAI().getGenerativeModel({
    model: 'gemini-1.5-pro',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          overallScore: { type: SchemaType.NUMBER },
          technicalAccuracy: { type: SchemaType.NUMBER },
          problemSolving: { type: SchemaType.NUMBER },
          communication: { type: SchemaType.NUMBER },
          completeness: { type: SchemaType.NUMBER },
          clarity: { type: SchemaType.NUMBER },
          recommendation: { type: SchemaType.STRING },
          strengths: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
          weaknesses: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
          questionBreakdown: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                questionId: { type: SchemaType.STRING },
                question: { type: SchemaType.STRING },
                userAnswer: { type: SchemaType.STRING },
                aiScore: { type: SchemaType.NUMBER },
                feedback: { type: SchemaType.STRING },
                idealAnswer: { type: SchemaType.STRING },
                suggestedImprovement: { type: SchemaType.STRING },
              },
              required: ['questionId', 'question', 'userAnswer', 'aiScore', 'feedback', 'idealAnswer', 'suggestedImprovement'],
            },
          },
        },
        required: [
          'overallScore', 'technicalAccuracy', 'problemSolving', 
          'communication', 'completeness', 'clarity', 
          'recommendation', 'strengths', 'weaknesses', 'questionBreakdown'
        ],
      },
    },
    systemInstruction: `You are an elite engineering manager at a top-tier tech company evaluating a candidate's written interview responses.
You are provided with the questions, their evaluation rubrics, the user's typed answers, and any proctoring violations that occurred.

RULES:
1. Be rigorous. A score of 10 means a flawless, senior-level response.
2. Grade based on the provided evaluationRubric for each question.
3. If the user's answer is extremely short or off-topic, score it poorly.
4. Note any proctoring violations (e.g. TAB_SWITCH, COPY_ATTEMPT) in the overall weaknesses or feedback if they indicate cheating, but grade the technical merit of the answer as written.
5. Provide a clear, actionable idealAnswer for each question.
6. Output the exact structured JSON format requested.
7. The \`recommendation\` field MUST be exactly one of: 'Hire', 'Borderline', 'No Hire'.`,
  });

  const prompt = `QUESTIONS AND RUBRICS:
${JSON.stringify(questions, null, 2)}

CANDIDATE ANSWERS:
${JSON.stringify(payload.answers, null, 2)}

PROCTORING VIOLATIONS LOGGED DURING SESSION:
${JSON.stringify(payload.violations, null, 2)}

Evaluate the candidate and generate the report.`;

  let raw = '';
  try {
    const result = await withRetry(() => model.generateContent(prompt));
    raw = result.response.text();
  } catch (err: unknown) {
    logger.warn({ err }, 'Gemini API failed to evaluate answers, falling back to mock report for development.');
    
    // Fallback Mock Report
    const mockReport: InterviewReport = {
      overallScore: 7,
      technicalAccuracy: 7,
      problemSolving: 7,
      communication: 8,
      completeness: 6,
      clarity: 8,
      recommendation: 'Borderline',
      strengths: ['Clear communication', 'Good understanding of basic concepts'],
      weaknesses: ['Lack of depth in technical details', 'Could be more concise'],
      questionBreakdown: questions.map(q => {
        const answer = payload.answers.find(a => a.questionId === q.id)?.text || '';
        return {
          questionId: q.id,
          question: q.question,
          userAnswer: answer,
          aiScore: 7,
          feedback: 'This is a mock evaluation due to API quota limits. Good effort.',
          idealAnswer: 'The ideal answer would cover the STAR method in detail.',
          suggestedImprovement: 'Provide more concrete metrics and examples.'
        };
      })
    };
    return mockReport;
  }

  let parsedData: any;
  try {
    parsedData = JSON.parse(raw);
  } catch (err) {
    logger.error({ raw, err }, 'Failed to parse Gemini evaluation response as JSON');
    throw new Error('Gemini returned invalid JSON for evaluation');
  }

  // ── Normalization Layer ──────────────────────────────────────────────────────
  // Normalize the recommendation field before Zod validates it.
  // Gemini may return: 'Hire', 'hire', 'Strong Hire', 'No Hire', 'no_hire',
  // 'Do Not Hire', 'Borderline Hire', 'Maybe', etc.
  if (parsedData && typeof parsedData.recommendation === 'string') {
    parsedData.recommendation = normalizeRecommendation(parsedData.recommendation);
  }

  const parsed = InterviewReportSchema.safeParse(parsedData);
  if (!parsed.success) {
    logger.error({ raw, error: parsed.error }, 'Gemini evaluate answers schema mismatch');
    throw new Error('Gemini returned an unexpected schema for evaluation');
  }

  return parsed.data;
}
