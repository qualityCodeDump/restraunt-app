import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  buildClaimsState,
  getDefaultRouteForClaims,
  getRoleLabel,
  sanitizeNextPath,
} from '../lib/roles';
import { fetchIdTokenResult } from '../lib/auth';

function formatIstAndUtc(date: Date): { ist: string; utc: string } {
  const ist = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date);
  return { ist: `${ist} IST`, utc: date.toISOString() };
}

export function SignInPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const safeNext = sanitizeNextPath(searchParams.get('next'));

  const {
    user,
    authReady,
    claimsLoading,
    authBusy,
    authError,
    profileError,
    claims,
    lastTokenRefreshAt,
    signInGoogle,
    signInEmail,
    signOut,
    refreshToken,
    clearAuthError,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);

  const navigateAfterLogin = async (signedInUser: NonNullable<typeof user>) => {
    try {
      const tokenResult = await fetchIdTokenResult(signedInUser, false);
      const nextClaims = buildClaimsState(tokenResult.claims, null);
      if (nextClaims.isDeactivated || nextClaims.missingTenantId) {
        return; // Keep user on /signin so they see the status/claims card immediately.
      }
      if (safeNext && safeNext !== '/signin') {
        navigate(safeNext, { replace: true });
        return;
      }
      navigate(getDefaultRouteForClaims(nextClaims), { replace: true });
    } catch {
      // Remain on /signin if token inspection fails.
    }
  };

  const handleEmailSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setRefreshMessage(null);
    clearAuthError();

    if (!email.trim() || !password) {
      setFormError('Enter both email and password.');
      return;
    }

    const signedInUser = await signInEmail(email, password);
    if (signedInUser) {
      setPassword('');
      await navigateAfterLogin(signedInUser);
    }
  };

  const handleGoogleClick = async () => {
    setFormError(null);
    setRefreshMessage(null);
    clearAuthError();
    const signedInUser = await signInGoogle();
    if (signedInUser) {
      await navigateAfterLogin(signedInUser);
    }
  };

  const handleRefreshClick = async () => {
    setRefreshMessage(null);
    await refreshToken();
    setRefreshMessage('ID token claims and users/{uid}.active refreshed.');
  };

  const displayedError = formError || authError;
  const defaultRoute = getDefaultRouteForClaims(claims);
  const continueTarget = safeNext && safeNext !== '/signin' ? safeNext : defaultRoute;
  const formattedRefresh = lastTokenRefreshAt ? formatIstAndUtc(lastTokenRefreshAt) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <section>
        <p className="font-mono text-xs text-slate-500">Route: /signin · Milestone M2</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-slate-900">
          {user ? 'Session & custom claims' : 'Sign in'}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Customers sign in with Google. Restaurant owners, staff, and platform admins sign in with
          email and password.
        </p>
        {safeNext && !user && (
          <p className="mt-3 text-xs text-teal-800">
            Sign in to continue to <code className="font-mono">{safeNext}</code>.
          </p>
        )}
      </section>

      {displayedError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 border border-red-200 bg-red-50 px-5 py-4 text-xs text-red-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
          <p className="leading-relaxed break-words">{displayedError}</p>
        </div>
      )}

      {!authReady ? (
        <section className="border border-slate-200 bg-white p-8">
          <p className="text-sm text-slate-600">Checking session...</p>
        </section>
      ) : user ? (
        <section className="border border-slate-200 bg-white">
          {(claims.isDeactivated || claims.missingTenantId) && (
            <div
              role="alert"
              className="flex items-start gap-2.5 border-b border-red-200 bg-red-50 px-6 py-4 text-xs text-red-900"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <p className="leading-relaxed">
                {claims.isDeactivated
                  ? 'This account is deactivated and will be refused on protected routes and by Firestore Security Rules.'
                  : 'This owner/staff account is missing a restaurantId custom claim and will be refused at /restaurant.'}
              </p>
            </div>
          )}

          {profileError && (
            <div className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-6 py-3 text-xs text-amber-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>{profileError}</p>
            </div>
          )}

          <dl className="grid grid-cols-1 divide-y divide-slate-200 text-xs sm:grid-cols-2">
            <div className="p-5">
              <dt className="font-medium text-slate-500">Email</dt>
              <dd className="mt-1 font-mono text-slate-900 break-all">
                {user.email || 'No email'}
              </dd>
            </div>
            <div className="p-5 sm:border-l sm:border-slate-200">
              <dt className="font-medium text-slate-500">UID</dt>
              <dd className="mt-1 font-mono text-slate-900 break-all">{user.uid}</dd>
            </div>
            <div className="p-5">
              <dt className="font-medium text-slate-500">Role claim</dt>
              <dd className="mt-1 font-mono text-slate-900">
                {claimsLoading ? 'Loading...' : getRoleLabel(claims)}
              </dd>
            </div>
            <div className="p-5 sm:border-l sm:border-slate-200">
              <dt className="font-medium text-slate-500">restaurantId claim</dt>
              <dd className="mt-1 font-mono text-slate-900 break-all">
                {claimsLoading ? 'Loading...' : claims.restaurantId || 'none'}
              </dd>
            </div>
            <div className="p-5">
              <dt className="font-medium text-slate-500">Deactivated claim</dt>
              <dd className="mt-1 font-mono text-slate-900">
                {claims.deactivatedClaim ? 'true (blocked)' : 'false / absent'}
              </dd>
            </div>
            <div className="p-5 sm:border-l sm:border-slate-200">
              <dt className="font-medium text-slate-500">Firestore users/&#123;uid&#125;.active</dt>
              <dd className="mt-1 font-mono text-slate-900">
                {claims.userDocActive === null
                  ? 'no profile doc (allowed)'
                  : String(claims.userDocActive)}
              </dd>
            </div>
          </dl>

          {formattedRefresh && (
            <div className="border-t border-slate-200 bg-slate-50 px-6 py-3 text-xs text-slate-600">
              Last token check: <span className="font-mono text-slate-900">{formattedRefresh.ist}</span>{' '}
              <span className="text-slate-500">({formattedRefresh.utc})</span>
            </div>
          )}

          {refreshMessage && (
            <p className="border-t border-teal-200 bg-teal-50 px-6 py-3 text-xs text-teal-900">
              {refreshMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 px-6 py-5">
            {!claims.isDeactivated && (
              <Link
                to={continueTarget}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                Continue to {continueTarget}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
            <button
              type="button"
              onClick={() => void handleRefreshClick()}
              disabled={authBusy || claimsLoading}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh token
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              disabled={authBusy}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </button>
          </div>

          <p className="border-t border-slate-200 px-6 py-4 text-xs leading-relaxed text-slate-500">
            M2 testing note: the <strong>Refresh token</strong> button is shown while signed in so
            newly assigned claims from <code className="font-mono">scripts/set-claims-m2.mjs</code>{' '}
            can be pulled without signing out. It is a testing affordance to remove in a later
            milestone.
          </p>
        </section>
      ) : (
        <section className="divide-y divide-slate-200 border border-slate-200 bg-white">
          <form onSubmit={handleEmailSubmit} className="space-y-4 p-6">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Owner, staff &amp; admin sign-in
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Use an email and password account provisioned in Firebase Authentication.
              </p>
            </div>

            <div>
              <label htmlFor="signin-email" className="block text-xs font-medium text-slate-700">
                Email
              </label>
              <input
                id="signin-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
              />
            </div>

            <div>
              <label htmlFor="signin-password" className="block text-xs font-medium text-slate-700">
                Password
              </label>
              <input
                id="signin-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (formError) setFormError(null);
                }}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="inline-flex min-h-10 w-full items-center justify-center rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
            >
              {authBusy ? 'Signing in...' : 'Sign in with email'}
            </button>
          </form>

          <div className="space-y-3 p-6">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Customer sign-in
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Public menu browsing requires no login. Sign in with Google to verify your customer
                session and claims.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleGoogleClick()}
              disabled={authBusy}
              className="inline-flex min-h-10 w-full items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
            >
              {authBusy ? 'Connecting to Google...' : 'Continue with Google'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
