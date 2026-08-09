'use client';

// This route was superseded by /interview/report/[sessionId].
// Redirect any legacy links automatically.
import { use, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Spinner } from '@/components/ui/Spinner';

export default function LegacyReportRedirect({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = use(params);
  const router = useRouter();

  useEffect(() => {
    if (sessionId) {
      router.replace(`/interview/report/${sessionId}`);
    }
  }, [sessionId, router]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '400px', gap: 'var(--space-4)' }}>
      <Spinner size={32} />
      <p style={{ color: 'var(--color-text-muted)' }}>Redirecting to report…</p>
    </div>
  );
}
