"""Evaluation metrics, calibration analysis, and visualization suite."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import seaborn as sns
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    accuracy_score,
    brier_score_loss,
    classification_report,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from scipy.stats import spearmanr

CLASS_NAMES = ["No Fit", "Potential Fit", "Good Fit"]
SCORE_MAP = np.array([0.0, 50.0, 100.0])


def compute_split_metrics(
    model: Any,
    X: np.ndarray,
    y_true: np.ndarray,
    y_score_true: np.ndarray,
) -> dict[str, Any]:
    """Computes classification, ranking, regression (0-100), and calibration metrics."""
    y_pred = model.predict(X)
    probs = model.predict_proba(X)

    # Expected 0-100 score: sum P(class_k) * score_k
    pred_scores = np.clip(probs @ SCORE_MAP, 0.0, 100.0)

    # Binary "Fit" = Potential Fit (1) or Good Fit (2) vs No Fit (0)
    y_fit_bin = (y_true >= 1).astype(int)
    p_fit_bin = probs[:, 1] + probs[:, 2]

    # Binary "Good Fit" = Good Fit (2) vs rest
    y_good_bin = (y_true == 2).astype(int)
    p_good_bin = probs[:, 2]

    acc = float(accuracy_score(y_true, y_pred))
    prec_macro = float(precision_score(y_true, y_pred, average="macro", zero_division=0))
    rec_macro = float(recall_score(y_true, y_pred, average="macro", zero_division=0))
    f1_macro = float(f1_score(y_true, y_pred, average="macro", zero_division=0))
    f1_weighted = float(f1_score(y_true, y_pred, average="weighted", zero_division=0))

    roc_auc_ovr = float(roc_auc_score(y_true, probs, multi_class="ovr", average="macro"))
    roc_auc_fit = float(roc_auc_score(y_fit_bin, p_fit_bin))
    roc_auc_good = float(roc_auc_score(y_good_bin, p_good_bin))

    mae = float(mean_absolute_error(y_score_true, pred_scores))
    rmse = float(np.sqrt(mean_squared_error(y_score_true, pred_scores)))
    spearman_corr = float(spearmanr(y_score_true, pred_scores).statistic)
    brier_fit = float(brier_score_loss(y_fit_bin, p_fit_bin))

    cm = confusion_matrix(y_true, y_pred, labels=[0, 1, 2]).tolist()
    per_class = classification_report(
        y_true, y_pred, target_names=CLASS_NAMES, output_dict=True, zero_division=0
    )

    return {
        "accuracy": round(acc, 4),
        "precision_macro": round(prec_macro, 4),
        "recall_macro": round(rec_macro, 4),
        "f1_macro": round(f1_macro, 4),
        "f1_weighted": round(f1_weighted, 4),
        "roc_auc_ovr_macro": round(roc_auc_ovr, 4),
        "roc_auc_fit_vs_nofit": round(roc_auc_fit, 4),
        "roc_auc_goodfit": round(roc_auc_good, 4),
        "mae_0_100": round(mae, 2),
        "rmse_0_100": round(rmse, 2),
        "spearman_rank_corr": round(spearman_corr, 4),
        "brier_score_fit": round(brier_fit, 4),
        "confusion_matrix": cm,
        "per_class_report": per_class,
    }


def generate_evaluation_plots(
    *,
    report_dir: Path,
    comparison_rows: list[dict[str, Any]],
    best_model: Any,
    best_model_name: str,
    X_test: np.ndarray,
    y_test: np.ndarray,
    feature_names: list[str],
    feature_importances: dict[str, float],
) -> None:
    report_dir.mkdir(parents=True, exist_ok=True)
    sns.set_theme(style="whitegrid")

    # 1. Model Comparison Bar Chart (Validation Metrics)
    names = [r["model_name"] for r in comparison_rows]
    f1s = [r["val_metrics"]["f1_macro"] for r in comparison_rows]
    aucs = [r["val_metrics"]["roc_auc_fit_vs_nofit"] for r in comparison_rows]

    x = np.arange(len(names))
    w = 0.35
    fig, ax = plt.subplots(figsize=(9, 4.8))
    ax.bar(x - w / 2, f1s, w, label="Macro F1 (3-class)", color="#059669")
    ax.bar(x + w / 2, aucs, w, label="ROC-AUC (Fit vs No Fit)", color="#0f172a")
    ax.set_xticks(x)
    ax.set_xticklabels(names, rotation=12, ha="right")
    ax.set_ylim(0, 1.0)
    ax.set_ylabel("Score")
    ax.set_title("Validation Model Comparison (Leak-Free Resume Group Split)")
    ax.legend()
    plt.tight_layout()
    fig.savefig(report_dir / "model_comparison.png", dpi=150)
    plt.close(fig)

    # 2. Confusion Matrix (Test Split)
    y_pred = best_model.predict(X_test)
    cm = confusion_matrix(y_test, y_pred, labels=[0, 1, 2])
    fig, ax = plt.subplots(figsize=(6, 5))
    sns.heatmap(
        cm,
        annot=True,
        fmt="d",
        cmap="Greens",
        xticklabels=CLASS_NAMES,
        yticklabels=CLASS_NAMES,
        ax=ax,
    )
    ax.set_xlabel("Predicted Label")
    ax.set_ylabel("True Label")
    ax.set_title(f"{best_model_name} — Held-Out Test Confusion Matrix")
    plt.tight_layout()
    fig.savefig(report_dir / "confusion_matrix.png", dpi=150)
    plt.close(fig)

    # 3. ROC Curves (Test Split)
    probs = best_model.predict_proba(X_test)
    y_fit_bin = (y_test >= 1).astype(int)
    p_fit_bin = probs[:, 1] + probs[:, 2]
    y_good_bin = (y_test == 2).astype(int)
    p_good_bin = probs[:, 2]

    fpr1, tpr1, _ = roc_curve(y_fit_bin, p_fit_bin)
    fpr2, tpr2, _ = roc_curve(y_good_bin, p_good_bin)
    auc1 = roc_auc_score(y_fit_bin, p_fit_bin)
    auc2 = roc_auc_score(y_good_bin, p_good_bin)

    fig, ax = plt.subplots(figsize=(6, 5))
    ax.plot(fpr1, tpr1, color="#059669", lw=2, label=f"Fit vs No Fit (AUC = {auc1:.3f})")
    ax.plot(fpr2, tpr2, color="#0f172a", lw=2, label=f"Good Fit vs Rest (AUC = {auc2:.3f})")
    ax.plot([0, 1], [0, 1], "k--", lw=1, alpha=0.5)
    ax.set_xlabel("False Positive Rate")
    ax.set_ylabel("True Positive Rate")
    ax.set_title(f"{best_model_name} — Test ROC Curves")
    ax.legend(loc="lower right")
    plt.tight_layout()
    fig.savefig(report_dir / "roc_curve.png", dpi=150)
    plt.close(fig)

    # 4. Feature Importances
    sorted_items = sorted(feature_importances.items(), key=lambda kv: kv[1], reverse=True)
    f_labels = [k for k, _ in sorted_items][::-1]
    f_vals = [v for _, v in sorted_items][::-1]
    fig, ax = plt.subplots(figsize=(8, 5))
    ax.barh(f_labels, f_vals, color="#059669")
    ax.set_xlabel("Normalized Importance")
    ax.set_title(f"{best_model_name} — Feature Importance")
    plt.tight_layout()
    fig.savefig(report_dir / "feature_importance.png", dpi=150)
    plt.close(fig)

    # 5. Calibration Curve (Fit vs No Fit probability reliability)
    prob_true, prob_pred = calibration_curve(y_fit_bin, p_fit_bin, n_bins=10, strategy="uniform")
    fig, ax = plt.subplots(figsize=(6, 5))
    ax.plot(prob_pred, prob_true, marker="o", color="#059669", lw=2, label=best_model_name)
    ax.plot([0, 1], [0, 1], "k--", lw=1, label="Perfect calibration")
    ax.set_xlabel("Mean Predicted Probability P(Fit)")
    ax.set_ylabel("Observed Fraction of Fit")
    ax.set_title("Probability Calibration (Held-Out Test)")
    ax.legend(loc="upper left")
    plt.tight_layout()
    fig.savefig(report_dir / "calibration_curve.png", dpi=150)
    plt.close(fig)
