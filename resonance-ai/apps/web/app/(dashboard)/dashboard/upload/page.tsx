'use client';

/**
 * app/(dashboard)/upload/page.tsx
 *
 * Resume Management Workspace — replaces the old single-upload interface.
 *
 * Features:
 *   • Live resume list with status badges and metadata
 *   • Row checkboxes for multi-select
 *   • Floating "Delete Selected (N)" action bar overlay
 *   • Star (★) toggle to set any resume as primary/active
 *   • Inline file picker for uploading additional resumes
 *   • Optimistic UI — state updates immediately, reverts on error
 *   • Toast notifications for success / error feedback
 */

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import {
  listResumes,
  uploadResumes,
  bulkDeleteResumes,
  setActiveResume,
  type ResumeAsset,
} from '@/lib/api';
import { ALLOWED_MIME_TYPES, MAX_FILES } from '@/lib/stores/useOnboardingStore';

// ─── Upload Flow (parsing stepper) ───────────────────────────────────────────
type UploadPhase = 'uploading' | 'pending' | 'parsing' | 'embedding' | 'done';
type UploadFlow = { phase: UploadPhase; resumeIds: string[] };

// ─── Toast ────────────────────────────────────────────────────────────────────
type Toast = { id: number; message: string; type: 'success' | 'error' };

// ─── Helpers ──────────────────────────────────────────────────────────────────
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const STATUS_CONFIG: Record<
  ResumeAsset['status'],
  { label: string; badgeClass: string; dotColor: string }
> = {
  pending:   { label: 'Queued',     badgeClass: 'badge badge-info',    dotColor: 'var(--color-info)' },
  parsing:   { label: 'Parsing…',   badgeClass: 'badge badge-warning', dotColor: 'var(--color-warning)' },
  embedding: { label: 'Analysing…', badgeClass: 'badge badge-warning', dotColor: 'var(--color-warning)' },
  ready:     { label: 'Ready',      badgeClass: 'badge badge-success', dotColor: 'var(--color-success)' },
  error:     { label: 'Error',      badgeClass: 'badge badge-error',   dotColor: 'var(--color-error)' },
};

export default function UploadPage() {
  const [resumes, setResumes] = useState<ResumeAsset[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadFlow, setUploadFlow] = useState<UploadFlow | null>(null);
  const [settingActiveId, setSettingActiveId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastIdRef = useRef(0);

  // ── Toast helpers ───────────────────────────────────────────────────────────
  const addToast = useCallback((message: string, type: 'success' | 'error') => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  }, []);

  // ── Load resumes ────────────────────────────────────────────────────────────
  const loadResumes = useCallback(async () => {
    try {
      const { resumes: data } = await listResumes();
      setResumes(data);
    } catch {
      addToast('Failed to load resumes. Please refresh.', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    void loadResumes();
  }, [loadResumes]);

  // ── Auto-Polling: refresh every 5s ONLY while any resume is processing ──────
  // Uses a ref to the latest resumes state to avoid stale closures without
  // putting `resumes` in the dep array (which would restart the interval on
  // every poll result, causing a cascade of requests).
  const resumesRef = useRef(resumes);
  useEffect(() => { resumesRef.current = resumes; }, [resumes]);

  useEffect(() => {
    const interval = setInterval(() => {
      const hasProcessing = resumesRef.current.some((r) =>
        ['pending', 'parsing', 'embedding'].includes(r.status),
      );
      if (hasProcessing) {
        listResumes()
          .then(({ resumes: data }) => setResumes(data))
          .catch(() => { /* silent — toast already shown on initial load */ });
      }
    }, 2000); // 2s interval for faster processing feedback

    return () => clearInterval(interval);
  }, []); // empty deps — runs once, reads latest state via ref

  // ── Selection ───────────────────────────────────────────────────────────────
  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === resumes.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(resumes.map((r) => r.id)));
    }
  };

  // ── Upload ──────────────────────────────────────────────────────────────────
  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (files.length === 0) return;

    const remaining = MAX_FILES - resumes.length;
    if (remaining <= 0) {
      addToast(`You already have the maximum of ${MAX_FILES} resumes.`, 'error');
      return;
    }

    const capped = files.slice(0, remaining);
    setIsUploading(true);
    setUploadFlow({ phase: 'uploading', resumeIds: [] });

    try {
      const { resumes: newResumes } = await uploadResumes(capped);
      setResumes((prev) => [...newResumes, ...prev]);
      setUploadFlow({ phase: 'pending', resumeIds: newResumes.map((r) => r.id) });
      addToast(
        `${newResumes.length} resume${newResumes.length !== 1 ? 's' : ''} uploaded successfully.`,
        'success',
      );
    } catch (err) {
      setUploadFlow(null);
      addToast(
        err instanceof Error ? err.message : 'Upload failed. Please try again.',
        'error',
      );
    } finally {
      setIsUploading(false);
    }
  };

  // ── Advance upload flow phase based on polling results ──────────────────────
  useEffect(() => {
    if (!uploadFlow || uploadFlow.phase === 'done' || uploadFlow.phase === 'uploading') return;
    if (uploadFlow.resumeIds.length === 0) return;

    const tracked = resumes.filter((r) => uploadFlow.resumeIds.includes(r.id));
    if (tracked.length === 0) return;

    const allSettled = tracked.every((r) => r.status === 'ready' || r.status === 'error');
    if (allSettled) {
      setUploadFlow((prev) => prev ? { ...prev, phase: 'done' } : null);
      setTimeout(() => setUploadFlow(null), 3000);
      return;
    }

    const statuses = tracked.map((r) => r.status);
    if (statuses.some((s) => s === 'embedding') && uploadFlow.phase !== 'embedding') {
      setUploadFlow((prev) => prev ? { ...prev, phase: 'embedding' } : null);
    } else if (statuses.some((s) => s === 'parsing') && uploadFlow.phase === 'pending') {
      setUploadFlow((prev) => prev ? { ...prev, phase: 'parsing' } : null);
    }
  }, [resumes, uploadFlow]);

  // ── Bulk Delete ─────────────────────────────────────────────────────────────
  const handleBulkDelete = async () => {
    if (selected.size === 0) return;
    setIsDeleting(true);
    setShowDeleteConfirm(false);

    const idsToDelete = Array.from(selected);

    // Optimistic update
    setResumes((prev) => prev.filter((r) => !idsToDelete.includes(r.id)));
    setSelected(new Set());

    try {
      const { deletedIds } = await bulkDeleteResumes(idsToDelete);
      addToast(
        `${deletedIds.length} resume${deletedIds.length !== 1 ? 's' : ''} deleted.`,
        'success',
      );
      // Reload to get the accurate is_primary state after potential promotion
      void loadResumes();
    } catch (err) {
      // Revert optimistic update on failure
      addToast(
        err instanceof Error ? err.message : 'Delete failed. Please try again.',
        'error',
      );
      void loadResumes();
    } finally {
      setIsDeleting(false);
    }
  };

  // ── Set Active ──────────────────────────────────────────────────────────────
  const handleSetActive = async (resumeId: string) => {
    if (settingActiveId) return;
    setSettingActiveId(resumeId);

    // Optimistic update
    setResumes((prev) =>
      prev.map((r) => ({ ...r, is_primary: r.id === resumeId })),
    );

    try {
      await setActiveResume(resumeId);
      addToast('Primary resume updated.', 'success');
    } catch (err) {
      addToast(
        err instanceof Error ? err.message : 'Failed to update primary resume.',
        'error',
      );
      void loadResumes(); // revert to server state
    } finally {
      setSettingActiveId(null);
    }
  };

  const selectedCount = selected.size;
  const allSelected = resumes.length > 0 && selected.size === resumes.length;
  const someSelected = selected.size > 0 && selected.size < resumes.length;

  // ─────────────────────────────────────────────────────────────────────────────
  return (
    <div style={{ maxWidth: '920px', animation: 'fadeIn 0.35s ease forwards' }}>

      {/* ── Page Header ───────────────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 'var(--space-4)',
          marginBottom: 'var(--space-8)',
        }}
      >
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, marginBottom: 4, letterSpacing: '-0.04em' }}>
            Resume Library
          </h1>
          <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-xs)', margin: 0, letterSpacing: '-0.01em' }}>
            {isLoading
              ? 'Loading…'
              : `${resumes.length} of ${MAX_FILES} · Your primary resume is used for job matching`}
          </p>
        </div>
      </div>

      {/* ── Dropzone Area ───────────────────────────────────────────────────── */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleFileInput({ target: { files: e.dataTransfer.files } } as any);
          }
        }}
        onClick={() => {
          if (!isUploading && resumes.length < MAX_FILES) {
            fileInputRef.current?.click();
          }
        }}
        style={{
          border: '2px dashed var(--color-border-subtle)',
          borderRadius: 'var(--radius-lg)',
          padding: 'var(--space-8)',
          textAlign: 'center',
          cursor: (isUploading || resumes.length >= MAX_FILES) ? 'not-allowed' : 'pointer',
          background: 'rgba(255,255,255,0.02)',
          marginBottom: 'var(--space-8)',
          transition: 'all 0.2s',
          opacity: (isUploading || resumes.length >= MAX_FILES) ? 0.6 : 1,
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ALLOWED_MIME_TYPES.join(',')}
          style={{ display: 'none' }}
          onChange={handleFileInput}
          disabled={isUploading || resumes.length >= MAX_FILES}
        />
        
        {isUploading ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" style={{ animation: 'spin 1s linear infinite', marginBottom: 16 }} aria-hidden="true">
              <circle cx="12" cy="12" r="10" stroke="var(--color-primary)" strokeWidth="2" opacity="0.2" />
              <path d="M12 2a10 10 0 0 1 10 10" stroke="var(--color-primary)" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--color-text-primary)' }}>Uploading...</h3>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{
              width: 56, height: 56, borderRadius: 16, margin: '0 auto 16px',
              background: 'linear-gradient(135deg, rgba(109,40,217,0.1), rgba(109,40,217,0.02))',
              border: '1px solid rgba(109,40,217,0.1)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
              </svg>
            </div>
            <h3 style={{ fontSize: '16px', fontWeight: 600, margin: '0 0 6px', color: 'var(--color-text-primary)', letterSpacing: '-0.01em' }}>
              {resumes.length >= MAX_FILES ? 'Storage limit reached' : 'Upload New Resume'}
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--color-text-muted)', margin: 0, maxWidth: 300, lineHeight: 1.5 }}>
              {resumes.length >= MAX_FILES 
                ? 'Delete an existing resume to free up space.' 
                : 'Drag and drop your PDF or DOCX file here, or click to browse.'}
            </p>
          </div>
        )}
      </div>

      {/* ── Parsing Stepper ──────────────────────────────────────────────── */}
      {uploadFlow && (() => {
        const phase = uploadFlow.phase;
        const steps: { key: UploadPhase | 'pending'; label: string; activeLabel: string }[] = [
          { key: 'uploading', label: 'Upload',           activeLabel: 'Uploading…' },
          { key: 'parsing',   label: 'Extract Text',     activeLabel: 'Extracting Text…' },
          { key: 'embedding', label: 'Generate Vectors', activeLabel: 'Generating Vectors…' },
        ];
        const stepPhaseOrder: UploadPhase[] = ['uploading', 'parsing', 'embedding'];

        return (
          <div
            style={{
              marginBottom: 'var(--space-6)',
              padding: 'var(--space-5) var(--space-6)',
              borderRadius: 'var(--radius-lg)',
              background: phase === 'done'
                ? 'rgba(20,184,166,0.06)'
                : 'rgba(109,40,217,0.06)',
              border: `1px solid ${phase === 'done' ? 'rgba(20,184,166,0.2)' : 'rgba(109,40,217,0.2)'}`,
              transition: 'all 0.3s ease',
              animation: phase === 'done' ? 'fadeOut 0.5s ease 2.5s forwards' : 'fadeIn 0.3s ease forwards',
            }}
          >
            {phase === 'done' ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                <span style={{ color: 'var(--color-success)', fontSize: '18px' }}>✓</span>
                <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--color-success)' }}>
                  Resume ready!
                </span>
                <a
                  href="/dashboard/matches"
                  style={{
                    marginLeft: 'auto',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--color-teal-soft)',
                    fontWeight: 600,
                    textDecoration: 'none',
                    letterSpacing: '-0.01em',
                  }}
                >
                  View Job Matches →
                </a>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                {steps.map((step, i) => {
                  const stepIdx = stepPhaseOrder.indexOf(step.key as UploadPhase);
                  const mappedPhaseIdx = stepPhaseOrder.indexOf(
                    phase === 'pending' ? 'parsing' : phase as UploadPhase
                  );
                  const isDone = stepIdx < mappedPhaseIdx;
                  const isActive = stepIdx === mappedPhaseIdx;

                  return (
                    <Fragment key={step.key}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                        {isDone ? (
                          <span style={{
                            width: 22, height: 22, borderRadius: '50%',
                            background: 'rgba(20,184,166,0.15)',
                            border: '1px solid rgba(20,184,166,0.4)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: '11px', color: 'var(--color-success)', flexShrink: 0,
                          }}>✓</span>
                        ) : isActive ? (
                          <span style={{
                            width: 22, height: 22, borderRadius: '50%',
                            background: 'rgba(109,40,217,0.15)',
                            border: '1px solid rgba(109,40,217,0.4)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            flexShrink: 0,
                          }}>
                            <span style={{
                              width: 8, height: 8, borderRadius: '50%',
                              background: 'var(--color-accent-electric)',
                              animation: 'pulse-glow 1.5s ease-in-out infinite',
                            }} />
                          </span>
                        ) : (
                          <span style={{
                            width: 22, height: 22, borderRadius: '50%',
                            background: 'rgba(255,255,255,0.04)',
                            border: '1px solid var(--color-border-subtle)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            flexShrink: 0,
                          }}>
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-text-muted)' }} />
                          </span>
                        )}
                        <span style={{
                          fontSize: 'var(--text-xs)',
                          fontWeight: isActive ? 600 : 400,
                          color: isDone
                            ? 'var(--color-success)'
                            : isActive
                            ? 'var(--color-text-primary)'
                            : 'var(--color-text-muted)',
                          whiteSpace: 'nowrap',
                        }}>
                          {isActive ? step.activeLabel : step.label}
                        </span>
                        {isActive && (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                            style={{ animation: 'spin 0.8s linear infinite', flexShrink: 0 }} aria-hidden="true">
                            <circle cx="12" cy="12" r="10" stroke="var(--color-accent-electric)" strokeWidth="2" opacity="0.2" />
                            <path d="M12 2a10 10 0 0 1 10 10" stroke="var(--color-accent-electric)" strokeWidth="2" strokeLinecap="round" />
                          </svg>
                        )}
                      </div>
                      {i < steps.length - 1 && (
                        <div key={`sep-${i}`} style={{
                          flex: 1, height: 1,
                          background: 'var(--color-border-subtle)',
                          minWidth: 16, maxWidth: 48,
                        }} />
                      )}
                    </Fragment>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Capacity Bar ──────────────────────────────────────────────────── */}
      {!isLoading && resumes.length > 0 && (
        <div style={{ marginBottom: 'var(--space-6)' }}>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${(resumes.length / MAX_FILES) * 100}%` }}
              role="progressbar"
              aria-valuenow={resumes.length}
              aria-valuemin={0}
              aria-valuemax={MAX_FILES}
              aria-label={`${resumes.length} of ${MAX_FILES} resume slots used`}
            />
          </div>
        </div>
      )}

      {/* ── Resume Table ──────────────────────────────────────────────────── */}
      <div className="glass-card" style={{ overflow: 'hidden' }}>

        {/* Table header */}
        {!isLoading && resumes.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '40px 1fr 100px 110px 80px 48px',
              alignItems: 'center',
              padding: 'var(--space-3) var(--space-5)',
              borderBottom: '1px solid var(--color-border-subtle)',
              fontSize: 'var(--text-xs)',
              fontWeight: 600,
              color: 'var(--color-text-muted)',
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
            }}
          >
            {/* Select All checkbox */}
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <input
                type="checkbox"
                id="select-all-checkbox"
                checked={allSelected}
                ref={(el) => { if (el) el.indeterminate = someSelected; }}
                onChange={toggleSelectAll}
                aria-label="Select all resumes"
                style={{ cursor: 'pointer', accentColor: 'var(--color-accent-primary)' }}
              />
            </div>
            <span>File</span>
            <span>Status</span>
            <span>Uploaded</span>
            <span>Size</span>
            <span style={{ textAlign: 'center' }}>Active</span>
          </div>
        )}

        {/* Loading skeletons */}
        {isLoading && (
          <div style={{ padding: 'var(--space-4)' }}>
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '40px 1fr 100px 110px 80px 48px',
                  alignItems: 'center',
                  gap: 'var(--space-4)',
                  padding: 'var(--space-4) var(--space-2)',
                  borderBottom: i < 3 ? '1px solid var(--color-border-subtle)' : 'none',
                }}
              >
                <div className="skeleton" style={{ width: '16px', height: '16px', borderRadius: '4px' }} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                  <div className="skeleton" style={{ width: '36px', height: '36px', borderRadius: 'var(--radius-sm)', flexShrink: 0 }} />
                  <div>
                    <div className="skeleton" style={{ width: '160px', height: '14px', marginBottom: '6px' }} />
                    <div className="skeleton" style={{ width: '80px', height: '11px' }} />
                  </div>
                </div>
                <div className="skeleton" style={{ width: '64px', height: '20px', borderRadius: '999px' }} />
                <div className="skeleton" style={{ width: '80px', height: '14px' }} />
                <div className="skeleton" style={{ width: '48px', height: '14px' }} />
                <div className="skeleton" style={{ width: '24px', height: '24px', borderRadius: '50%', margin: '0 auto' }} />
              </div>
            ))}
          </div>
        )}

        {/* Empty state */}
        {!isLoading && resumes.length === 0 && (
          <div
            style={{
              textAlign: 'center',
              padding: 'var(--space-16) var(--space-8)',
            }}
          >
            <div
              style={{
                width: '64px',
                height: '64px',
                borderRadius: '50%',
                background: 'var(--color-accent-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto var(--space-4)',
              }}
            >
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent-electric)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
            </div>
            <h3 style={{ fontSize: 'var(--text-lg)', marginBottom: 'var(--space-2)' }}>
              No resumes yet
            </h3>
            <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-sm)', marginBottom: 'var(--space-5)' }}>
              Upload your first resume to start matching with opportunities.
            </p>
            <button
              id="empty-upload-btn"
              type="button"
              className="btn btn-primary"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Upload Your First Resume
            </button>
          </div>
        )}

        {/* Resume rows */}
        {!isLoading && resumes.map((resume, idx) => {
          const isChecked = selected.has(resume.id);
          const statusCfg = STATUS_CONFIG[resume.status];
          const isProcessing = ['pending', 'parsing', 'embedding'].includes(resume.status);
          const isSettingThisActive = settingActiveId === resume.id;

          return (
            <div
              key={resume.id}
              style={{
                display: 'grid',
                gridTemplateColumns: '40px 1fr 100px 110px 80px 48px',
                alignItems: 'center',
                padding: 'var(--space-4) var(--space-5)',
                borderBottom: idx < resumes.length - 1 ? '1px solid var(--color-border-subtle)' : 'none',
                background: isChecked
                  ? 'rgba(109, 40, 217, 0.07)'
                  : resume.is_primary
                  ? 'rgba(13, 148, 136, 0.03)'
                  : 'transparent',
                transition: 'background var(--transition-fast)',
              }}
            >
              {/* Checkbox */}
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  id={`select-${resume.id}`}
                  checked={isChecked}
                  onChange={() => toggleSelect(resume.id)}
                  aria-label={`Select ${resume.file_name}`}
                  style={{ cursor: 'pointer', accentColor: 'var(--color-accent-primary)' }}
                />
              </div>

              {/* File info */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', overflow: 'hidden' }}>
                {/* File type badge */}
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: 'var(--radius-sm)',
                    background: resume.file_name.endsWith('.pdf')
                      ? 'rgba(239,68,68,0.12)'
                      : 'rgba(59,130,246,0.12)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    fontSize: '9px',
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    color: resume.file_name.endsWith('.pdf') ? '#ef4444' : '#3b82f6',
                    border: `1px solid ${resume.file_name.endsWith('.pdf') ? 'rgba(239,68,68,0.2)' : 'rgba(59,130,246,0.2)'}`,
                  }}
                >
                  {resume.file_name.endsWith('.pdf') ? 'PDF' : 'DOC'}
                </div>

                <div style={{ overflow: 'hidden' }}>
                  <p
                    style={{
                      fontSize: 'var(--text-sm)',
                      fontWeight: resume.is_primary ? 600 : 400,
                      color: resume.is_primary ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      margin: 0,
                      letterSpacing: '-0.01em',
                    }}
                  >
                    {resume.file_name}
                  </p>
                  {resume.is_primary && (
                    <span
                      style={{
                        fontSize: '10px',
                        color: 'var(--color-teal-soft)',
                        fontWeight: 700,
                        letterSpacing: '0.02em',
                      }}
                    >
                      ★ Primary
                    </span>
                  )}
                </div>
              </div>

              {/* Status badge */}
              <div>
                <span
                  className={statusCfg.badgeClass}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      background: statusCfg.dotColor,
                      flexShrink: 0,
                      animation: isProcessing ? 'pulse-glow 1.5s ease-in-out infinite' : 'none',
                    }}
                  />
                  {statusCfg.label}
                </span>
              </div>

              {/* Upload date */}
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                {formatDate(resume.created_at)}
              </span>

              {/* File size */}
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                {formatBytes(resume.file_size_bytes)}
              </span>

              {/* Active toggle (star button) */}
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  id={`set-active-${resume.id}`}
                  onClick={() => !resume.is_primary && handleSetActive(resume.id)}
                  disabled={resume.is_primary || !!settingActiveId}
                  aria-label={resume.is_primary ? 'Current primary resume' : `Set ${resume.file_name} as primary`}
                  data-tooltip={resume.is_primary ? 'Current primary' : 'Set as primary'}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: resume.is_primary ? 'default' : 'pointer',
                    padding: 'var(--space-2)',
                    borderRadius: 'var(--radius-sm)',
                    color: resume.is_primary
                      ? 'var(--color-teal)'
                      : isSettingThisActive
                      ? 'var(--color-accent-electric)'
                      : 'var(--color-text-muted)',
                    fontSize: '18px',
                    lineHeight: 1,
                    transition: 'color var(--transition-fast), transform var(--transition-fast)',
                    transform: isSettingThisActive ? 'scale(1.2)' : 'scale(1)',
                  }}
                  onMouseEnter={(e) => {
                    if (!resume.is_primary) {
                      (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-teal)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!resume.is_primary) {
                      (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-text-muted)';
                    }
                  }}
                >
                  {isSettingThisActive ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" style={{ animation: 'spin 0.8s linear infinite' }} aria-hidden="true">
                      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.2" />
                      <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  ) : (
                    resume.is_primary ? '★' : '☆'
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Floating Bulk Delete Action Bar ──────────────────────────────── */}
      {selectedCount > 0 && (
        <div
          className="animate-slide-in-down"
          role="toolbar"
          aria-label="Bulk action bar"
          style={{
            position: 'fixed',
            bottom: 'var(--space-8)',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'var(--color-bg-overlay)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-xl)',
            padding: 'var(--space-3) var(--space-5)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-4)',
            boxShadow: 'var(--shadow-lg), 0 0 40px rgba(0,0,0,0.5)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            zIndex: 'var(--z-overlay)' as unknown as number,
            whiteSpace: 'nowrap',
          }}
        >
          <span style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
            <strong style={{ color: 'var(--color-text-primary)' }}>{selectedCount}</strong>{' '}
            resume{selectedCount !== 1 ? 's' : ''} selected
          </span>

          <div style={{ width: '1px', height: '20px', background: 'var(--color-border-subtle)' }} />

          {!showDeleteConfirm ? (
            <button
              id="bulk-delete-btn"
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => setShowDeleteConfirm(true)}
              disabled={isDeleting}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6M14 11v6" />
                <path d="M9 6V4h6v2" />
              </svg>
              Delete Selected ({selectedCount})
            </button>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-error)' }}>
                This cannot be undone.
              </span>
              <button
                id="bulk-delete-confirm-btn"
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleBulkDelete}
                disabled={isDeleting}
              >
                {isDeleting ? (
                  <>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" style={{ animation: 'spin 0.8s linear infinite' }} aria-hidden="true">
                      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.2" />
                      <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                    Deleting…
                  </>
                ) : (
                  'Confirm Delete'
                )}
              </button>
              <button
                id="bulk-delete-cancel-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowDeleteConfirm(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Toast Notifications ────────────────────────────────────────── */}
      <div
        aria-live="polite"
        aria-label="Notifications"
        style={{
          position: 'fixed',
          top: 'var(--space-6)',
          right: 'var(--space-6)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-3)',
          zIndex: 'var(--z-toast)' as unknown as number,
          pointerEvents: 'none',
        }}
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className="animate-slide-in-right"
            style={{
              background: toast.type === 'success'
                ? 'rgba(34,197,94,0.1)'
                : 'rgba(248,113,113,0.1)',
              border: `1px solid ${toast.type === 'success' ? 'rgba(34,197,94,0.25)' : 'rgba(248,113,113,0.25)'}`,
              borderRadius: 'var(--radius-md)',
              padding: 'var(--space-3) var(--space-4)',
              color: toast.type === 'success' ? 'var(--color-success)' : 'var(--color-error)',
              fontSize: 'var(--text-sm)',
              fontWeight: 500,
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              maxWidth: '300px',
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-3)',
              boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
              pointerEvents: 'all',
            }}
          >
            {toast.type === 'success' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <line x1="15" y1="9" x2="9" y2="15" />
                <line x1="9" y1="9" x2="15" y2="15" />
              </svg>
            )}
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}
