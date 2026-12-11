'use client';

import { useCallback, useEffect, useState } from 'react';
import { getUserProfile, updateUserProfile } from '@/lib/api';
import { COUNTRIES } from '@/lib/countries';
import { CheckCircle2, Loader2 } from 'lucide-react';

export default function SettingsPage() {
  const [fullName, setFullName] = useState('');
  const [country, setCountry] = useState('US');
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const loadProfile = useCallback(async () => {
    try {
      const { profile } = await getUserProfile();
      if (profile) {
        setFullName(profile.full_name ?? '');
        setCountry(profile.country ?? 'US');
        const p = profile as unknown as { email?: string };
        setEmail(p.email ?? '');
      }
    } catch {
      // Non-blocking
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() && !country) return;
    setSaveState('saving');
    setErrorMessage('');
    try {
      await updateUserProfile({
        fullName: fullName.trim() || undefined,
        country: country || undefined,
      });
      setSaveState('success');
      setTimeout(() => setSaveState('idle'), 3000);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update profile.');
      setSaveState('error');
    }
  };

  if (isLoading) {
    return <div className="h-48 max-w-lg animate-pulse rounded-xl bg-[#e2e8f0]" />;
  }

  return (
    <div className="max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f172a]">Profile &amp; Settings</h1>
        <p className="mt-1 text-sm text-[#475569]">
          Manage your account details and preferred job market country.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="card space-y-5 p-6">
        {email && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#475569]">
              Account Email
            </label>
            <input type="text" className="input bg-[#f8fafc] text-[#64748b]" value={email} disabled />
          </div>
        )}

        <div>
          <label htmlFor="settings-name" className="mb-1.5 block text-xs font-semibold text-[#0f172a]">
            Full Name
          </label>
          <input
            id="settings-name"
            type="text"
            className="input"
            placeholder="Alex Johnson"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            disabled={saveState === 'saving'}
          />
        </div>

        <div>
          <label htmlFor="settings-country" className="mb-1.5 block text-xs font-semibold text-[#0f172a]">
            Preferred Country / Market
          </label>
          <select
            id="settings-country"
            className="select"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            disabled={saveState === 'saving'}
          >
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.flag} {c.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={saveState === 'saving'}
          className="btn btn-primary w-full"
        >
          {saveState === 'saving' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving…
            </>
          ) : (
            'Save Changes'
          )}
        </button>

        {saveState === 'success' && (
          <div className="flex items-center gap-2 rounded-lg border border-[#a7f3d0] bg-[#ecfdf5] px-3.5 py-2.5 text-xs font-medium text-[#065f46]">
            <CheckCircle2 className="h-4 w-4" />
            Profile updated successfully.
          </div>
        )}

        {saveState === 'error' && (
          <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-xs font-medium text-[#991b1b]">
            {errorMessage}
          </div>
        )}
      </form>
    </div>
  );
}
