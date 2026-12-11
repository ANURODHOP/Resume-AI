'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import type { User } from '@supabase/supabase-js';
import {
  Briefcase,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/dashboard/upload', label: 'Analyze & Resumes', icon: FileText, exact: false },
  { href: '/dashboard/matches', label: 'Job Discovery', icon: Briefcase, exact: false },
  { href: '/dashboard/history', label: 'Analysis History', icon: History, exact: false },
  { href: '/dashboard/rewrite', label: 'Bullet Editor', icon: Sparkles, exact: false },
  { href: '/dashboard/interview', label: 'Mock Interview', icon: Mic, exact: false },
  { href: '/dashboard/settings', label: 'Profile & Settings', icon: Settings, exact: false },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [isLocalWorkspace, setIsLocalWorkspace] = useState(false);
  const [isLoadingUser, setIsLoadingUser] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const loadUser = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setIsLocalWorkspace(true);
      setIsLoadingUser(false);
      return;
    }
    const supabase = createClient();
    const {
      data: { user: currentUser },
    } = await supabase.auth.getUser();
    if (!currentUser) {
      router.replace('/login');
      return;
    }
    setUser(currentUser);
    setIsLoadingUser(false);
  }, [router]);

  useEffect(() => {
    void loadUser();
  }, [loadUser]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.replace('/login');
    } else {
      router.replace('/');
    }
  };

  const displayName =
    (user?.user_metadata?.['full_name'] as string | undefined) ??
    (isLocalWorkspace ? 'Local Workspace' : 'Candidate');
  const displayEmail = user?.email ?? (isLocalWorkspace ? 'local-ml-mode' : '');
  const initials = displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  if (isLoadingUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f8fafc]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#e2e8f0] border-t-[#059669]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] text-[#0f172a]">
      {/* ── Desktop Sidebar ──────────────────────────────────────────────── */}
      <aside
        aria-label="Primary navigation"
        className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col border-r border-[#e2e8f0] bg-white lg:flex"
      >
        <div className="flex h-16 items-center justify-between border-b border-[#e2e8f0] px-5">
          <Link href="/" className="flex items-center gap-2.5 no-underline">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#059669] text-sm font-bold text-white">
              R
            </div>
            <span className="text-base font-bold tracking-tight text-[#0f172a]">
              Resonance<span className="text-[#059669]">AI</span>
            </span>
          </Link>
        </div>

        <nav className="flex flex-1 flex-col gap-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-link ${isActive ? 'active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[#e2e8f0] p-4">
          <div className="mb-3 flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#a7f3d0] bg-[#ecfdf5] text-xs font-bold text-[#065f46]">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-[#0f172a]">{displayName}</div>
              <div className="truncate text-[11px] text-[#64748b]">{displayEmail}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
            className="btn btn-secondary btn-sm w-full justify-center"
          >
            <LogOut className="h-3.5 w-3.5" />
            {isLocalWorkspace ? 'Exit Workspace' : 'Sign Out'}
          </button>
        </div>
      </aside>

      {/* ── Mobile Header ────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#e2e8f0] bg-white px-4 lg:hidden">
        <Link href="/" className="flex items-center gap-2 no-underline">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#059669] text-xs font-bold text-white">
            R
          </div>
          <span className="text-sm font-bold text-[#0f172a]">
            Resonance<span className="text-[#059669]">AI</span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-label="Toggle navigation menu"
          className="rounded-md border border-[#e2e8f0] p-1.5 text-[#475569]"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {mobileMenuOpen && (
        <div className="fixed inset-x-0 top-14 z-30 border-b border-[#e2e8f0] bg-white p-3 shadow-md lg:hidden">
          <nav className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = item.exact
                ? pathname === item.href
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`nav-link ${isActive ? 'active' : ''}`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      )}

      {/* ── Main Content ─────────────────────────────────────────────────── */}
      <main className="lg:pl-60">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
