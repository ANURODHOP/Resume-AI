'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  useOnboardingStore,
  MAX_FILES,
  ALLOWED_MIME_TYPES,
} from '@/lib/stores/useOnboardingStore';
import { onboardUser, uploadResumes } from '@/lib/api';
import { COUNTRIES } from '@/lib/countries';

const FEATURES = [
  {
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 12h6M9 16h6M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z" />
      </svg>
    ),
    title: 'AI Resume Parsing',
    desc: 'Extracts skills, experience and achievements automatically',
  },
  {
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
    ),
    title: 'Instant Job Matching',
    desc: 'Semantically matched to thousands of live opportunities',
  },
  {
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
    title: 'ATS & Skill Gap Audit',
    desc: 'Trained ML scoring paired with independent ATS checks',
  },
];

export default function OnboardingPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [countrySearch, setCountrySearch] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const countryInputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const {
    step, fullName, country, files, fileErrors,
    isSubmittingProfile, isUploadingFiles, submitError,
    setStep, setFullName, setCountry,
    addFiles, removeFile,
    setIsSubmittingProfile, setIsUploadingFiles, setSubmitError, reset,
  } = useOnboardingStore();

  const selectedCountry = COUNTRIES.find((c) => c.code === country);
  const filteredCountries = COUNTRIES.filter(
    (c) =>
      c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
      c.code.toLowerCase().includes(countrySearch.toLowerCase()),
  );

  useEffect(() => { setHighlightedIndex(0); }, [countrySearch]);
  useEffect(() => {
    const item = listboxRef.current?.children[highlightedIndex] as HTMLElement | undefined;
    item?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex]);
  useEffect(() => {
    const fn = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setIsDropdownOpen(false);
    };
    document.addEventListener('mousedown', fn);
    return () => document.removeEventListener('mousedown', fn);
  }, []);

  const selectCountry = (code: string) => {
    setCountry(code);
    setIsDropdownOpen(false);
    setCountrySearch('');
  };

  const handleCountryKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isDropdownOpen) {
      if (['ArrowDown', 'Enter', ' '].includes(e.key)) { setIsDropdownOpen(true); e.preventDefault(); }
      return;
    }
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); setHighlightedIndex((i) => Math.min(i + 1, filteredCountries.length - 1)); break;
      case 'ArrowUp':   e.preventDefault(); setHighlightedIndex((i) => Math.max(i - 1, 0)); break;
      case 'Enter':     e.preventDefault(); if (filteredCountries[highlightedIndex]) selectCountry(filteredCountries[highlightedIndex]!.code); break;
      case 'Escape':    setIsDropdownOpen(false); countryInputRef.current?.blur(); break;
      case 'Tab':       setIsDropdownOpen(false); break;
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !country) return;
    setIsSubmittingProfile(true);
    setSubmitError(null);
    try {
      await onboardUser({ fullName: fullName.trim(), country });
      setStep(2);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setIsSubmittingProfile(false);
    }
  };

  const handleFileDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setIsDragging(false);
    addFiles(Array.from(e.dataTransfer.files));
  }, [addFiles]);

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(e.target.files ?? []));
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [addFiles]);

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (files.length === 0) return;
    setIsUploadingFiles(true);
    setSubmitError(null);
    try {
      await uploadResumes(files);
      reset();
      router.replace('/dashboard/upload');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setIsUploadingFiles(false);
    }
  };

  const isBusy = isSubmittingProfile || isUploadingFiles;
  const isStep1Valid = fullName.trim().length > 0 && country.length > 0;
  const formatBytes = (b: number) => b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`;
  const displayValue = isDropdownOpen ? countrySearch : (selectedCountry ? `${selectedCountry.flag}  ${selectedCountry.name}` : '');

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: `
        /* ── Layout ────────────────────────────────────────────────── */
        .ob-shell {
          min-height: 100vh;
          display: grid;
          grid-template-columns: 420px 1fr;
        }
        @media (max-width: 860px) {
          .ob-shell { grid-template-columns: 1fr; }
          .ob-left  { display: none; }
        }

        /* ── Left panel ────────────────────────────────────────────── */
        .ob-left {
          background: #08081a;
          border-right: 1px solid rgba(255,255,255,0.05);
          display: flex;
          flex-direction: column;
          padding: 48px 44px;
          position: relative;
          overflow: hidden;
        }
        .ob-left-noise {
          position: absolute; inset: 0; pointer-events: none;
          background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.04'/%3E%3C/svg%3E");
          opacity: 0.5;
        }
        .ob-glow-1 {
          position: absolute; width: 380px; height: 380px; border-radius: 50%;
          background: radial-gradient(circle, rgba(109,40,217,0.18) 0%, transparent 70%);
          top: -80px; left: -80px; pointer-events: none;
          animation: ob-pulse 8s ease-in-out infinite;
        }
        .ob-glow-2 {
          position: absolute; width: 260px; height: 260px; border-radius: 50%;
          background: radial-gradient(circle, rgba(13,148,136,0.1) 0%, transparent 70%);
          bottom: -40px; right: -40px; pointer-events: none;
          animation: ob-pulse 12s ease-in-out infinite reverse;
        }
        @keyframes ob-pulse {
          0%, 100% { transform: scale(1) translate(0,0); }
          50%       { transform: scale(1.08) translate(8px, -8px); }
        }
        .ob-logo {
          display: flex; align-items: center; gap: 10px;
          font-size: 15px; font-weight: 700; letter-spacing: -0.03em;
          color: #ededf5; position: relative; z-index: 1;
          margin-bottom: auto;
        }
        .ob-logo-mark {
          width: 32px; height: 32px; border-radius: 9px;
          background: linear-gradient(135deg, #6d28d9, #0d9488);
          display: flex; align-items: center; justify-content: center;
          box-shadow: 0 0 20px rgba(109,40,217,0.5);
        }
        .ob-left-headline {
          position: relative; z-index: 1; margin-top: 56px;
        }
        .ob-left-headline h2 {
          font-size: 28px; font-weight: 800; letter-spacing: -0.04em;
          line-height: 1.15; color: #ededf5; margin-bottom: 10px;
        }
        .ob-left-headline p {
          font-size: 13px; color: #4a4868; line-height: 1.6; margin-bottom: 40px;
        }
        .ob-feature {
          display: flex; align-items: flex-start; gap: 14px;
          padding: 16px 0;
          border-top: 1px solid rgba(255,255,255,0.04);
          position: relative; z-index: 1;
        }
        .ob-feature:last-child { border-bottom: 1px solid rgba(255,255,255,0.04); }
        .ob-feature-icon {
          width: 36px; height: 36px; border-radius: 9px; flex-shrink: 0;
          background: rgba(109,40,217,0.12);
          border: 1px solid rgba(109,40,217,0.18);
          display: flex; align-items: center; justify-content: center;
          color: #a78bfa;
        }
        .ob-feature-title {
          font-size: 13px; font-weight: 600; color: #ededf5; margin-bottom: 3px; letter-spacing: -0.02em;
        }
        .ob-feature-desc { font-size: 11.5px; color: #4a4868; line-height: 1.5; }
        .ob-steps-left {
          position: relative; z-index: 1; margin-top: 48px;
          display: flex; gap: 8px; align-items: center;
        }
        .ob-step-dot {
          height: 3px; border-radius: 999px;
          transition: all 0.35s cubic-bezier(0.4,0,0.2,1);
        }
        .ob-step-dot.active { background: #6d28d9; width: 28px; }
        .ob-step-dot.done   { background: #22c55e; width: 16px; }
        .ob-step-dot.pending{ background: rgba(255,255,255,0.1); width: 16px; }

        /* ── Right panel ───────────────────────────────────────────── */
        .ob-right {
          display: flex; align-items: center; justify-content: center;
          padding: 48px 40px;
          background: #070713;
        }
        .ob-form-wrap {
          width: 100%; max-width: 400px;
          animation: ob-enter 0.4s cubic-bezier(0.4,0,0.2,1) forwards;
        }
        @keyframes ob-enter {
          from { opacity: 0; transform: translateY(16px); }
          to   { opacity: 1; transform: translateY(0); }
        }

        /* Step header */
        .ob-step-label {
          display: inline-flex; align-items: center; gap: 6px;
          font-size: 11px; font-weight: 700; letter-spacing: 0.08em;
          text-transform: uppercase; color: #4a4868; margin-bottom: 20px;
        }
        .ob-step-badge {
          display: inline-flex; align-items: center; justify-content: center;
          width: 18px; height: 18px; border-radius: 50%;
          background: rgba(109,40,217,0.15); color: #a78bfa;
          font-size: 10px; font-weight: 800;
        }
        .ob-form-title {
          font-size: 26px; font-weight: 800; letter-spacing: -0.04em;
          color: #ededf5; margin-bottom: 6px; line-height: 1.1;
        }
        .ob-form-sub {
          font-size: 13px; color: #4a4868; margin-bottom: 32px; line-height: 1.55;
        }

        /* Field group */
        .ob-field { margin-bottom: 18px; }
        .ob-field-label {
          display: flex; align-items: center; justify-content: space-between;
          font-size: 12px; font-weight: 600; color: #8b8aaa;
          letter-spacing: -0.01em; margin-bottom: 7px;
        }
        .ob-field-input {
          width: 100%; padding: 11px 13px;
          background: rgba(255,255,255,0.03);
          border: 1px solid rgba(255,255,255,0.07);
          border-radius: 9px; color: #ededf5;
          font-size: 14px; font-family: var(--font-sans);
          letter-spacing: -0.01em; outline: none;
          transition: all 0.15s;
        }
        .ob-field-input:hover {
          border-color: rgba(255,255,255,0.1);
          background: rgba(255,255,255,0.04);
        }
        .ob-field-input:focus {
          border-color: rgba(109,40,217,0.55);
          background: rgba(109,40,217,0.04);
          box-shadow: 0 0 0 3px rgba(109,40,217,0.1);
        }
        .ob-field-input::placeholder { color: #2a2840; }
        .ob-field-input:disabled { opacity: 0.45; cursor: not-allowed; }

        /* Country combobox */
        .ob-country-wrap { position: relative; }
        .ob-caret {
          position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
          pointer-events: none; color: #4a4868; transition: transform 0.15s;
        }
        .ob-caret.open { transform: translateY(-50%) rotate(180deg); }
        .ob-dropdown {
          position: absolute; top: calc(100% + 5px); left: 0; right: 0;
          max-height: 220px; overflow-y: auto; z-index: 200;
          background: #0c0c1e;
          border: 1px solid rgba(255,255,255,0.07);
          border-radius: 10px; padding: 5px;
          box-shadow: 0 16px 48px rgba(0,0,0,0.8), 0 0 0 1px rgba(109,40,217,0.15);
          animation: ob-dd-in 0.15s ease;
        }
        @keyframes ob-dd-in {
          from { opacity: 0; transform: translateY(-6px) scale(0.98); }
          to   { opacity: 1; transform: translateY(0) scale(1); }
        }
        .ob-dropdown::-webkit-scrollbar { width: 3px; }
        .ob-dropdown::-webkit-scrollbar-thumb { background: rgba(109,40,217,0.35); border-radius: 999px; }
        .ob-opt {
          display: flex; align-items: center; gap: 9px; width: 100%;
          padding: 8px 10px; border-radius: 7px; border: none;
          background: transparent; cursor: pointer; text-align: left;
          font-size: 13px; color: #8b8aaa; transition: all 0.1s;
        }
        .ob-opt:hover, .ob-opt.hi {
          background: rgba(109,40,217,0.12); color: #ededf5;
        }
        .ob-opt.sel {
          color: #a78bfa; font-weight: 600;
        }
        .ob-opt.sel.hi { background: rgba(109,40,217,0.18); }
        .ob-opt-flag { font-size: 16px; flex-shrink: 0; }
        .ob-opt-name { flex: 1; }
        .ob-opt-check { color: #6d28d9; flex-shrink: 0; }
        .ob-empty { padding: 16px; text-align: center; font-size: 12px; color: #4a4868; }
        .ob-country-hint {
          display: flex; align-items: center; gap: 5px; margin-top: 6px;
          font-size: 11px; color: #4a4868;
        }

        /* Drop zone */
        .ob-drop {
          border: 1.5px dashed rgba(255,255,255,0.08);
          border-radius: 12px; padding: 32px 20px;
          text-align: center; cursor: pointer;
          background: rgba(255,255,255,0.015);
          transition: all 0.2s; margin-bottom: 16px;
        }
        .ob-drop:hover, .ob-drop.drag {
          border-color: rgba(109,40,217,0.5);
          background: rgba(109,40,217,0.04);
        }
        .ob-drop-icon {
          width: 44px; height: 44px; border-radius: 12px; margin: 0 auto 14px;
          background: rgba(109,40,217,0.1); border: 1px solid rgba(109,40,217,0.15);
          display: flex; align-items: center; justify-content: center;
          color: #7c3aed; transition: all 0.2s;
        }
        .ob-drop:hover .ob-drop-icon, .ob-drop.drag .ob-drop-icon {
          background: rgba(109,40,217,0.18); box-shadow: 0 0 20px rgba(109,40,217,0.2);
        }
        .ob-drop-title {
          font-size: 14px; font-weight: 650; color: #ededf5; margin-bottom: 4px; letter-spacing: -0.02em;
        }
        .ob-drop-hint { font-size: 12px; color: #4a4868; }
        .ob-drop-highlight { color: #a78bfa; font-weight: 600; }

        /* Primary notice */
        .ob-notice {
          display: flex; align-items: flex-start; gap: 9px;
          background: rgba(13,148,136,0.05); border: 1px solid rgba(13,148,136,0.15);
          border-radius: 9px; padding: 11px 13px;
          font-size: 12px; color: #0d9488; line-height: 1.55; margin-bottom: 14px;
        }

        /* File chips */
        .ob-chip {
          display: flex; align-items: center; gap: 10px;
          padding: 9px 12px; border-radius: 9px; margin-bottom: 7px;
          background: rgba(255,255,255,0.025);
          animation: ob-enter 0.22s ease;
        }
        .ob-chip-border-primary { border: 1px solid rgba(13,148,136,0.2); }
        .ob-chip-border-default  { border: 1px solid rgba(255,255,255,0.05); }
        .ob-chip-ext {
          width: 32px; height: 32px; border-radius: 7px; flex-shrink: 0;
          display: flex; align-items: center; justify-content: center;
          font-size: 8.5px; font-weight: 800; letter-spacing: 0.04em;
        }
        .ob-chip-pdf { background: rgba(248,113,113,0.1); color: #f87171; border: 1px solid rgba(248,113,113,0.18); }
        .ob-chip-doc { background: rgba(96,165,250,0.1); color: #60a5fa; border: 1px solid rgba(96,165,250,0.18); }
        .ob-chip-name {
          font-size: 13px; font-weight: 500; color: #ededf5; overflow: hidden;
          text-overflow: ellipsis; white-space: nowrap; margin: 0; letter-spacing: -0.01em;
        }
        .ob-chip-meta { font-size: 11px; color: #4a4868; margin: 0; }
        .ob-chip-primary { color: #0d9488; font-weight: 700; margin-left: 6px; }
        .ob-rm-btn {
          background: none; border: none; cursor: pointer; padding: 4px; border-radius: 5px;
          color: #4a4868; display: flex; align-items: center; flex-shrink: 0;
          transition: all 0.12s;
        }
        .ob-rm-btn:hover { color: #f87171; background: rgba(248,113,113,0.08); }

        /* Error / warning */
        .ob-error {
          display: flex; gap: 9px; align-items: flex-start;
          background: rgba(248,113,113,0.07); border: 1px solid rgba(248,113,113,0.18);
          border-radius: 9px; padding: 11px 13px; font-size: 12.5px;
          color: #f87171; margin-bottom: 14px; line-height: 1.5;
        }
        .ob-warn {
          background: rgba(245,158,11,0.06); border: 1px solid rgba(245,158,11,0.15);
          border-radius: 9px; padding: 10px 13px; font-size: 12px;
          color: #f59e0b; margin-bottom: 12px;
        }

        /* Buttons */
        .ob-submit {
          width: 100%; padding: 12px 20px; border: none; border-radius: 9px;
          background: #6d28d9; color: #fff;
          font-size: 14px; font-weight: 700; font-family: var(--font-sans);
          letter-spacing: -0.02em; cursor: pointer;
          display: flex; align-items: center; justify-content: center; gap: 8px;
          transition: all 0.15s;
          box-shadow: 0 1px 0 rgba(0,0,0,0.4), 0 0 0 1px rgba(109,40,217,0.4) inset, 0 0 20px rgba(109,40,217,0.3);
        }
        .ob-submit:hover:not(:disabled) {
          background: #5b21b6;
          box-shadow: 0 1px 0 rgba(0,0,0,0.4), 0 0 0 1px rgba(91,33,182,0.5) inset, 0 4px 24px rgba(109,40,217,0.45);
          transform: translateY(-1px);
        }
        .ob-submit:active:not(:disabled) { transform: translateY(0); }
        .ob-submit:disabled { opacity: 0.35; cursor: not-allowed; transform: none; box-shadow: none; }
        .ob-back-btn {
          display: flex; align-items: center; gap: 6px;
          padding: 12px 16px; border-radius: 9px; flex-shrink: 0;
          background: rgba(255,255,255,0.03); color: #8b8aaa;
          border: 1px solid rgba(255,255,255,0.07); cursor: pointer;
          font-size: 13.5px; font-weight: 600; font-family: var(--font-sans);
          letter-spacing: -0.02em; transition: all 0.15s;
        }
        .ob-back-btn:hover:not(:disabled) {
          background: rgba(255,255,255,0.05); color: #ededf5;
          border-color: rgba(255,255,255,0.12);
        }
        .ob-back-btn:disabled { opacity: 0.35; cursor: not-allowed; }
        .ob-divider {
          display: flex; align-items: center; gap: 12px; margin: 24px 0;
        }
        .ob-divider hr { flex: 1; border: none; height: 1px; background: rgba(255,255,255,0.05); }
        .ob-divider span { font-size: 11px; color: #4a4868; white-space: nowrap; }

        .ob-spin { animation: ob-rotate 0.75s linear infinite; }
        @keyframes ob-rotate { to { transform: rotate(360deg); } }
      `}} />

      <div className="ob-shell">
        {/* ── LEFT PANEL ────────────────────────────────────────────── */}
        <aside className="ob-left">
          <div className="ob-left-noise" aria-hidden="true" />
          <div className="ob-glow-1" aria-hidden="true" />
          <div className="ob-glow-2" aria-hidden="true" />

          {/* Logo */}
          <div className="ob-logo">
            <div className="ob-logo-mark">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="4" stroke="#fff" strokeWidth="2" />
                <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4l1.4-1.4M17 7l1.4-1.4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </div>
            Resonance AI
          </div>

          {/* Headline & features */}
          <div className="ob-left-headline">
            <h2>Your career,<br />intelligently matched.</h2>
            <p>Set up your profile in under two minutes and let AI do the heavy lifting.</p>

            {FEATURES.map((f) => (
              <div className="ob-feature" key={f.title}>
                <div className="ob-feature-icon">{f.icon}</div>
                <div>
                  <div className="ob-feature-title">{f.title}</div>
                  <div className="ob-feature-desc">{f.desc}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Step dots */}
          <div className="ob-steps-left" aria-label="Progress" role="progressbar">
            <div className={`ob-step-dot ${step === 1 ? 'active' : 'done'}`} />
            <div className={`ob-step-dot ${step === 2 ? 'active' : 'pending'}`} />
          </div>
        </aside>

        {/* ── RIGHT PANEL ───────────────────────────────────────────── */}
        <main className="ob-right">
          <div className="ob-form-wrap" key={step}>

            {/* ── STEP 1 ────────────────────────────────────────────── */}
            {step === 1 && (
              <form onSubmit={handleProfileSubmit} noValidate>
                <div className="ob-step-label">
                  <span className="ob-step-badge">1</span>
                  Step 1 of 2
                </div>
                <h1 className="ob-form-title">Your profile</h1>
                <p className="ob-form-sub">Tell us who you are so we can personalise your experience.</p>

                {/* Full name */}
                <div className="ob-field">
                  <label htmlFor="ob-name" className="ob-field-label">
                    <span>Full name</span>
                  </label>
                  <input
                    id="ob-name"
                    type="text"
                    className="ob-field-input"
                    placeholder="Alex Johnson"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    autoComplete="name"
                    autoFocus
                    disabled={isBusy}
                  />
                </div>

                {/* Country */}
                <div className="ob-field" ref={dropdownRef}>
                  <label htmlFor="ob-country" className="ob-field-label">
                    <span>Country</span>
                    <span style={{ fontWeight: 400, color: '#35334e', fontSize: '11px' }}>↑↓ to navigate</span>
                  </label>
                  <div className="ob-country-wrap">
                    <input
                      id="ob-country"
                      ref={countryInputRef}
                      type="text"
                      className="ob-field-input"
                      placeholder="Search countries…"
                      value={displayValue}
                      onChange={(e) => { setCountrySearch(e.target.value); setIsDropdownOpen(true); }}
                      onFocus={() => { setCountrySearch(''); setIsDropdownOpen(true); }}
                      onKeyDown={handleCountryKeyDown}
                      autoComplete="off"
                      role="combobox"
                      aria-haspopup="listbox"
                      aria-expanded={isDropdownOpen}
                      aria-controls="ob-country-list"
                      aria-activedescendant={isDropdownOpen && filteredCountries[highlightedIndex] ? `ob-opt-${filteredCountries[highlightedIndex]!.code}` : undefined}
                      disabled={isBusy}
                      style={{ paddingRight: '36px', cursor: 'default' }}
                    />
                    <svg
                      className={`ob-caret${isDropdownOpen ? ' open' : ''}`}
                      width="12" height="12" viewBox="0 0 24 24" fill="none"
                      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="6 9 12 15 18 9" />
                    </svg>

                    {isDropdownOpen && (
                      <ul id="ob-country-list" ref={listboxRef} role="listbox" aria-label="Countries" className="ob-dropdown">
                        {filteredCountries.length === 0 ? (
                          <li className="ob-empty">No results for "{countrySearch}"</li>
                        ) : filteredCountries.map((c, idx) => (
                          <li
                            key={c.code}
                            id={`ob-opt-${c.code}`}
                            role="option"
                            aria-selected={country === c.code}
                            className={['ob-opt', idx === highlightedIndex ? 'hi' : '', country === c.code ? 'sel' : ''].filter(Boolean).join(' ')}
                            onClick={() => selectCountry(c.code)}
                            onMouseEnter={() => setHighlightedIndex(idx)}
                          >
                            <span className="ob-opt-flag">{c.flag}</span>
                            <span className="ob-opt-name">{c.name}</span>
                            {country === c.code && (
                              <svg className="ob-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {country && !isDropdownOpen && (
                    <div className="ob-country-hint">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                      {selectedCountry?.name}
                    </div>
                  )}
                </div>

                {submitError && (
                  <div className="ob-error" role="alert">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 1 }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                    {submitError}
                  </div>
                )}

                <button id="ob-step1-btn" type="submit" className="ob-submit" disabled={!isStep1Valid || isBusy}>
                  {isSubmittingProfile
                    ? <><svg className="ob-spin" width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.2"/><path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg> Saving…</>
                    : <>Continue <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg></>
                  }
                </button>

                <p style={{ textAlign: 'center', marginTop: 20, fontSize: 12, color: '#35334e' }}>
                  Your data is encrypted and never shared.
                </p>
              </form>
            )}

            {/* ── STEP 2 ────────────────────────────────────────────── */}
            {step === 2 && (
              <form onSubmit={handleUploadSubmit} noValidate>
                <div className="ob-step-label">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                  <span style={{ color: '#22c55e' }}>Profile saved</span>
                  <span>&nbsp;·&nbsp;</span>
                  <span className="ob-step-badge">2</span>
                  Step 2 of 2
                </div>
                <h1 className="ob-form-title">Upload your resume</h1>
                <p className="ob-form-sub">Add up to {MAX_FILES} resumes. PDF or DOCX, max 5 MB each.</p>

                {/* Primary notice */}
                <div className="ob-notice">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 1 }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  <span>Your <strong>first upload</strong> becomes your primary resume for job matching. Change it anytime.</span>
                </div>

                {/* Drop zone */}
                <div
                  id="ob-dropzone"
                  className={`ob-drop${isDragging ? ' drag' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleFileDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  aria-label="Drop resume files or click to browse"
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click(); }}
                >
                  <input ref={fileInputRef} type="file" multiple accept={ALLOWED_MIME_TYPES.join(',')} style={{ display: 'none' }} onChange={handleFileInput} aria-hidden="true" />
                  <div className="ob-drop-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  </div>
                  <p className="ob-drop-title">{isDragging ? 'Drop to upload' : 'Drop files here'}</p>
                  <p className="ob-drop-hint">or <span className="ob-drop-highlight">click to browse</span> · PDF / DOCX</p>
                </div>

                {/* File list */}
                {files.length > 0 && files.map((file, idx) => {
                  const isPdf = file.type === 'application/pdf';
                  return (
                    <div key={`${file.name}-${file.size}`} className={`ob-chip ${idx === 0 ? 'ob-chip-border-primary' : 'ob-chip-border-default'}`}>
                      <div className={`ob-chip-ext ${isPdf ? 'ob-chip-pdf' : 'ob-chip-doc'}`}>{isPdf ? 'PDF' : 'DOC'}</div>
                      <div style={{ flex: 1, overflow: 'hidden', minWidth: 0 }}>
                        <p className="ob-chip-name">{file.name}</p>
                        <p className="ob-chip-meta">
                          {formatBytes(file.size)}
                          {idx === 0 && <span className="ob-chip-primary">★ Primary</span>}
                        </p>
                      </div>
                      <button type="button" className="ob-rm-btn" onClick={() => removeFile(idx)} disabled={isBusy} aria-label={`Remove ${file.name}`}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                      </button>
                    </div>
                  );
                })}

                {fileErrors.length > 0 && (
                  <div className="ob-warn" role="alert">
                    {fileErrors.map((fe, i) => <div key={i}><strong>{fe.fileName}:</strong> {fe.reason}</div>)}
                  </div>
                )}

                {submitError && (
                  <div className="ob-error" role="alert" style={{ marginBottom: 14 }}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 1 }}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                    {submitError}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                  <button id="ob-back-btn" type="button" className="ob-back-btn" onClick={() => setStep(1)} disabled={isBusy}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                    Back
                  </button>
                  <button id="ob-upload-btn" type="submit" className="ob-submit" disabled={files.length === 0 || isBusy} style={{ flex: 1 }}>
                    {isUploadingFiles
                      ? <><svg className="ob-spin" width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.2"/><path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg> Uploading {files.length} file{files.length > 1 ? 's' : ''}…</>
                      : <>Launch Resonance AI <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg></>
                    }
                  </button>
                </div>
              </form>
            )}
          </div>
        </main>
      </div>
    </>
  );
}
