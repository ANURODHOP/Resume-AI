'use client';

/**
 * lib/stores/useOnboardingStore.ts
 *
 * Zustand state machine for the multi-step onboarding wizard.
 *
 * Step 1: Collect fullName + country
 * Step 2: Drag-and-drop file upload (PDF/DOCX, ≤5MB, max 5 files)
 *
 * The store is intentionally flat — no nested state — to keep devtools
 * snapshots readable and avoid stale-closure bugs in event handlers.
 */

import { create } from 'zustand';

// ─── Validation Constants ─────────────────────────────────────────────────────
export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_FILES = 5;

export type FileValidationError = {
  fileName: string;
  reason: string;
};

// ─── Store Shape ──────────────────────────────────────────────────────────────
type OnboardingState = {
  // Wizard navigation
  step: 1 | 2;

  // Step 1 fields
  fullName: string;
  country: string;

  // Step 2 fields
  files: File[];
  fileErrors: FileValidationError[];

  // Async states
  isSubmittingProfile: boolean;
  isUploadingFiles: boolean;
  submitError: string | null;
};

type OnboardingActions = {
  setStep: (step: 1 | 2) => void;
  setFullName: (name: string) => void;
  setCountry: (country: string) => void;
  addFiles: (incoming: File[]) => FileValidationError[];
  removeFile: (index: number) => void;
  setIsSubmittingProfile: (v: boolean) => void;
  setIsUploadingFiles: (v: boolean) => void;
  setSubmitError: (err: string | null) => void;
  reset: () => void;
};

// ─── Initial State ────────────────────────────────────────────────────────────
const initialState: OnboardingState = {
  step: 1,
  fullName: '',
  country: '',
  files: [],
  fileErrors: [],
  isSubmittingProfile: false,
  isUploadingFiles: false,
  submitError: null,
};

// ─── Store ────────────────────────────────────────────────────────────────────
export const useOnboardingStore = create<OnboardingState & OnboardingActions>()((set, get) => ({
  ...initialState,

  setStep: (step) => set({ step }),
  setFullName: (fullName) => set({ fullName }),
  setCountry: (country) => set({ country }),

  /**
   * Validate and add files to the store.
   * Returns an array of validation errors for immediate UI feedback.
   * Valid files are added; invalid files are rejected with a reason.
   */
  addFiles: (incoming: File[]) => {
    const errors: FileValidationError[] = [];
    const current = get().files;
    const valid: File[] = [];

    for (const file of incoming) {
      // Mime type check
      if (!ALLOWED_MIME_TYPES.includes(file.type)) {
        errors.push({ fileName: file.name, reason: 'Only PDF and DOCX files are allowed.' });
        continue;
      }
      // Size check
      if (file.size > MAX_FILE_SIZE_BYTES) {
        errors.push({ fileName: file.name, reason: `File exceeds the 5 MB size limit.` });
        continue;
      }
      // Duplicate check
      if (current.some((f) => f.name === file.name && f.size === file.size)) {
        errors.push({ fileName: file.name, reason: 'Duplicate file — already added.' });
        continue;
      }
      valid.push(file);
    }

    // Cap at MAX_FILES
    const combined = [...current, ...valid];
    const capped = combined.slice(0, MAX_FILES);

    if (combined.length > MAX_FILES) {
      const dropped = combined.length - MAX_FILES;
      errors.push({
        fileName: '(multiple)',
        reason: `${dropped} file(s) dropped — maximum of ${MAX_FILES} resumes allowed.`,
      });
    }

    set({ files: capped, fileErrors: errors });
    return errors;
  },

  removeFile: (index: number) =>
    set((state) => ({ files: state.files.filter((_, i) => i !== index) })),

  setIsSubmittingProfile: (isSubmittingProfile) => set({ isSubmittingProfile }),
  setIsUploadingFiles: (isUploadingFiles) => set({ isUploadingFiles }),
  setSubmitError: (submitError) => set({ submitError }),

  reset: () => set(initialState),
}));
