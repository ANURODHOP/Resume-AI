# ResumeAI ML Model Evaluation Report

- **Model Version**: `resmatch-v1.0.0`
- **Selected Model**: `RandomForest` (selected strictly on Validation split)
- **Dataset**: `huggingface:cnamuangtoun/resume-job-description-fit` (`hf-resume-job-fit-v1.0`)
- **Total Samples**: 7993 (643 unique resumes, 351 unique JDs)
- **Leakage Check**: `StratifiedGroupKFold` by `resume_id` — 0% resume overlap across Train / Val / Test.

## Model Comparison (Validation & Held-Out Test)

| Model | 5-Fold CV F1 | Val Macro F1 | Val ROC-AUC (Fit) | Val MAE (0-100) | Test Macro F1 | Test ROC-AUC (Fit) | Test MAE (0-100) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| LogisticRegression | 0.4239 | 0.4128 | 0.6669 | 37.83 | 0.4519 | 0.6919 | 36.15 |
| RandomForest | 0.4486 | 0.4516 | 0.6693 | 36.34 | 0.4608 | 0.6853 | 35.60 |
| XGBoost | 0.4425 | 0.4356 | 0.6702 | 37.14 | 0.4296 | 0.6831 | 36.08 |
| LightGBM | 0.4443 | 0.4185 | 0.6626 | 37.04 | 0.4564 | 0.6755 | 35.94 |

## Held-Out Test Metrics for Selected Model

- **Accuracy (3-class)**: 0.4976
- **Macro Precision / Recall / F1**: 0.4634 / 0.4677 / 0.4608
- **ROC-AUC (Fit vs No Fit)**: 0.6853
- **ROC-AUC (OvR Macro)**: 0.6694
- **Expected Score MAE / RMSE (0–100)**: 35.60 / 40.31
- **Spearman Rank Correlation**: 0.3309
- **Brier Score (P(Fit) Calibration)**: 0.2437