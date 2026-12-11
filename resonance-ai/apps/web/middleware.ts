import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

const ONBOARDING_EXEMPT = new Set(['/onboarding', '/login', '/auth']);

async function hasCompletedOnboarding(accessToken: string): Promise<boolean> {
  const apiBase = process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000';
  try {
    const res = await fetch(`${apiBase}/api/v1/user/profile`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as {
      success: boolean;
      data?: { profile: { onboarded_at: string | null } | null };
    };
    return !!json.data?.profile?.onboarded_at;
  } catch {
    return true;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith('/auth')) {
    return NextResponse.next({ request });
  }

  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const supabaseKey = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];

  if (!supabaseUrl || !supabaseKey) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (
        cookiesToSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>,
      ) => {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(
            name,
            value,
            options as Parameters<typeof supabaseResponse.cookies.set>[2],
          ),
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!user && pathname.startsWith('/dashboard')) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  if (!user && pathname === '/onboarding') {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  if (user && pathname === '/login') {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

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

  if (user && pathname === '/onboarding') {
    const accessToken = session?.access_token;
    if (accessToken) {
      const onboarded = await hasCompletedOnboarding(accessToken);
      if (onboarded) {
        return NextResponse.redirect(new URL('/dashboard', request.url));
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
