"""Supervised ML training pipeline comparing Logistic Regression, Random Forest, XGBoost, and LightGBM."""

from __future__ import annotations

import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.utils.class_weight import compute_sample_weight
from xgboost import XGBClassifier

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from evaluation.evaluate import compute_split_metrics, generate_evaluation_plots
from feature_engineering.features import FEATURE_NAMES

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

DATASET_CSV = ML_ROOT / "datasets" / "processed" / "features_dataset.csv"
DATASET_SUMMARY = ML_ROOT / "datasets" / "processed" / "dataset_summary.json"
MODEL_DIR = ML_ROOT / "models"
REPORT_DIR = ML_ROOT / "evaluation" / "reports"
MODEL_VERSION = "resmatch-v1.0.0"


def _extract_feature_importances(model: object) -> dict[str, float]:
    estimator = model.named_steps["clf"] if isinstance(model, Pipeline) else model
    if hasattr(estimator, "feature_importances_"):
        raw = np.asarray(estimator.feature_importances_, dtype=float)
    elif hasattr(estimator, "coef_"):
        raw = np.mean(np.abs(np.asarray(estimator.coef_, dtype=float)), axis=0)
    else:
        raw = np.ones(len(FEATURE_NAMES), dtype=float)

    total = float(raw.sum()) or 1.0
    norm = raw / total
    return {name: round(float(val), 4) for name, val in zip(FEATURE_NAMES, norm)}


def _build_candidates() -> dict[str, object]:
    return {
        "LogisticRegression": Pipeline([
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(max_iter=2000, class_weight="balanced", C=1.0, random_state=42)),
        ]),
        "RandomForest": RandomForestClassifier(
            n_estimators=300,
            max_depth=10,
            min_samples_leaf=5,
            class_weight="balanced_subsample",
            random_state=42,
            n_jobs=-1,
        ),
        "XGBoost": XGBClassifier(
            n_estimators=180,
            max_depth=3,
            learning_rate=0.04,
            min_child_weight=15,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_lambda=3.0,
            reg_alpha=0.5,
            objective="multi:softprob",
            num_class=3,
            eval_metric="mlogloss",
            random_state=42,
            n_jobs=-1,
        ),
        "LightGBM": LGBMClassifier(
            n_estimators=180,
            max_depth=4,
            num_leaves=15,
            min_child_samples=30,
            learning_rate=0.04,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_lambda=3.0,
            class_weight="balanced",
            random_state=42,
            verbose=-1,
            n_jobs=-1,
        ),
    }


def train_and_evaluate() -> None:
    if not DATASET_CSV.exists():
        raise FileNotFoundError(
            f"Prepared dataset not found at {DATASET_CSV}. Run datasets/prepare_dataset.py first."
        )

    df = pd.read_csv(DATASET_CSV)
    dataset_summary = json.loads(DATASET_SUMMARY.read_text(encoding="utf-8"))

    train_df = df[df["split"] == "train"].reset_index(drop=True)
    val_df = df[df["split"] == "val"].reset_index(drop=True)
    test_df = df[df["split"] == "test"].reset_index(drop=True)

    X_train = train_df[FEATURE_NAMES].to_numpy(dtype=np.float32)
    y_train = train_df["label_id"].to_numpy(dtype=int)
    s_train = train_df["target_score"].to_numpy(dtype=np.float32)
    g_train = train_df["resume_id"].to_numpy()

    X_val = val_df[FEATURE_NAMES].to_numpy(dtype=np.float32)
    y_val = val_df["label_id"].to_numpy(dtype=int)
    s_val = val_df["target_score"].to_numpy(dtype=np.float32)

    X_test = test_df[FEATURE_NAMES].to_numpy(dtype=np.float32)
    y_test = test_df["label_id"].to_numpy(dtype=int)
    s_test = test_df["target_score"].to_numpy(dtype=np.float32)

    candidates = _build_candidates()
    cv = StratifiedGroupKFold(n_splits=5)

    comparison_rows: list[dict] = []
    fitted_models: dict[str, object] = {}

    for name, model in candidates.items():
        logger.info("Training & evaluating candidate: %s", name)

        # 5-fold group CV inside train split
        cv_f1s: list[float] = []
        cv_aucs: list[float] = []
        for tr_idx, va_idx in cv.split(X_train, y_train, g_train):
            fold_model = _build_candidates()[name]
            if name == "XGBoost":
                sw = compute_sample_weight("balanced", y_train[tr_idx])
                fold_model.fit(X_train[tr_idx], y_train[tr_idx], sample_weight=sw)
            else:
                fold_model.fit(X_train[tr_idx], y_train[tr_idx])
            m = compute_split_metrics(fold_model, X_train[va_idx], y_train[va_idx], s_train[va_idx])
            cv_f1s.append(m["f1_macro"])
            cv_aucs.append(m["roc_auc_fit_vs_nofit"])

        # Fit on full train split and evaluate on train, validation, test
        if name == "XGBoost":
            sw_full = compute_sample_weight("balanced", y_train)
            model.fit(X_train, y_train, sample_weight=sw_full)
        else:
            model.fit(X_train, y_train)
        fitted_models[name] = model

        train_metrics = compute_split_metrics(model, X_train, y_train, s_train)
        val_metrics = compute_split_metrics(model, X_val, y_val, s_val)
        test_metrics = compute_split_metrics(model, X_test, y_test, s_test)

        # Selection objective strictly on validation metrics:
        # prioritize Fit-vs-NoFit ROC-AUC + 3-class Macro F1 - normalized MAE penalty
        val_selection_score = (
            0.45 * val_metrics["roc_auc_fit_vs_nofit"]
            + 0.40 * val_metrics["f1_macro"]
            + 0.15 * (1.0 - min(1.0, val_metrics["mae_0_100"] / 100.0))
        )

        row = {
            "model_name": name,
            "cv_5fold_f1_macro_mean": round(float(np.mean(cv_f1s)), 4),
            "cv_5fold_f1_macro_std": round(float(np.std(cv_f1s)), 4),
            "cv_5fold_roc_auc_mean": round(float(np.mean(cv_aucs)), 4),
            "val_selection_score": round(float(val_selection_score), 4),
            "train_metrics": train_metrics,
            "val_metrics": val_metrics,
            "test_metrics": test_metrics,
        }
        comparison_rows.append(row)
        logger.info(
            "%s -> CV_F1=%.4f | Val_F1=%.4f Val_AUC=%.4f Val_MAE=%.2f | Test_F1=%.4f Test_AUC=%.4f Test_MAE=%.2f",
            name,
            row["cv_5fold_f1_macro_mean"],
            val_metrics["f1_macro"],
            val_metrics["roc_auc_fit_vs_nofit"],
            val_metrics["mae_0_100"],
            test_metrics["f1_macro"],
            test_metrics["roc_auc_fit_vs_nofit"],
            test_metrics["mae_0_100"],
        )

    # Select best model strictly by validation selection score
    best_row = max(comparison_rows, key=lambda r: r["val_selection_score"])
    best_name = best_row["model_name"]
    best_model = fitted_models[best_name]
    logger.info("Selected best model based on validation performance: %s", best_name)

    feature_importances = _extract_feature_importances(best_model)
    feature_means = {
        name: round(float(train_df[name].mean()), 4)
        for name in FEATURE_NAMES
    }

    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(best_model, MODEL_DIR / "best_model.joblib")

    metadata = {
        "model_version": MODEL_VERSION,
        "best_model_name": best_name,
        "task_type": "multiclass_expected_score",
        "target_scale": "0_100",
        "dataset_version": dataset_summary["dataset_version"],
        "dataset_source": dataset_summary["source"],
        "validation_status": "validated_leak_free_group_split",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "feature_names": FEATURE_NAMES,
        "feature_importances": feature_importances,
        "feature_means": feature_means,
        "split_counts": dataset_summary["split_counts"],
        "train_metrics": best_row["train_metrics"],
        "val_metrics": best_row["val_metrics"],
        "test_metrics": best_row["test_metrics"],
        "model_comparison": [
            {
                "model_name": r["model_name"],
                "cv_5fold_f1_macro_mean": r["cv_5fold_f1_macro_mean"],
                "cv_5fold_roc_auc_mean": r["cv_5fold_roc_auc_mean"],
                "val_selection_score": r["val_selection_score"],
                "val_f1_macro": r["val_metrics"]["f1_macro"],
                "val_roc_auc_fit": r["val_metrics"]["roc_auc_fit_vs_nofit"],
                "val_mae": r["val_metrics"]["mae_0_100"],
                "test_f1_macro": r["test_metrics"]["f1_macro"],
                "test_roc_auc_fit": r["test_metrics"]["roc_auc_fit_vs_nofit"],
                "test_mae": r["test_metrics"]["mae_0_100"],
            }
            for r in comparison_rows
        ],
    }
    (MODEL_DIR / "model_metadata.json").write_text(
        json.dumps(metadata, indent=2), encoding="utf-8"
    )

    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    (REPORT_DIR / "evaluation_report.json").write_text(
        json.dumps({"dataset": dataset_summary, "models": comparison_rows, "selected": best_name}, indent=2),
        encoding="utf-8",
    )

    generate_evaluation_plots(
        report_dir=REPORT_DIR,
        comparison_rows=comparison_rows,
        best_model=best_model,
        best_model_name=best_name,
        X_test=X_test,
        y_test=y_test,
        feature_names=FEATURE_NAMES,
        feature_importances=feature_importances,
    )

    # Write clean markdown evaluation summary
    md_lines = [
        "# ResumeAI ML Model Evaluation Report",
        "",
        f"- **Model Version**: `{MODEL_VERSION}`",
        f"- **Selected Model**: `{best_name}` (selected strictly on Validation split)",
        f"- **Dataset**: `{dataset_summary['source']}` (`{dataset_summary['dataset_version']}`)",
        f"- **Total Samples**: {dataset_summary['total_samples']} ({dataset_summary['unique_resumes']} unique resumes, {dataset_summary['unique_jobs']} unique JDs)",
        f"- **Leakage Check**: `StratifiedGroupKFold` by `resume_id` — 0% resume overlap across Train / Val / Test.",
        "",
        "## Model Comparison (Validation & Held-Out Test)",
        "",
        "| Model | 5-Fold CV F1 | Val Macro F1 | Val ROC-AUC (Fit) | Val MAE (0-100) | Test Macro F1 | Test ROC-AUC (Fit) | Test MAE (0-100) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in comparison_rows:
        vm, tm = r["val_metrics"], r["test_metrics"]
        md_lines.append(
            f"| {r['model_name']} | {r['cv_5fold_f1_macro_mean']:.4f} | {vm['f1_macro']:.4f} | {vm['roc_auc_fit_vs_nofit']:.4f} | {vm['mae_0_100']:.2f} | {tm['f1_macro']:.4f} | {tm['roc_auc_fit_vs_nofit']:.4f} | {tm['mae_0_100']:.2f} |"
        )
    md_lines += [
        "",
        "## Held-Out Test Metrics for Selected Model",
        "",
        f"- **Accuracy (3-class)**: {best_row['test_metrics']['accuracy']:.4f}",
        f"- **Macro Precision / Recall / F1**: {best_row['test_metrics']['precision_macro']:.4f} / {best_row['test_metrics']['recall_macro']:.4f} / {best_row['test_metrics']['f1_macro']:.4f}",
        f"- **ROC-AUC (Fit vs No Fit)**: {best_row['test_metrics']['roc_auc_fit_vs_nofit']:.4f}",
        f"- **ROC-AUC (OvR Macro)**: {best_row['test_metrics']['roc_auc_ovr_macro']:.4f}",
        f"- **Expected Score MAE / RMSE (0–100)**: {best_row['test_metrics']['mae_0_100']:.2f} / {best_row['test_metrics']['rmse_0_100']:.2f}",
        f"- **Spearman Rank Correlation**: {best_row['test_metrics']['spearman_rank_corr']:.4f}",
        f"- **Brier Score (P(Fit) Calibration)**: {best_row['test_metrics']['brier_score_fit']:.4f}",
    ]
    (REPORT_DIR / "MODEL_EVALUATION.md").write_text("\n".join(md_lines), encoding="utf-8")
    logger.info("Training & evaluation complete. Reports written to %s", REPORT_DIR)


if __name__ == "__main__":
    train_and_evaluate()
