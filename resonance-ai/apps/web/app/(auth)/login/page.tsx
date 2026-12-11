'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { ArrowRight, CheckCircle2 } from 'lucide-react';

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
        },
      ) => string;
      reset: (widgetId: string) => void;
    };
  }
}

export default function LoginPage() {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState(false);
  const turnstileWidgetId = useRef<string | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const supabaseReady = isSupabaseConfigured();

  useEffect(() => {
    const siteKey = process.env['NEXT_PUBLIC_CF_TURNSTILE_SITE_KEY'];
    if (!siteKey || !supabaseReady) return;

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
  }, [supabaseReady]);

  function renderTurnstile(siteKey: string) {
    if (!turnstileContainerRef.current || !window.turnstile) return;
    turnstileWidgetId.current = window.turnstile.render(turnstileContainerRef.current, {
      sitekey: siteKey,
      callback: (token: string) => {
        setTurnstileToken(token);
        setTurnstileError(false);
      },
      'error-callback': () => {
        setTurnstileError(true);
        setTurnstileToken(null);
      },
      theme: 'light',
    });
  }

  async function handleGoogleSignIn() {
    if (!supabaseReady) {
      router.push('/dashboard');
      return;
    }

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
    <main className="flex min-h-screen items-center justify-center bg-[#f8fafc] p-4">
      <div className="card w-full max-w-md p-8">
        <div className="mb-6 text-center">
          <Link href="/" className="inline-flex items-center gap-2 no-underline">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#059669] text-sm font-bold text-white">
              R
            </div>
            <span className="text-lg font-bold tracking-tight text-[#0f172a]">
              Resonance<span className="text-[#059669]">AI</span>
            </span>
          </Link>
          <h1 className="mt-4 text-xl font-bold text-[#0f172a]">Sign in to your workspace</h1>
          <p className="mt-1 text-sm text-[#475569]">
            Access ML resume scoring, ATS audits, and job matching.
          </p>
        </div>

        <ul className="mb-6 space-y-2 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4 text-xs text-[#475569]">
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#059669]" />
            Explainable supervised ML compatibility scoring
          </li>
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#059669]" />
            Separate ATS readability &amp; keyword auditing
          </li>
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#059669]" />
            Live job discovery &amp; saved analysis history
          </li>
        </ul>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-xs font-medium text-[#991b1b]"
          >
            {error}
          </div>
        )}

        {supabaseReady && (
          <>
            <div id="cf-turnstile" ref={turnstileContainerRef} className="mb-4 flex justify-center" />
            {turnstileError && (
              <p className="mb-3 text-center text-xs text-[#dc2626]">
                Security challenge failed. Please refresh the page.
              </p>
            )}
          </>
        )}

        {supabaseReady ? (
          <button
            id="google-signin-btn"
            type="button"
            className="btn btn-primary btn-lg w-full"
            onClick={handleGoogleSignIn}
            disabled={isLoading}
          >
            {isLoading ? 'Signing in…' : 'Continue with Google'}
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-lg w-full"
            onClick={() => router.push('/dashboard')}
          >
            Enter Local Workspace
            <ArrowRight className="h-4 w-4" />
          </button>
        )}

        <p className="mt-5 text-center text-xs text-[#64748b]">
          <Link href="/" className="font-medium text-[#059669] hover:underline">
            Return to Home
          </Link>
        </p>
      </div>
    </main>
  );
}
