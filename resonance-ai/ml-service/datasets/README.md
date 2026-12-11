# Resume-Job Matching Dataset Documentation

## 1. Dataset Sources

| Dataset | Source | License | Role in Project |
| :--- | :--- | :--- | :--- |
| `cnamuangtoun/resume-job-description-fit` | Hugging Face Datasets (`https://huggingface.co/datasets/cnamuangtoun/resume-job-description-fit`) | Unspecified on HF Hub (no `README.md` card; used strictly for academic/research ML training and not redistributed as raw text in Git) | Primary supervised training, validation, and held-out test dataset |
| `nonameee12233/job-resume-matching` | Hugging Face Datasets | MIT | Inspected during audit; **not mixed** into evaluation because its labels (`final_score`, `label_strength`) are algorithmically generated weak-supervision scores rather than human assessments |

## 2. Sample Counts & Label Definitions

The raw dataset `cnamuangtoun/resume-job-description-fit` contains **8,000** resume–job description pairs (`6,241` original train + `1,759` original test):
- **`No Fit` (`label_id = 0`, target score = `0`)**: Resume does not align with the role's core skills/experience.
- **`Potential Fit` (`label_id = 1`, target score = `50`)**: Partial skill or domain overlap; candidate may qualify with ramp-up or transferable skills.
- **`Good Fit` (`label_id = 2`, target score = `100`)**: Strong alignment with core skills, role responsibilities, and qualifications.

## 3. Data Leakage Discovery & Prevention

Inspection of the original Hugging Face `train` and `test` splits revealed that **476 out of 477 unique resumes in the original test split also appeared in the original train split** (the upstream split partitioned by JD, not candidate/resume).

To prevent candidate-identity leakage:
1. We combine and deduplicate pairs by `(sha256(resume_text), sha256(job_description_text))`.
2. We group strictly by `resume_id` using `StratifiedGroupKFold(n_splits=7, shuffle=True, random_state=42)`:
   - **Train (~71%)**: 5 folds
   - **Validation (~14%)**: 1 fold
   - **Test (~14%)**: 1 fold
3. An automated assertion verifies **0% resume overlap** across `train`, `val`, and `test`.

## 4. Preprocessing & Feature Engineering

Every `(resume, job)` pair is processed through the exact same pipeline used at inference:
1. `parse_resume_text` extracts normalized skills, experience entries, education, projects, certifications, and total years of experience.
2. `extract_job_requirements` extracts required vs. preferred skills, minimum years of experience, and education requirements.
3. `sentence-transformers/all-MiniLM-L6-v2` encodes resume and job sections.
4. `compute_match_signals` produces the 10-dimensional `FeatureVector`.

## 5. Known Limitations

- The upstream Hugging Face repository lacks a formal dataset card documenting annotator agreement or licensing; raw text files are excluded from Git and fetched dynamically via `prepare_dataset.py`.
- Resumes in `cnamuangtoun/resume-job-description-fit` are plain text extracted from older PDFs (some with glued section headings and missing dates), which reduces extraction recall for years of experience compared to native PDF/DOCX uploads.
- The dataset contains 643 unique resumes paired across 351 job descriptions; grouping by `resume_id` makes the effective number of independent candidate groups 643, which keeps generalization metrics realistic rather than inflated.
