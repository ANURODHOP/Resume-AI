'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getUserProfile, updateUserProfile } from '@/lib/api';
import { COUNTRIES } from '@/lib/countries';

type SaveState = 'idle' | 'saving' | 'success' | 'error';

export default function SettingsPage() {
  const [fullName, setFullName] = useState('');
  const [country, setCountry] = useState('');
  const [countrySearch, setCountrySearch] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [isLoading, setIsLoading] = useState(true);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const countryInputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);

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
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', fn);
    return () => document.removeEventListener('mousedown', fn);
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const { profile } = await getUserProfile();
      if (profile) {
        setFullName(profile.full_name ?? '');
        setCountry(profile.country ?? '');
      }
    } catch {
      // Profile fetch failure is non-blocking — form starts empty
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { loadProfile(); }, [loadProfile]);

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
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save changes.');
      setSaveState('error');
    }
  };

  const displayValue = isDropdownOpen
    ? countrySearch
    : selectedCountry
    ? `${selectedCountry.flag}  ${selectedCountry.name}`
    : '';

  if (isLoading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '300px' }}>
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" style={{ animation: 'spin 0.8s linear infinite' }}>
          <circle cx="12" cy="12" r="10" stroke="var(--color-accent-primary)" strokeWidth="2" opacity="0.2" />
          <path d="M12 2a10 10 0 0 1 10 10" stroke="var(--color-accent-primary)" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: `
        .settings-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 20px; }
        .settings-label { font-size: 13px; font-weight: 600; color: var(--color-text-secondary); }
        .settings-input {
          width: 100%; padding: 10px 14px;
          background: rgba(255,255,255,0.04);
          border: 1px solid var(--color-border);
          border-radius: 9px;
          color: var(--color-text-primary);
          font-size: 14px;
          font-family: var(--font-sans);
          outline: none;
          transition: border-color 0.15s;
          box-sizing: border-box;
        }
        .settings-input:focus { border-color: var(--color-accent-electric); }
        .settings-input::placeholder { color: var(--color-text-muted); }
        .settings-country-wrap { position: relative; }
        .settings-caret {
          position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
          color: var(--color-text-muted); pointer-events: none; transition: transform 0.15s;
        }
        .settings-caret.open { transform: translateY(-50%) rotate(180deg); }
        .settings-dropdown {
          position: absolute; top: calc(100% + 6px); left: 0; right: 0;
          background: #0f0f1f;
          border: 1px solid var(--color-border);
          border-radius: 10px;
          max-height: 220px; overflow-y: auto;
          z-index: 50;
          box-shadow: 0 8px 32px rgba(0,0,0,0.5);
          padding: 4px;
          list-style: none; margin: 0;
        }
        .settings-dropdown li {
          padding: 8px 10px;
          border-radius: 7px;
          font-size: 13.5px;
          cursor: pointer;
          color: var(--color-text-secondary);
          display: flex; align-items: center; gap: 8px;
        }
        .settings-dropdown li[aria-selected="true"],
        .settings-dropdown li.highlighted {
          background: rgba(139,92,246,0.15);
          color: var(--color-text-primary);
        }
        .settings-save-btn {
          width: 100%; padding: 11px 20px;
          background: var(--color-accent-electric);
          border: none; border-radius: 9px;
          color: #fff; font-size: 14px; font-weight: 700;
          font-family: var(--font-sans); cursor: pointer;
          display: flex; align-items: center; justify-content: center; gap: 8px;
          transition: opacity 0.15s, transform 0.15s;
          box-shadow: 0 0 20px rgba(139,92,246,0.3);
        }
        .settings-save-btn:hover:not(:disabled) { opacity: 0.88; transform: translateY(-1px); }
        .settings-save-btn:disabled { opacity: 0.4; cursor: not-allowed; transform: none; }
        .settings-feedback {
          margin-top: 14px; padding: 10px 14px; border-radius: 8px;
          font-size: 13px; font-weight: 500;
        }
        .settings-feedback.success { background: rgba(52,211,153,0.1); border: 1px solid rgba(52,211,153,0.25); color: #34d399; }
        .settings-feedback.error   { background: rgba(239,68,68,0.1);  border: 1px solid rgba(239,68,68,0.25);  color: #f87171; }
        @keyframes spin { to { transform: rotate(360deg); } }
      `}} />

      <div style={{ maxWidth: '540px' }}>
        <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 700, marginBottom: '4px', letterSpacing: '-0.03em' }}>
          Profile Settings
        </h1>
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', marginBottom: '32px' }}>
          Update your name and location to improve job match accuracy.
        </p>

        <div style={{
          background: 'var(--color-bg-glass)',
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          border: '1px solid var(--color-border)',
          borderRadius: '16px',
          padding: '28px',
        }}>
          <form onSubmit={handleSubmit} noValidate>
            {/* Full name */}
            <div className="settings-field">
              <label htmlFor="settings-name" className="settings-label">Full name</label>
              <input
                id="settings-name"
                type="text"
                className="settings-input"
                placeholder="Alex Johnson"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                autoComplete="name"
                disabled={saveState === 'saving'}
              />
            </div>

            {/* Country */}
            <div className="settings-field">
              <label htmlFor="settings-country" className="settings-label">
                Country
                <span style={{ fontWeight: 400, color: 'var(--color-text-muted)', fontSize: '11px', marginLeft: '8px' }}>↑↓ to navigate</span>
              </label>
              <div className="settings-country-wrap" ref={dropdownRef}>
                <input
                  id="settings-country"
                  ref={countryInputRef}
                  type="text"
                  className="settings-input"
                  placeholder="Search countries…"
                  value={displayValue}
                  onChange={(e) => { setCountrySearch(e.target.value); setIsDropdownOpen(true); }}
                  onFocus={() => { setCountrySearch(''); setIsDropdownOpen(true); }}
                  onKeyDown={handleCountryKeyDown}
                  autoComplete="off"
                  role="combobox"
                  aria-haspopup="listbox"
                  aria-expanded={isDropdownOpen}
                  aria-controls="settings-country-list"
                  aria-activedescendant={
                    isDropdownOpen && filteredCountries[highlightedIndex]
                      ? `settings-opt-${filteredCountries[highlightedIndex]!.code}`
                      : undefined
                  }
                  disabled={saveState === 'saving'}
                  style={{ paddingRight: '36px', cursor: 'default' }}
                />
                <svg
                  className={`settings-caret${isDropdownOpen ? ' open' : ''}`}
                  width="12" height="12" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>

                {isDropdownOpen && (
                  <ul
                    id="settings-country-list"
                    ref={listboxRef}
                    role="listbox"
                    aria-label="Countries"
                    className="settings-dropdown"
                  >
                    {filteredCountries.length === 0 ? (
                      <li style={{ color: 'var(--color-text-muted)', cursor: 'default' }}>No results</li>
                    ) : (
                      filteredCountries.map((c, i) => (
                        <li
                          key={c.code}
                          id={`settings-opt-${c.code}`}
                          role="option"
                          aria-selected={c.code === country}
                          className={i === highlightedIndex ? 'highlighted' : ''}
                          onMouseEnter={() => setHighlightedIndex(i)}
                          onClick={() => selectCountry(c.code)}
                        >
                          <span>{c.flag}</span>
                          <span>{c.name}</span>
                          <span style={{ marginLeft: 'auto', fontSize: '11px', color: 'var(--color-text-muted)' }}>{c.code}</span>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </div>
            </div>

            <button
              type="submit"
              className="settings-save-btn"
              disabled={saveState === 'saving' || (!fullName.trim() && !country)}
            >
              {saveState === 'saving' ? (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" style={{ animation: 'spin 0.8s linear infinite' }}>
                    <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.25" />
                    <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  Saving…
                </>
              ) : 'Save Changes'}
            </button>

            {saveState === 'success' && (
              <div className="settings-feedback success">
                Profile updated successfully.
              </div>
            )}
            {saveState === 'error' && (
              <div className="settings-feedback error">
                {errorMessage || 'Something went wrong. Please try again.'}
              </div>
            )}
          </form>
        </div>
      </div>
    </>
  );
}
