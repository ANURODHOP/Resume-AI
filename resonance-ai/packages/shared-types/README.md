# `@resonance-ai/shared-types`

> **Single source of truth** for every TypeScript type and Zod runtime validation schema shared across the Resonance AI monorepo — Next.js frontend, Node.js API gateway, and any TypeScript clients.

---

## Overview

| Layer | What it provides |
|---|---|
| **Compile-time** | Strict TypeScript types inferred directly from Zod schemas via `z.infer<>` |
| **Runtime** | Zod `.parse()` / `.safeParse()` for validating data at trust boundaries (API responses, WS frames, parser output) |
| **Documentation** | JSDoc on every exported symbol; inline notes mapping each field to the Supabase column it models |

---

## Installation

This package is `"private": true` and consumed only within the monorepo workspace. Add it as a dependency in any internal package:

```jsonc
// apps/web/package.json  or  apps/api/package.json
{
  "dependencies": {
    "@resonance-ai/shared-types": "workspace:*"
  }
}
```

Then run:

```bash
pnpm install
```

---

## Importing

All exports live in the package root. Import exactly what you need:

```typescript
// Named imports — tree-shakeable
import {
  ResumeSchema,
  type Resume,
  ResumeStatusSchema,
  type ResumeStatus,
} from '@resonance-ai/shared-types';
```

---

## Runtime Validation with Zod

### Safe parse (recommended at API/WS boundaries)

```typescript
import { ResumeSchema, type Resume } from '@resonance-ai/shared-types';

async function fetchResume(id: string): Promise<Resume> {
  const raw: unknown = await fetch(`/api/v1/resumes/${id}`).then(r => r.json());

  const result = ResumeSchema.safeParse(raw);
  if (!result.success) {
    // result.error is a ZodError with full field-level messages
    console.error('Unexpected resume shape:', result.error.flatten());
    throw new Error('Invalid resume payload from server');
  }

  return result.data; // typed as Resume ✓
}
```

### Strict parse (for internal, pre-validated data)

```typescript
import { ParsedResumeJsonSchema } from '@resonance-ai/shared-types';

// Throws ZodError immediately if shape is wrong
const parsedResume = ParsedResumeJsonSchema.parse(parserOutput);
```

### Generic API response envelope

```typescript
import { ApiSuccessSchema, ResumeSchema } from '@resonance-ai/shared-types';
import { z } from 'zod';

const ResumeApiResponseSchema = ApiSuccessSchema(ResumeSchema);
type ResumeApiResponse = z.infer<typeof ResumeApiResponseSchema>;

const validated = ResumeApiResponseSchema.parse(rawApiJson);
console.log(validated.data.status); // typed as ResumeStatus ✓
```

---

## WebSocket Protocol

The WS message protocol is fully described by two discriminated unions:

| Union | Direction | Members |
|---|---|---|
| `ClientWsMessageSchema` | Client → Server | `WsStartInterviewSchema`, `WsEndInterviewSchema` |
| `ServerWsMessageSchema` | Server → Client | `WsQuestionSchema`, `WsTranscriptPartialSchema`, `WsTranscriptFinalSchema`, `WsReportReadySchema`, `WsErrorSchema` |

### Validating inbound server messages (frontend)

```typescript
import {
  ServerWsMessageSchema,
  type ServerWsMessage,
} from '@resonance-ai/shared-types';

socket.onmessage = (event: MessageEvent) => {
  // event.data is a JSON string for text frames; skip binary (audio) frames
  if (typeof event.data !== 'string') return;

  const result = ServerWsMessageSchema.safeParse(JSON.parse(event.data));
  if (!result.success) {
    console.error('Unknown WS message shape', result.error);
    return;
  }

  const msg: ServerWsMessage = result.data;

  switch (msg.type) {
    case 'QUESTION':
      // msg.payload is typed as InterviewQuestion
      renderQuestion(msg.payload);
      break;

    case 'TRANSCRIPT_PARTIAL':
      // msg.payload.is_final is literally false
      updateLiveCaption(msg.payload.text);
      break;

    case 'TRANSCRIPT_FINAL':
      // msg.payload.is_final is literally true
      commitTranscriptEntry(msg.payload);
      break;

    case 'REPORT_READY':
      navigateToReport(msg.payload.session_id, msg.payload.report_url);
      break;

    case 'ERROR':
      showErrorToast(msg.payload.message);
      break;
  }
};
```

> **Note**: Audio is sent as **raw `ArrayBuffer` binary frames** — not JSON. No schema is defined for audio chunks. Filter binary frames out before calling `JSON.parse`.

---

## UUID Branded Type

All entity IDs are typed as `UUID` (a branded `string`) rather than plain `string`. This prevents accidentally passing a raw string where a validated ID is expected.

```typescript
import { type UUID, toUUID } from '@resonance-ai/shared-types';

// Construct a UUID after runtime validation
const resumeId: UUID = toUUID(z.string().uuid().parse(rawIdFromRequest));

// Type error — raw string is not assignable to UUID
const bad: UUID = 'some-string'; // ✗ compile error
```

---

## Date / Timestamp Convention

All `TIMESTAMPTZ` columns from Supabase are modelled as **ISO 8601 strings** on the wire (validated with `z.string().datetime()`). Convert to `Date` objects at the application boundary if you need date arithmetic:

```typescript
const createdAt = new Date(resume.created_at); // Resume.created_at is string
```

This avoids serialisation ambiguity across JSON boundaries and keeps the schema portable to environments without a native `Date` type (e.g., edge runtimes).

---

## Package Scripts

| Command | Description |
|---|---|
| `pnpm build` | Compile to `dist/` (ESM + CJS + `.d.ts`) via `tsup` |
| `pnpm dev` | Watch mode — rebuilds on save |
| `pnpm type-check` | Run `tsc --noEmit` with full strict checks |
| `pnpm lint` | ESLint over `src/` |

---

## Exported Symbol Reference

### Section A — UUID branding
| Export | Kind |
|---|---|
| `UUID` | Type |
| `toUUID` | Function |

### Section B — Enums
| Schema | Type |
|---|---|
| `ResumeStatusSchema` | `ResumeStatus` |
| `JobSourceSchema` | `JobSource` |
| `LocationTypeSchema` | `LocationType` |
| `InterviewStatusSchema` | `InterviewStatus` |

### Section C — DB Entities
| Schema | Type |
|---|---|
| `ProfileSchema` | `Profile` |
| `ExperienceEntrySchema` | `ExperienceEntry` |
| `EducationEntrySchema` | `EducationEntry` |
| `ParsedResumeJsonSchema` | `ParsedResumeJson` |
| `ResumeSchema` | `Resume` |
| `JobSchema` | `Job` |
| `MatchSchema` | `Match` |
| `BulletRewriteSchema` | `BulletRewrite` |
| `InterviewQuestionSchema` | `InterviewQuestion` |
| `TranscriptEntrySchema` | `TranscriptEntry` |
| `BehavioralScoresSchema` | `BehavioralScores` |
| `AIReportSchema` | `AIReport` |
| `InterviewSessionSchema` | `InterviewSession` |

### Section D — API Contracts
| Schema | Type |
|---|---|
| `ProcessResumeRequestSchema` | `ProcessResumeRequest` |
| `RewriteRequestSchema` | `RewriteRequest` |
| `BulletRewriteResultSchema` | `BulletRewriteResult` |
| `RewriteResponseSchema` | `RewriteResponse` |
| `ApiSuccessSchema` | *(generic factory — use `z.infer<>` on the result)* |
| `ApiErrorSchema` | `ApiError` |

### Section E — WebSocket Protocol
| Schema | Type |
|---|---|
| `WsStartInterviewSchema` | `WsStartInterview` |
| `WsEndInterviewSchema` | `WsEndInterview` |
| `WsQuestionSchema` | `WsQuestion` |
| `WsTranscriptPartialSchema` | `WsTranscriptPartial` |
| `WsTranscriptFinalSchema` | `WsTranscriptFinal` |
| `WsReportReadySchema` | `WsReportReady` |
| `WsErrorSchema` | `WsError` |
| `ServerWsMessageSchema` | `ServerWsMessage` |
| `ClientWsMessageSchema` | `ClientWsMessage` |

### Section F — Parser Service Contract
| Schema | Type |
|---|---|
| `ParserServiceRequestSchema` | `ParserServiceRequest` |
| `ParserServiceResponseSchema` | `ParserServiceResponse` |

### Section G — Job Ingestion
| Schema | Type |
|---|---|
| `NormalizedJobSchema` | `NormalizedJob` |

---

## Design Decisions

### No `any` — ever
All schemas use `z.unknown()` where the shape is genuinely unknown (e.g. `ApiErrorSchema.error.details`). Consumers must narrow explicitly.

### `vector(768)` columns omitted
The pgvector embedding columns are never serialised into JSON API responses. They exist only inside PostgreSQL and are managed exclusively by the backend workers.

### `exactOptionalPropertyTypes: true`
Optional fields in Zod (`.optional()`) map to `T | undefined`, never `T | undefined | null`. Use `.nullable()` for DB nullable columns, `.optional()` only for fields genuinely absent from some payloads.

### Discriminated unions for WS messages
Using `z.discriminatedUnion('type', [...])` (rather than `z.union`) gives Zod a fast path for parsing — it reads the `type` field first and only validates the matching branch. This matters at real-time audio frame rates.

### `ApiSuccessSchema` as a factory function
The success envelope is generic so callers get a typed `data` field without casting. The factory pattern keeps the implementation in one place and is compatible with `z.infer<>` on the returned schema.
