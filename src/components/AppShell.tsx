import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { getRoleLabel } from '../lib/roles';

interface AppShellProps {
  children: ReactNode;
}

const NAV_ITEMS = [
  { label: 'Overview', to: '/' },
  { label: 'Restaurant', to: '/restaurant' },
  { label: 'Admin', to: '/admin' },
];

export function AppShell({ children }: AppShellProps) {
  const location = useLocation();
  const { user, authReady, authBusy, claims, signOut, refreshToken } = useAuth();

  const isNavActive = (to: string) => {
    if (to === '/') return location.pathname === '/' || location.pathname.startsWith('/customer');
    return location.pathname === to;
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-6">
          <Link
            to="/"
            className="font-display text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            OrderPlatform
          </Link>

          <nav
            aria-label="Primary"
            className="hidden items-center gap-6 text-sm font-medium md:flex"
          >
            {NAV_ITEMS.map((item) => {
              const active = isNavActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-teal-700 underline underline-offset-8 decoration-2'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {!authReady ? (
              <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                Checking session...
              </span>
            ) : user ? (
              <>
                <Link
                  to="/signin"
                  title={`Account: ${user.email || user.uid} (${getRoleLabel(claims)})`}
                  className="hidden rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-700 transition-colors hover:bg-slate-100 sm:inline-flex whitespace-nowrap shrink-0"
                >
                  {getRoleLabel(claims)}
                </Link>
                <button
                  type="button"
                  onClick={() => void refreshToken()}
                  disabled={authBusy}
                  title="Testing affordance (M2): force-refresh Firebase ID token claims"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Refresh token</span>
                </button>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  disabled={authBusy}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {authBusy ? 'Signing out...' : 'Sign out'}
                </button>
              </>
            ) : (
              <Link
                to="/signin"
                className="rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-12">{children}</main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-6 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>Restaurant Ordering Platform · Milestone M2 · Firebase Spark</p>
          <p className="font-mono tabular-nums">
            Sync model: 30s polling (no realtime listeners)
          </p>
        </div>
      </footer>
    </div>
  );
}
