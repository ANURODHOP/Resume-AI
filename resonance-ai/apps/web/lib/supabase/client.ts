'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Creates a Supabase browser client with explicit cookie-based storage.
 *
 * This is CRITICAL for the PKCE OAuth flow in Next.js. By default,
 * createBrowserClient uses localStorage which is not readable by the
 * server-side Route Handler that does exchangeCodeForSession(). By
 * storing auth state in cookies instead, the server can read the PKCE
 * code verifier cookie when the OAuth callback arrives.
 */
export function createClient(): SupabaseClient {
  return createBrowserClient(
    process.env['NEXT_PUBLIC_SUPABASE_URL']!,
    process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY']!,
    {
      cookieOptions: {
        // Ensure cookies are sent on the OAuth redirect back from Supabase
        sameSite: 'lax',
        secure: false, // false for http://localhost
        path: '/',
      },
      cookies: {
        /**
         * getAll — called by supabase-js to read auth state (e.g. code verifier).
         * Parses document.cookie into an array of {name, value} pairs.
         */
        getAll() {
          const pairs = document.cookie.split(';');
          return pairs
            .map((pair) => {
              const [name, ...rest] = pair.trim().split('=');
              return {
                name: (name ?? '').trim(),
                value: rest.join('=').trim(),
              };
            })
            .filter((c) => c.name !== '');
        },

        /**
         * setAll — called by supabase-js to write auth state.
         * Sets each cookie via document.cookie with a 1-year expiry.
         * The PKCE code verifier will be set here before the OAuth redirect.
         */
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options = {} }) => {
            const maxAge = options.maxAge ?? 60 * 60 * 24 * 365;
            const path = options.path ?? '/';
            const sameSite = options.sameSite ?? 'lax';
            document.cookie = `${name}=${value}; Max-Age=${maxAge}; Path=${path}; SameSite=${sameSite}`;
          });
        },
      },
    }
  );
}
