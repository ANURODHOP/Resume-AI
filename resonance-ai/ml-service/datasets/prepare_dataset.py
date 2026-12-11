"""Dataset preparation pipeline for Resume-Job compatibility ML training.

Loads the public Hugging Face dataset `cnamuangtoun/resume-job-description-fit` (8,000 labeled
resume-job pairs across 3 ordinal fit classes: No Fit, Potential Fit, Good Fit),
parses resumes & job descriptions through the EXACT production NLP/embedding feature pipeline,
and performs a leak-free Group-based Train / Validation / Test split by resume identity hash.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from datasets import load_dataset
from sklearn.model_selection import StratifiedGroupKFold

# Ensure ml-service root is on sys.path when executed as script
ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from embeddings.encoder import (
    build_job_section_texts,
    build_resume_section_texts,
    encode_texts,
)
from feature_engineering.features import FEATURE_NAMES, compute_match_signals
from resume_parser.parser import parse_resume_text
from skill_extraction.extractor import extract_job_requirements

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

DATASET_VERSION = "hf-resume-job-fit-v1.0"
LABEL_TO_INT = {"No Fit": 0, "Potential Fit": 1, "Good Fit": 2}
LABEL_TO_SCORE = {"No Fit": 0.0, "Potential Fit": 50.0, "Good Fit": 100.0}

OUTPUT_DIR = Path(__file__).resolve().parent / "processed"


def _hash_text(text: str) -> str:
    norm = re.sub(r"\s+", " ", text.strip().lower())
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


def _extract_title_from_jd(jd_text: str) -> str:
    first_lines = [ln.strip() for ln in jd_text.splitlines() if ln.strip()][:5]
    for ln in first_lines:
        m = re.match(r"^(?:role|position|job title|title)\s*:\s*(.+)$", ln, re.IGNORECASE)
        if m:
            return m.group(1).strip()[:100]
    if first_lines and len(first_lines[0]) <= 90:
        return first_lines[0]
    return "Software / Technical Role"


def prepare_dataset() -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    logger.info("Loading Hugging Face dataset: cnamuangtoun/resume-job-description-fit")
    ds = load_dataset("cnamuangtoun/resume-job-description-fit")

    df_raw = pd.concat(
        [ds["train"].to_pandas(), ds["test"].to_pandas()],
        ignore_index=True,
    )
    logger.info("Combined raw rows: %d", len(df_raw))

    df_raw = df_raw.dropna(subset=["resume_text", "job_description_text", "label"]).copy()
    df_raw["resume_text"] = df_raw["resume_text"].astype(str).str.strip()
    df_raw["job_description_text"] = df_raw["job_description_text"].astype(str).str.strip()
    df_raw = df_raw[
        (df_raw["resume_text"].str.len() >= 50) & (df_raw["job_description_text"].str.len() >= 50)
    ].copy()

    df_raw["resume_id"] = df_raw["resume_text"].map(_hash_text)
    df_raw["job_id"] = df_raw["job_description_text"].map(_hash_text)
    df_raw = df_raw.drop_duplicates(subset=["resume_id", "job_id"]).reset_index(drop=True)
    df_raw["label_id"] = df_raw["label"].map(LABEL_TO_INT)
    df_raw["target_score"] = df_raw["label"].map(LABEL_TO_SCORE)
    df_raw = df_raw.dropna(subset=["label_id"]).copy()
    df_raw["label_id"] = df_raw["label_id"].astype(int)

    logger.info(
        "Deduplicated rows: %d | unique resumes: %d | unique JDs: %d",
        len(df_raw),
        df_raw["resume_id"].nunique(),
        df_raw["job_id"].nunique(),
    )

    # ── Parse unique resumes & unique JDs once (zero leakage, fast batching) ──
    unique_resumes = df_raw.drop_duplicates("resume_id")[["resume_id", "resume_text"]]
    parsed_resumes = {}
    resume_section_texts = {}
    for row in unique_resumes.itertuples(index=False):
        pr = parse_resume_text(row.resume_text)
        parsed_resumes[row.resume_id] = pr
        resume_section_texts[row.resume_id] = build_resume_section_texts(pr)

    unique_jobs = df_raw.drop_duplicates("job_id")[["job_id", "job_description_text"]]
    parsed_jobs = {}
    job_titles = {}
    job_section_texts = {}
    for row in unique_jobs.itertuples(index=False):
        title = _extract_title_from_jd(row.job_description_text)
        reqs = extract_job_requirements(row.job_description_text, job_title=title)
        parsed_jobs[row.job_id] = reqs
        job_titles[row.job_id] = title
        job_section_texts[row.job_id] = build_job_section_texts(title, row.job_description_text, reqs)

    # ── Batch encode all section texts with SentenceTransformer ──────────────
    logger.info("Batch encoding unique resume & job sections with all-MiniLM-L6-v2...")
    all_keys: list[tuple[str, str, str]] = []
    all_texts: list[str] = []
    for rid, sec_map in resume_section_texts.items():
        for sec, txt in sec_map.items():
            if txt:
                all_keys.append(("r", rid, sec))
                all_texts.append(txt)
    for jid, sec_map in job_section_texts.items():
        for sec, txt in sec_map.items():
            if txt:
                all_keys.append(("j", jid, sec))
                all_texts.append(txt)

    encoded = encode_texts(all_texts)
    resume_vecs: dict[str, dict[str, np.ndarray]] = {rid: {} for rid in parsed_resumes}
    job_vecs: dict[str, dict[str, np.ndarray]] = {jid: {} for jid in parsed_jobs}
    for idx, (kind, oid, sec) in enumerate(all_keys):
        if kind == "r":
            resume_vecs[oid][sec] = encoded[idx]
        else:
            job_vecs[oid][sec] = encoded[idx]

    # ── Compute feature matrix for every pair ────────────────────────────────
    logger.info("Engineering features for %d pairs...", len(df_raw))
    feature_rows: list[dict] = []
    for row in df_raw.itertuples(index=False):
        pr = parsed_resumes[row.resume_id]
        reqs = parsed_jobs[row.job_id]
        title = job_titles[row.job_id]
        sig = compute_match_signals(
            pr,
            title,
            row.job_description_text,
            reqs,
            precomputed_resume_vecs=resume_vecs[row.resume_id],
            precomputed_job_vecs=job_vecs[row.job_id],
        )
        feat_dict = sig.features.model_dump()
        feat_dict["resume_id"] = row.resume_id
        feat_dict["job_id"] = row.job_id
        feat_dict["label"] = row.label
        feat_dict["label_id"] = int(row.label_id)
        feat_dict["target_score"] = float(row.target_score)
        feature_rows.append(feat_dict)

    feat_df = pd.DataFrame(feature_rows)

    # ── Leak-free Group Split by resume_id (70% train / 15% val / 15% test) ──
    # Using StratifiedGroupKFold (5 folds): 3 folds train (~60-70%), 1 val, 1 test
    # Wait: 7 folds gives ~71.4% train (5 folds), ~14.3% val (1 fold), ~14.3% test (1 fold)
    sgkf = StratifiedGroupKFold(n_splits=7, shuffle=True, random_state=42)
    splits = list(sgkf.split(feat_df[FEATURE_NAMES], feat_df["label_id"], feat_df["resume_id"]))
    test_idx = splits[0][1]
    val_idx = splits[1][1]
    train_idx = np.setdiff1d(np.arange(len(feat_df)), np.concatenate([test_idx, val_idx]))

    feat_df["split"] = "train"
    feat_df.iloc[val_idx, feat_df.columns.get_loc("split")] = "val"
    feat_df.iloc[test_idx, feat_df.columns.get_loc("split")] = "test"

    # Verify zero resume_id overlap across splits
    train_res = set(feat_df.loc[feat_df["split"] == "train", "resume_id"])
    val_res = set(feat_df.loc[feat_df["split"] == "val", "resume_id"])
    test_res = set(feat_df.loc[feat_df["split"] == "test", "resume_id"])
    assert len(train_res & val_res) == 0, "Data leakage detected between train and val!"
    assert len(train_res & test_res) == 0, "Data leakage detected between train and test!"
    assert len(val_res & test_res) == 0, "Data leakage detected between val and test!"

    out_csv = OUTPUT_DIR / "features_dataset.csv"
    feat_df.to_csv(out_csv, index=False)

    summary = {
        "dataset_version": DATASET_VERSION,
        "source": "huggingface:cnamuangtoun/resume-job-description-fit",
        "total_samples": int(len(feat_df)),
        "unique_resumes": int(feat_df["resume_id"].nunique()),
        "unique_jobs": int(feat_df["job_id"].nunique()),
        "split_counts": feat_df["split"].value_counts().to_dict(),
        "split_unique_resumes": {
            "train": len(train_res),
            "val": len(val_res),
            "test": len(test_res),
        },
        "label_distribution": feat_df["label"].value_counts().to_dict(),
        "label_distribution_by_split": {
            sp: feat_df.loc[feat_df["split"] == sp, "label"].value_counts().to_dict()
            for sp in ["train", "val", "test"]
        },
        "leakage_check_passed": True,
    }
    (OUTPUT_DIR / "dataset_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    logger.info("Prepared dataset saved to %s", out_csv)
    logger.info("Summary: %s", json.dumps(summary, indent=2))
    return out_csv


if __name__ == "__main__":
    prepare_dataset()
