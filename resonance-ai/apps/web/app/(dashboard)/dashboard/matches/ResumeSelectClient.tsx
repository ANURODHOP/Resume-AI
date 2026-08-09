'use client';

export function ResumeSelectClient({
  resumes,
  selectedResumeId,
}: {
  resumes: { id: string; file_name: string; is_primary?: boolean }[];
  selectedResumeId: string | null;
}) {
  return (
    <select
      id="resume-select"
      name="resumeId"
      className="select"
      defaultValue={selectedResumeId ?? ''}
      style={{ minWidth: '220px' }}
      onChange={(e) => {
        const url = new URL(window.location.href);
        url.searchParams.set('resumeId', e.target.value);
        window.location.href = url.toString();
      }}
    >
      {resumes.map((r) => (
        <option key={r.id} value={r.id}>
          {r.is_primary ? '★ ' : ''}{r.file_name}
        </option>
      ))}
    </select>
  );
}
