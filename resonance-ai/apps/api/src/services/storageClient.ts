/**
 * services/storageClient.ts
 *
 * Thin wrapper around the Supabase Storage API for resume file operations.
 *
 * Responsibilities:
 *   - Upload a file buffer to the 'resumes' bucket under a user-namespaced path
 *   - Delete a file from storage (best-effort — logs but does not throw on failure)
 *   - Return structured results so callers have full path + URL metadata
 *
 * Bucket naming convention:
 *   resumes/{userId}/{uuidv4}-{sanitisedFileName}
 *
 * This structure provides:
 *   - Per-user isolation (no accidental cross-user reads)
 *   - Collision-free filenames even if the same filename is uploaded twice
 *   - Predictable path format for the parser service to download from
 */

import { v4 as uuidv4 } from 'uuid';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { logger } from '../lib/logger.js';
import { deleteLocalUpload, isLocalMode, saveLocalUpload } from '../lib/localStore.js';

/** The Supabase Storage bucket that holds all resume files. */
const BUCKET = 'resumes';

export type UploadResult = {
  storagePath: string;   // e.g. "550e8400.../resumes/abc123-resume.pdf"
  publicUrl: string;     // Supabase public URL (or signed URL if bucket is private)
  fileName: string;      // Original sanitised filename
  fileSizeBytes: number;
};

/**
 * Sanitise a filename: strip dangerous characters, collapse spaces.
 * Preserves the file extension.
 */
function sanitiseFileName(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9.\-_]/g, '_')  // replace unsafe chars
    .replace(/_{2,}/g, '_')              // collapse consecutive underscores
    .toLowerCase()
    .slice(0, 200);                      // hard cap to avoid excessively long paths
}

/**
 * Upload a single file buffer to Supabase Storage.
 *
 * @param buffer        - File content as a Buffer (from multer memoryStorage)
 * @param originalName  - Original filename from the upload (will be sanitised)
 * @param mimeType      - MIME type string (e.g. 'application/pdf')
 * @param userId        - Authenticated user's UUID (used for path namespacing)
 * @param fileSizeBytes - File size in bytes (for DB record)
 */
export async function uploadFileToStorage(
  buffer: Buffer,
  originalName: string,
  mimeType: string,
  userId: string,
  fileSizeBytes: number,
): Promise<UploadResult> {
  const safeName = sanitiseFileName(originalName);
  const storagePath = `${userId}/${uuidv4()}-${safeName}`;

  if (isLocalMode()) {
    saveLocalUpload(storagePath, buffer);
    return {
      storagePath,
      publicUrl: `/local-uploads/${storagePath}`,
      fileName: safeName,
      fileSizeBytes,
    };
  }

  const supabase = getSupabaseAdmin();

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(storagePath, buffer, {
      contentType: mimeType,
      upsert: false,   // never silently overwrite — uuid prefix guarantees uniqueness
    });

  if (uploadError) {
    logger.error({ uploadError, storagePath }, 'Supabase Storage upload failed');
    throw new Error(`Storage upload failed: ${uploadError.message}`);
  }

  // Retrieve the public URL.
  // If your bucket is private, switch this to createSignedUrl() with a long TTL
  // and store the path; regenerate signed URLs at read time.
  const { data: urlData } = supabase.storage
    .from(BUCKET)
    .getPublicUrl(storagePath);

  return {
    storagePath,
    publicUrl: urlData.publicUrl,
    fileName: safeName,
    fileSizeBytes,
  };
}

/**
 * Delete a file from Supabase Storage.
 *
 * This is best-effort: if deletion fails (e.g. file already gone), we log
 * the error and continue.  The caller's DB cleanup should still proceed so
 * we don't leave orphaned DB records pointing to missing files.
 *
 * @param storagePath - The full path within the bucket (not the full URL)
 */
export async function deleteFileFromStorage(storagePath: string): Promise<void> {
  if (isLocalMode()) {
    deleteLocalUpload(storagePath);
    return;
  }

  const supabase = getSupabaseAdmin();

  const { error } = await supabase.storage.from(BUCKET).remove([storagePath]);

  if (error) {
    // Non-fatal — the DB row will still be deleted; the orphaned storage
    // object can be cleaned up by a periodic storage audit job.
    logger.error({ error, storagePath }, 'Storage deletion failed (non-fatal) — continuing with DB cleanup');
  } else {
    logger.info({ storagePath }, 'Storage object deleted successfully');
  }
}
