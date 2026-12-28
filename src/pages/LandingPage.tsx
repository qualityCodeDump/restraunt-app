import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { ArrowRight, ShieldCheck, AlertCircle } from 'lucide-react';
import { firebaseProjectMeta } from '../lib/firebase';

interface LandingPageProps {
  user: User | null;
  authReady: boolean;
  authError: string | null;
}

export function LandingPage({ user, authReady, authError }: LandingPageProps) {
  const navigate = useNavigate();
  const [slugInput, setSlugInput] = useState('');
  const [slugError, setSlugError] = useState<string | null>(null);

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
          Milestone M1 · Data model &amp; security rules · Firebase Spark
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

      <section aria-labelledby="interfaces-heading" className="border-t border-slate-200 pt-10">
        <h2
          id="interfaces-heading"
          className="font-display text-lg font-semibold tracking-tight text-slate-900"
        >
          Application routes
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Open a public customer menu by slug, or view the role-based workspace placeholders.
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
                Owner and staff workspace (role guards start in Milestone M2; orders in M6).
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
                Platform onboarding workspace (role guards start in M2; onboarding in M10).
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
          <div className="flex items-start gap-3 px-6 py-5">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
            <div>
              <h2
                id="security-status-heading"
                className="font-display text-base font-semibold tracking-tight text-slate-900"
              >
                Temporary healthcheck rule removed
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                In Milestone M1, the temporary M0 <code className="font-mono text-xs text-slate-800">healthcheck</code>{' '}
                collection rule has been removed and falls through to default-deny. Firestore now
                permits public read only for active/deactivated restaurant branding and visible
                menus. Orders, customer profiles, user records, and all writes are denied by
                security rules.
              </p>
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
              <dt className="font-medium text-slate-500">Auth session</dt>
              <dd className="mt-1 text-slate-900">
                {!authReady
                  ? 'Checking session...'
                  : user
                    ? `${user.displayName || 'Signed in'} (${user.email || user.uid})`
                    : 'Signed out (public browsing enabled)'}
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  );
}
