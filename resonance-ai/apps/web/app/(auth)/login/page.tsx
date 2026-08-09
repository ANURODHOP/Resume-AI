'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: string | HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          'error-callback': () => void;
          theme: string;
        }
      ) => string;
      reset: (widgetId: string) => void;
    };
  }
}

const FEATURES = [
  {
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="16" y1="13" x2="8" y2="13" />
        <line x1="16" y1="17" x2="8" y2="17" />
        <polyline points="10 9 9 9 8 9" />
      </svg>
    ),
    title: 'Resume Analysis',
    desc: 'Deep semantic parsing of your resume with structural feedback',
  },
  {
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
        <line x1="11" y1="8" x2="11" y2="14" />
        <line x1="8" y1="11" x2="14" y2="11" />
      </svg>
    ),
    title: 'Job Matching',
    desc: 'AI-powered vector similarity against 500+ curated roles',
  },
  {
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <line x1="12" y1="19" x2="12" y2="23" />
        <line x1="8" y1="23" x2="16" y2="23" />
      </svg>
    ),
    title: 'Live Interview',
    desc: 'Real-time mock interviews with AI coaching and scoring',
  },
];

export default function LoginPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState(false);
  const turnstileWidgetId = useRef<string | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const siteKey = process.env['NEXT_PUBLIC_CF_TURNSTILE_SITE_KEY'];
    if (!siteKey) return;

    const scriptId = 'cf-turnstile-script';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
      script.async = true;
      script.defer = true;
      script.onload = () => renderTurnstile(siteKey);
      document.head.appendChild(script);
    } else if (window.turnstile) {
      renderTurnstile(siteKey);
    }

    return () => {
      if (turnstileWidgetId.current && window.turnstile) {
        window.turnstile.reset(turnstileWidgetId.current);
      }
    };
  }, []);

  function renderTurnstile(siteKey: string) {
    if (!turnstileContainerRef.current || !window.turnstile) return;
    turnstileWidgetId.current = window.turnstile.render(
      turnstileContainerRef.current,
      {
        sitekey: siteKey,
        callback: (token: string) => {
          setTurnstileToken(token);
          setTurnstileError(false);
        },
        'error-callback': () => {
          setTurnstileError(true);
          setTurnstileToken(null);
        },
        theme: 'dark',
      }
    );
  }

  async function handleGoogleSignIn() {
    const siteKey = process.env['NEXT_PUBLIC_CF_TURNSTILE_SITE_KEY'];
    if (siteKey && !turnstileToken) {
      setError('Please complete the security challenge first.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const supabase = createClient();
      const redirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}/auth/callback`
          : '/auth/callback';

      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: {
            ...(turnstileToken ? { cf_turnstile_token: turnstileToken } : {}),
          },
        },
      });

      if (oauthError) {
        setError(oauthError.message);
        setIsLoading(false);
      }
    } catch {
      setError('An unexpected error occurred. Please try again.');
      setIsLoading(false);
    }
  }

  return (
    <main style={{ position: 'relative', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', padding: 'var(--space-6)' }}>
      {/* Animated background orbs */}
      <div aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none' }}>
        <div style={{
          position: 'absolute', top: '-10%', left: '20%',
          width: '600px', height: '600px',
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(124,58,237,0.18) 0%, transparent 70%)',
          animation: 'orb-float 12s ease-in-out infinite',
        }} />
        <div style={{
          position: 'absolute', bottom: '5%', right: '10%',
          width: '500px', height: '500px',
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(45,212,191,0.10) 0%, transparent 70%)',
          animation: 'orb-float-slow 18s ease-in-out infinite',
        }} />
        <div style={{
          position: 'absolute', top: '40%', left: '-5%',
          width: '400px', height: '400px',
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(124,58,237,0.08) 0%, transparent 70%)',
          animation: 'orb-float 20s ease-in-out infinite reverse',
        }} />
      </div>

      {/* Login card */}
      <div
        className="glass-card animate-fade-in"
        style={{ position: 'relative', zIndex: 1, width: '100%', maxWidth: '480px', padding: 'var(--space-10)' }}
      >
        {/* Logo */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 'var(--space-8)' }}>
          <div style={{ marginBottom: 'var(--space-4)' }}>
            <svg width="52" height="52" viewBox="0 0 52 52" fill="none" aria-label="Resonance AI logo">
              <defs>
                <linearGradient id="logo-grad" x1="0" y1="0" x2="52" y2="52" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#a78bfa" />
                  <stop offset="100%" stopColor="#2dd4bf" />
                </linearGradient>
              </defs>
              <rect width="52" height="52" rx="14" fill="url(#logo-grad)" opacity="0.15" />
              <rect width="52" height="52" rx="14" fill="none" stroke="url(#logo-grad)" strokeWidth="1.5" />
              <circle cx="26" cy="26" r="10" stroke="url(#logo-grad)" strokeWidth="2" fill="none" />
              <circle cx="26" cy="26" r="5" fill="url(#logo-grad)" />
              <path d="M26 10 L26 16 M26 36 L26 42 M10 26 L16 26 M36 26 L42 26" stroke="url(#logo-grad)" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </div>
          <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, marginBottom: 'var(--space-1)', letterSpacing: '-0.03em' }}>
            <span className="text-gradient">Resonance AI</span>
          </h1>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', textAlign: 'center' }}>
            Your AI Career Co-Pilot
          </p>
        </div>

        {/* Feature pills */}
        <div style={{ display: 'flex', gap: 'var(--space-2)', marginBottom: 'var(--space-8)', flexWrap: 'wrap', justifyContent: 'center' }}>
          {FEATURES.map((f) => (
            <div
              key={f.title}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 'var(--space-2)',
                padding: 'var(--space-3) var(--space-4)',
                borderRadius: 'var(--radius-md)',
                background: 'rgba(124,58,237,0.08)',
                border: '1px solid var(--color-border-subtle)',
                flex: '1',
                minWidth: '110px',
                textAlign: 'center',
              }}
            >
              <span style={{ color: 'var(--color-accent-electric)' }}>{f.icon}</span>
              <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--color-text-primary)' }}>{f.title}</span>
              <span style={{ fontSize: '10px', color: 'var(--color-text-muted)', lineHeight: 1.4 }}>{f.desc}</span>
            </div>
          ))}
        </div>

        {/* Error */}
        {error && (
          <div
            role="alert"
            style={{
              padding: 'var(--space-3) var(--space-4)',
              background: 'rgba(239,68,68,0.1)',
              border: '1px solid rgba(239,68,68,0.25)',
              borderRadius: 'var(--radius-md)',
              color: '#ef4444',
              fontSize: 'var(--text-sm)',
              marginBottom: 'var(--space-4)',
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" />
            </svg>
            {error}
          </div>
        )}

        {/* Turnstile */}
        <div
          id="cf-turnstile"
          ref={turnstileContainerRef}
          style={{ marginBottom: 'var(--space-4)', display: 'flex', justifyContent: 'center' }}
        />
        {turnstileError && (
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-error)', textAlign: 'center', marginBottom: 'var(--space-3)' }}>
            Security challenge failed. Please refresh the page.
          </p>
        )}

        {/* Google Sign-In */}
        <button
          id="google-signin-btn"
          type="button"
          className="btn btn-lg"
          onClick={handleGoogleSignIn}
          disabled={isLoading}
          aria-label="Sign in with Google"
          style={{
            width: '100%',
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid var(--color-border-subtle)',
            color: 'var(--color-text-primary)',
            fontSize: 'var(--text-sm)',
            fontWeight: 600,
            marginBottom: 'var(--space-3)',
            gap: 'var(--space-3)',
          }}
        >
          {isLoading ? (
            <>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" style={{ animation: 'spin 0.8s linear infinite' }} aria-hidden="true">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.2" />
                <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              Signing you in…
            </>
          ) : (
            <>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
              </svg>
              Continue with Google
            </>
          )}
        </button>

        <p style={{ textAlign: 'center', fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
          By continuing, you agree to our{' '}
          <a href="/terms" style={{ color: 'var(--color-accent-electric)' }}>Terms of Service</a>{' '}
          and{' '}
          <a href="/privacy" style={{ color: 'var(--color-accent-electric)' }}>Privacy Policy</a>
        </p>
      </div>
    </main>
  );
}
