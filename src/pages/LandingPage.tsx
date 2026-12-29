import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ShieldCheck, AlertCircle, ShieldAlert } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { firebaseProjectMeta } from '../lib/firebase';
import { getDefaultRouteForClaims, getRoleLabel } from '../lib/roles';

export function LandingPage() {
  const navigate = useNavigate();
  const { user, authReady, authError, claims } = useAuth();
  const [slugInput, setSlugInput] = useState('');
  const [slugError, setSlugError] = useState<string | null>(null);

  const defaultRoute = getDefaultRouteForClaims(claims);
  const showWorkspaceShortcut = Boolean(user) && !claims.isDeactivated && defaultRoute !== '/';

  const handleOpenCustomerRoute = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = slugInput
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');

    if (!cleaned) {
      setSlugError('Enter a restaurant slug to open its public menu.');
      return;
    }

    setSlugError(null);
    navigate(`/customer/${cleaned}`);
  };

  return (
    <div className="space-y-12">
      <section className="max-w-2xl">
        <p className="text-xs font-medium text-slate-500">
          Milestone M2 · Roles, custom claims &amp; guard routing · Firebase Spark
        </p>
        <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
          Restaurant Ordering Platform
        </h1>
        <p className="mt-4 text-base leading-relaxed text-slate-600">
          Single consolidated web application for public customer menus, restaurant order handling,
          and platform onboarding. Powered by Cloud Firestore, Firebase Authentication, and Firebase
          Hosting with zero paid backend services.
        </p>
      </section>

      {authError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 border border-red-200 bg-red-50 px-5 py-4 text-xs text-red-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
          <p className="leading-relaxed break-words">{authError}</p>
        </div>
      )}

      {user && (claims.isDeactivated || claims.missingTenantId) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 border border-red-200 bg-red-50 px-5 py-4 text-xs text-red-900"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
          <p className="leading-relaxed">
            {claims.isDeactivated
              ? 'Your account is deactivated. Protected routes (/restaurant, /admin) and Firestore writes/private reads are blocked.'
              : 'Your owner/staff account is missing a restaurantId custom claim and cannot open /restaurant.'}
          </p>
        </div>
      )}

      <section aria-labelledby="interfaces-heading" className="border-t border-slate-200 pt-10">
        <h2
          id="interfaces-heading"
          className="font-display text-lg font-semibold tracking-tight text-slate-900"
        >
          Application routes
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Open a public customer menu by slug, sign in to inspect claims, or enter a role-guarded
          workspace.
        </p>

        <div className="mt-6 grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="flex flex-col justify-between p-6">
            <div>
              <p className="font-mono text-xs text-slate-500">/customer/:slug</p>
              <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                Customer Menu
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Public menu loaded directly by URL slug with no login required.
              </p>
              <form onSubmit={handleOpenCustomerRoute} className="mt-4 space-y-2">
                <label htmlFor="slug-input" className="block text-xs font-medium text-slate-700">
                  Restaurant slug
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="slug-input"
                    type="text"
                    value={slugInput}
                    onChange={(event) => {
                      setSlugInput(event.target.value);
                      if (slugError) setSlugError(null);
                    }}
                    placeholder="Enter slug"
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  />
                  <button
                    type="submit"
                    className="inline-flex min-h-9 items-center gap-1 rounded-md bg-teal-700 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {slugError && <p className="text-xs text-red-700">{slugError}</p>}
              </form>
            </div>
          </div>

          <div className="flex flex-col justify-between p-6">
            <div>
              <p className="font-mono text-xs text-slate-500">/restaurant</p>
              <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                Restaurant Dashboard
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Guarded for active owner and staff accounts with a restaurantId claim (orders start
                in Milestone M6).
              </p>
            </div>
            <Link
              to="/restaurant"
              className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 transition-colors hover:text-teal-800 whitespace-nowrap shrink-0"
            >
              Open restaurant view
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="flex flex-col justify-between p-6">
            <div>
              <p className="font-mono text-xs text-slate-500">/admin</p>
              <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                Admin Console
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Guarded strictly for active admin accounts (onboarding starts in Milestone M10).
              </p>
            </div>
            <Link
              to="/admin"
              className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 transition-colors hover:text-teal-800 whitespace-nowrap shrink-0"
            >
              Open admin view
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="security-status-heading" className="border-t border-slate-200 pt-10">
        <div className="border border-slate-200 bg-white">
          <div className="flex flex-col justify-between gap-4 px-6 py-5 sm:flex-row sm:items-start">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
              <div>
                <h2
                  id="security-status-heading"
                  className="font-display text-base font-semibold tracking-tight text-slate-900"
                >
                  Role guards &amp; own-doc profile read active
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  The temporary M0 <code className="font-mono text-xs text-slate-800">healthcheck</code>{' '}
                  rule remains removed. In Milestone M2, signed-in users can read only their own{' '}
                  <code className="font-mono text-xs text-slate-800">users/&#123;uid&#125;</code>{' '}
                  document (<code className="font-mono text-xs text-slate-800">get</code> only;{' '}
                  <code className="font-mono text-xs text-slate-800">list</code> and all writes
                  denied) to check immediate deactivation.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {showWorkspaceShortcut && (
                <Link
                  to={defaultRoute}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
                >
                  Open {defaultRoute}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
              <Link
                to="/signin"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                {user ? 'Session & claims' : 'Sign in'}
              </Link>
            </div>
          </div>

          <dl className="grid grid-cols-1 divide-y divide-slate-200 border-t border-slate-200 text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-5">
              <dt className="font-medium text-slate-500">Project ID</dt>
              <dd className="mt-1 font-mono text-slate-900 break-all">
                {firebaseProjectMeta.projectId}
              </dd>
            </div>
            <div className="p-5">
              <dt className="font-medium text-slate-500">Firestore database</dt>
              <dd className="mt-1 font-mono text-slate-900 break-all">
                {firebaseProjectMeta.firestoreDatabaseId}
              </dd>
            </div>
            <div className="p-5">
              <dt className="font-medium text-slate-500">Auth session &amp; claims</dt>
              <dd className="mt-1 text-slate-900">
                {!authReady
                  ? 'Checking session...'
                  : user
                    ? `${user.email || user.uid} · role=${getRoleLabel(claims)}${claims.restaurantId ? ` · restaurantId=${claims.restaurantId}` : ''}`
                    : 'Signed out (public browsing enabled)'}
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  );
}
