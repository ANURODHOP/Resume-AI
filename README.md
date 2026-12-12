# ResonanceAI — ML-Powered Resume Analysis & Job Matching Platform

ResonanceAI is a full-stack career-intelligence platform that evaluates resumes against job descriptions using a **trained supervised machine learning pipeline**, **spaCy NLP skill extraction**, **Sentence Transformer semantic embeddings**, and an **independent ATS compatibility engine**—paired with live job discovery and a clean, modern SaaS interface.

---

## Architecture Overview

```text
resonance-ai/
├── apps/
│   ├── web/                  # Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS
│   └── api/                  # Node.js Express API gateway & orchestrator (Supabase + local dev mode)
├── ml-service/               # Python FastAPI ML & Document Intelligence Service
│   ├── resume_parser/        # PyMuPDF, pdfplumber, python-docx, Tesseract OCR fallback
│   ├── skill_extraction/     # spaCy PhraseMatcher + 150+ skill taxonomy & JD parser
│   ├── embeddings/           # Sentence Transformers (all-MiniLM-L6-v2)
│   ├── feature_engineering/  # 12 leak-free semantic, skill, experience, project & lexical features
│   ├── ats_checker/          # Independent 7-dimension ATS parsing & keyword audit
│   ├── datasets/             # Hugging Face dataset preparation & group-split leakage prevention
│   ├── training/             # Cross-validated comparison (LogReg, RandomForest, XGBoost, LightGBM)
│   ├── evaluation/           # Metrics, confusion matrices, ROC, calibration & feature plots
│   ├── inference/            # Saved model loader & explainable feature attribution
│   ├── profiling/            # Automatic candidate profiling, domain detection & role recommendation
│   └── models/               # Saved model artifact (best_model.joblib) & model_metadata.json
├── packages/
│   └── shared-types/         # Shared Zod schemas & TypeScript contracts
└── supabase/
    └── migrations/           # PostgreSQL + pgvector + RLS migrations (001 through 012)
```

---

## Machine Learning Pipeline

1. **Document Parsing (`ml-service/resume_parser/`)**:
   - Supports **PDF** (`PyMuPDF` + `pdfplumber` table scan + `pytesseract` OCR fallback for scanned PDFs) and **DOCX** (`python-docx` including paragraphs, tables, headers, and DrawingML textboxes).
   - Extracts contact details, normalized skills, experience entries (with overlapping interval merging for `total_experience` years), projects, education, certifications, achievements, and layout metadata.

2. **Skill Extraction & Normalization (`ml-service/skill_extraction/`)**:
   - Uses `spaCy` (`en_core_web_sm`) `PhraseMatcher` + boundary-safe regex rules to normalize aliases (e.g., `React.js` / `ReactJS` → `React`, `Postgres` → `PostgreSQL`, `K8s` → `Kubernetes`) across 7 categories (`programming_languages`, `frameworks`, `databases`, `cloud`, `tools`, `soft_skills`, `domain_skills`).
   - Splits job descriptions into **Required** vs. **Preferred** qualifications, minimum years of experience, and education requirements.

3. **Semantic Matching (`ml-service/embeddings/`)**:
   - Uses `sentence-transformers/all-MiniLM-L6-v2` to compute cosine similarity across full documents, skill stacks, experience sections, projects, education, and role titles.

4. **Supervised ML Model (`ml-service/training/` & `ml-service/datasets/`)**:
   - Prepared from `cnamuangtoun/resume-job-description-fit` (7,993 deduplicated pairs across 643 unique resumes and 351 unique job descriptions).
   - **Leakage prevention**: Grouped strictly by `resume_id` hash (`StratifiedGroupKFold`) so 0% of validation/test resumes appear in training (`5,902 train / 1,054 val / 1,037 test`).
   - Compares **Logistic Regression**, **Random Forest**, **XGBoost**, and **LightGBM** using 5-fold group CV + validation selection.
   - Expected compatibility score on a `0–100` scale is computed from calibrated class probabilities (`0 = No Fit`, `50 = Potential Fit`, `100 = Good Fit`), with per-feature attribution explanations.
   - See `ml-service/datasets/README.md` and `ml-service/evaluation/reports/MODEL_EVALUATION.md` for full dataset documentation and evaluation plots.

5. **Independent ATS Compatibility Engine (`ml-service/ats_checker/`)**:
   - Evaluates contact completeness, standard heading recognition, table/multi-column layout risks, text readability/OCR status, length consistency, font/symbol hygiene, and job keyword alignment separately from ML job suitability.

6. **Automatic Career Profiling & Job Matching (`ml-service/profiling/`)**:
   - Uploading a resume automatically extracts structured candidate attributes, detects experience level (including internships and academic projects), classifies career domains, recommends fitted job roles, queries live public job feeds (Remotive & Arbeitnow), and scores available openings with the trained ML pipeline—making custom job descriptions completely optional.
   - Gemini API is not required for resume parsing, scoring, or job recommendations.

---

## Setup & Running Locally

### Prerequisites
- **Node.js** `>= 20` and **pnpm** `>= 9`
- **Python** `>= 3.11`

### 1. Install Dependencies

```bash
# Install Node workspace packages
cd resonance-ai
pnpm install

# Install Python ML service dependencies & spaCy model
cd ml-service
pip install -r requirements.txt
python -m spacy download en_core_web_sm
```

### 2. Environment Variables

Copy the example files (all variables work out-of-the-box in local workspace mode without external cloud keys; set Supabase keys for production auth/database/storage):

- `ml-service/.env.example` → `ml-service/.env`
- `apps/api/.env.example` → `apps/api/.env`
- `apps/web/.env.local.example` → `apps/web/.env.local`

| Variable | Service | Required? | Purpose |
| :--- | :--- | :--- | :--- |
| `PORT` | `ml-service` / `api` | No (defaults `8000` / `4000`) | HTTP ports |
| `ML_SERVICE_URL` | `api` | No (default `http://localhost:8000`) | Python ML service URL |
| `INTERNAL_SERVICE_SECRET` | `api` & `ml-service` | Production only | Shared HMAC-SHA256 secret |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `api` & `ml-service` | Production only | Supabase Postgres + Storage (auto-falls back to local `.local-data/` in dev when unset) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `web` | Production only | Supabase Auth SSR client |
| `NEXT_PUBLIC_API_URL` | `web` | No (default `http://localhost:4000`) | Node API base URL |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `JSEARCH_API_KEY` | `api` | Optional | Additional job feeds (Remotive & Arbeitnow public APIs work with zero keys) |

### 3. Prepare Dataset & Train ML Model (Optional — pre-trained artifact included in `ml-service/models/`)

```bash
cd resonance-ai/ml-service
python datasets/prepare_dataset.py
python training/train.py
```

### 4. Start All Services

Open three terminals inside `resonance-ai/`:

```bash
# Terminal 1 — Python ML Service (http://localhost:8000)
cd ml-service
uvicorn main:app --host 0.0.0.0 --port 8000

# Terminal 2 — Node.js Express API (http://localhost:4000)
pnpm --filter @resonance-ai/api build
pnpm --filter @resonance-ai/api start

# Terminal 3 — Next.js Frontend (http://localhost:3000)
pnpm --filter @resonance-ai/web dev
```

Or run with Docker Compose:

```bash
docker-compose up --build
```

---

## Running Tests

```bash
# Python ML, parser, NLP, ATS & FastAPI tests
cd resonance-ai/ml-service
python -m pytest -v

# Node API unit tests & TypeScript checks
cd resonance-ai
pnpm --filter @resonance-ai/api test
pnpm --filter @resonance-ai/api type-check
pnpm --filter @resonance-ai/web type-check
```
