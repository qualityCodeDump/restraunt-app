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
  const isCustomerMenuRoute =
    location.pathname.startsWith('/customer/') || location.pathname.startsWith('/restaurant');

  const isNavActive = (to: string) => {
    if (to === '/') return location.pathname === '/' || location.pathname.startsWith('/customer');
    if (to === '/restaurant') return location.pathname.startsWith('/restaurant');
    return location.pathname === to;
  };

  return (
    <div
      className={`flex min-h-screen flex-col transition-colors duration-150 ${
        isCustomerMenuRoute
          ? 'bg-menu-canvas text-menu-text'
          : 'bg-slate-50 text-slate-900'
      }`}
    >
      <header
        className={`border-b ${
          isCustomerMenuRoute
            ? 'border-menu-border bg-menu-panel'
            : 'border-slate-200 bg-white'
        }`}
      >
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            to="/"
            className={`font-display text-base font-semibold tracking-tight whitespace-nowrap shrink-0 ${
              isCustomerMenuRoute ? 'text-menu-text' : 'text-slate-900'
            }`}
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
                    isCustomerMenuRoute
                      ? active
                        ? 'text-menu-lime underline underline-offset-8 decoration-2'
                        : 'text-menu-muted hover:text-menu-text'
                      : active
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
              <span
                className={`text-xs whitespace-nowrap shrink-0 ${
                  isCustomerMenuRoute ? 'text-menu-subtle' : 'text-slate-500'
                }`}
              >
                Checking session...
              </span>
            ) : user ? (
              <>
                <Link
                  to="/signin"
                  title={`Account: ${user.email || user.uid} (${getRoleLabel(claims)})`}
                  className={`hidden rounded-full border px-3 py-1.5 font-mono text-xs transition-colors sm:inline-flex whitespace-nowrap shrink-0 ${
                    isCustomerMenuRoute
                      ? 'border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {getRoleLabel(claims)}
                </Link>
                <button
                  type="button"
                  onClick={() => void refreshToken()}
                  disabled={authBusy}
                  title="Testing affordance (M2): force-refresh Firebase ID token claims"
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer ${
                    isCustomerMenuRoute
                      ? 'border-menu-border bg-menu-card text-menu-muted hover:text-menu-text'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Refresh token</span>
                </button>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  disabled={authBusy}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer ${
                    isCustomerMenuRoute
                      ? 'border-menu-border bg-menu-card text-menu-text hover:bg-menu-border'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {authBusy ? 'Signing out...' : 'Sign out'}
                </button>
              </>
            ) : (
              <Link
                to="/signin"
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isCustomerMenuRoute
                    ? 'bg-menu-lime text-menu-canvas hover:bg-menu-lime-hover'
                    : 'bg-teal-700 text-white hover:bg-teal-800'
                }`}
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      <main
        className={`mx-auto w-full max-w-5xl flex-1 ${
          isCustomerMenuRoute ? 'px-4 pt-6 pb-28 sm:px-6 sm:pt-8' : 'px-6 py-12'
        }`}
      >
        {children}
      </main>

      <footer
        className={`border-t ${
          isCustomerMenuRoute
            ? 'border-menu-border bg-menu-panel pb-24 sm:pb-6'
            : 'border-slate-200 bg-white'
        }`}
      >
        <div
          className={`mx-auto flex max-w-5xl flex-col gap-2 px-4 py-6 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6 ${
            isCustomerMenuRoute ? 'text-menu-subtle' : 'text-slate-500'
          }`}
        >
          <p>Restaurant Ordering Platform · Milestone M7 · Firebase Spark</p>
          <p className="font-mono tabular-nums">
            Sync model: 30s polling (no realtime listeners)
          </p>
        </div>
      </footer>
    </div>
  );
}
