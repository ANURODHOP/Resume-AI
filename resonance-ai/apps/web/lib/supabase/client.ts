'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env['NEXT_PUBLIC_SUPABASE_URL'] &&
      process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'],
  );
}

export function createClient(): SupabaseClient {
  const url = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const key = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];
  if (!url || !key) {
    throw new Error('Supabase environment variables are not configured.');
  }

  return createBrowserClient(url, key, {
    cookieOptions: {
      sameSite: 'lax',
      secure: false,
      path: '/',
    },
    cookies: {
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
      setAll(cookiesToSet: Array<{ name: string; value: string; options?: { maxAge?: number; path?: string; sameSite?: string | boolean } }>) {
        cookiesToSet.forEach(({ name, value, options = {} }) => {
          const maxAge = options.maxAge ?? 60 * 60 * 24 * 365;
          const path = options.path ?? '/';
          const sameSite = typeof options.sameSite === 'string' ? options.sameSite : 'lax';
          document.cookie = `${name}=${value}; Max-Age=${maxAge}; Path=${path}; SameSite=${sameSite}`;
        });
      },
    },
  });
}
