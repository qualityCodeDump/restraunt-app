import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { User } from 'firebase/auth';

interface AppShellProps {
  user: User | null;
  authReady: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  authBusy: boolean;
  children: ReactNode;
}

const NAV_ITEMS = [
  { label: 'Overview', to: '/' },
  { label: 'Customer', to: '/customer/example-slug' },
  { label: 'Restaurant', to: '/restaurant' },
  { label: 'Admin', to: '/admin' },
];

export function AppShell({
  user,
  authReady,
  onSignIn,
  onSignOut,
  authBusy,
  children,
}: AppShellProps) {
  const location = useLocation();

  const isNavActive = (to: string) => {
    if (to === '/') return location.pathname === '/';
    if (to.startsWith('/customer')) return location.pathname.startsWith('/customer');
    return location.pathname === to;
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-8 px-6">
          <Link
            to="/"
            className="font-display text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            OrderPlatform
          </Link>

          <nav
            aria-label="Primary"
            className="hidden items-center gap-6 text-sm font-medium sm:flex"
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

          <div className="flex items-center shrink-0">
            {!authReady ? (
              <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                Checking session...
              </span>
            ) : user ? (
              <button
                type="button"
                onClick={onSignOut}
                disabled={authBusy}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {authBusy ? 'Signing out...' : 'Sign out'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy}
                className="rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {authBusy ? 'Signing in...' : 'Sign in'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-12">{children}</main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-6 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>Restaurant Ordering Platform · Milestone M0 Scaffold · Firebase Spark</p>
          <p className="font-mono tabular-nums">
            Sync model: 30s polling (no realtime listeners)
          </p>
        </div>
      </footer>
    </div>
  );
}
