'use client';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useState } from 'react';

export function DeleteResumeButton({ resumeId, storagePath }: { resumeId: string; storagePath: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleDelete() {
    if (!confirm('Delete this resume and all its matches? This cannot be undone.')) return;
    setLoading(true);
    const supabase = createClient();
    // Delete from storage
    await supabase.storage.from('resumes').remove([storagePath]);
    // Delete DB record (cascades to matches)
    await supabase.from('resumes').delete().eq('id', resumeId);
    router.push('/dashboard/upload');
  }

  return (
    <button
      id="delete-resume-btn"
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={handleDelete}
      disabled={loading}
      style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)' }}
      aria-label="Delete this resume"
    >
      {loading ? '...' : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          <path d="M10 11v6" />
          <path d="M14 11v6" />
          <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
        </svg>
      )}
      Delete Resume
    </button>
  );
}
