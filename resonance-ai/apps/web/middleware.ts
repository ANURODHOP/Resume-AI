import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

// ─── Onboarding Gate ───────────────────────────────────────────────────────────
// Paths that authenticated but non-onboarded users CAN access.
// Everything else under /dashboard will be gated.
const ONBOARDING_EXEMPT = new Set(['/onboarding', '/login', '/auth']);

/**
 * Checks whether the current user has completed onboarding by calling the
 * Node.js API profile endpoint. We do this server-side in middleware so the
 * check is transparent to the page components.
 *
 * Returns true if the user has a profile with onboarded_at set.
 * Returns false on any error (fail-open: don't block users due to API issues).
 */
async function hasCompletedOnboarding(accessToken: string): Promise<boolean> {
  const apiBase = process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000';
  try {
    const res = await fetch(`${apiBase}/api/v1/user/profile`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      // Short timeout — this is a hot path; fail-open quickly
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as {
      success: boolean;
      data?: { profile: { onboarded_at: string | null } | null };
    };
    return !!json.data?.profile?.onboarded_at;
  } catch {
    // API unreachable or timeout — fail-open to avoid blocking login
    return true;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ─── Skip auth callback routes entirely ───────────────────────────────────
  // The /auth/callback route handles PKCE code exchange itself. If middleware
  // calls supabase.auth.getUser() here, its setAll() mutates request.cookies
  // and wipes the sb-*-code-verifier cookie before the route handler can use it.
  if (pathname.startsWith('/auth')) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env['NEXT_PUBLIC_SUPABASE_URL']!,
    process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY']!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const {
    data: { session },
  } = await supabase.auth.getSession();

  // ─── Unauthenticated guards ────────────────────────────────────────────────
  // Block unauthenticated access to dashboard routes
  if (!user && pathname.startsWith('/dashboard')) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // Block unauthenticated access to onboarding (can't onboard without auth)
  if (!user && pathname === '/onboarding') {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // ─── Authenticated shortcuts ───────────────────────────────────────────────
  // Authenticated users on login → send to dashboard
  if (user && pathname === '/login') {
    return NextResponse.redirect(new URL('/dashboard/upload', request.url));
  }

  // ─── Onboarding gate (dashboard routes only) ───────────────────────────────
  // If the user is authenticated and visiting /dashboard/*, check whether they
  // have completed onboarding. If not, redirect them to /onboarding first.
  if (user && pathname.startsWith('/dashboard')) {
    const exempt = [...ONBOARDING_EXEMPT].some((p) => pathname.startsWith(p));
    if (!exempt) {
      const accessToken = session?.access_token;
      if (accessToken) {
        const onboarded = await hasCompletedOnboarding(accessToken);
        if (!onboarded) {
          return NextResponse.redirect(new URL('/onboarding', request.url));
        }
      }
    }
  }

  // ─── Already onboarded users visiting /onboarding → send to dashboard ──────
  if (user && pathname === '/onboarding') {
    const accessToken = session?.access_token;
    if (accessToken) {
      const onboarded = await hasCompletedOnboarding(accessToken);
      if (onboarded) {
        return NextResponse.redirect(new URL('/dashboard/upload', request.url));
      }
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
