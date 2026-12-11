import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const next = requestUrl.searchParams.get('next') ?? '/dashboard/upload';
  const origin = requestUrl.origin;

  if (!code) {
    console.error('[auth/callback] No code param received — OAuth flow incomplete');
    return NextResponse.redirect(new URL('/login?error=no_code', origin));
  }

  // Create a Supabase client that can set cookies on the response.
  // We use createServerClient directly here (not our wrapper) so we have
  // full control over the cookie jar — critical for PKCE code exchange.
  const cookieStore = await cookies();

  const supabase = createServerClient(
    process.env['NEXT_PUBLIC_SUPABASE_URL']!,
    process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY']!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>) => {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options as Parameters<typeof cookieStore.set>[2]);
          });
        },
      },
    }
  );

  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    // Log the full error server-side for debugging, but don't expose to client
    console.error('[auth/callback] exchangeCodeForSession failed:', error.message, error.status);
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error.message)}`, origin));
  }

  // Session established — redirect to dashboard (or wherever next points)
  return NextResponse.redirect(new URL(next, origin));
}
