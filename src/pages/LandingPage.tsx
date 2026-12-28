import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { User } from 'firebase/auth';
import { ArrowRight, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { firebaseProjectMeta } from '../lib/firebase';
import type { HealthcheckRecord } from '../lib/firestore';

interface LandingPageProps {
  user: User | null;
  authReady: boolean;
  startupCheck: {
    done: boolean;
    reachable: boolean;
    error?: string;
  };
  testBusy: boolean;
  testResult: HealthcheckRecord | null;
  testError: string | null;
  onRunConnectionTest: () => void;
}

export function LandingPage({
  user,
  authReady,
  startupCheck,
  testBusy,
  testResult,
  testError,
  onRunConnectionTest,
}: LandingPageProps) {
  const navigate = useNavigate();
  const [slugInput, setSlugInput] = useState('example-slug');

  const handleOpenCustomerRoute = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = slugInput
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    navigate(`/customer/${cleaned || 'example-slug'}`);
  };

  return (
    <div className="space-y-12">
      <section className="max-w-2xl">
        <p className="text-xs font-medium text-slate-500">
          Milestone M0 · Foundation scaffold · Firebase Spark
        </p>
        <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
          Restaurant Ordering Platform
        </h1>
        <p className="mt-4 text-base leading-relaxed text-slate-600">
          Single consolidated web application for customer menus, restaurant order handling, and
          platform onboarding. Built on Cloud Firestore, Firebase Authentication, and Firebase
          Hosting with zero paid backend services.
        </p>
      </section>

      <section aria-labelledby="interfaces-heading" className="border-t border-slate-200 pt-10">
        <h2
          id="interfaces-heading"
          className="font-display text-lg font-semibold tracking-tight text-slate-900"
        >
          Application routes
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Placeholder views scaffolded for each role. Feature logic starts in Milestones M1–M10.
        </p>

        <div className="mt-6 grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="flex flex-col justify-between p-6">
            <div>
              <p className="font-mono text-xs text-slate-500">/customer/:slug</p>
              <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                Customer Menu
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Public menu browsing, cart, checkout, and 30-second polled order tracking.
              </p>
              <form onSubmit={handleOpenCustomerRoute} className="mt-4 space-y-2">
                <label htmlFor="slug-input" className="block text-xs font-medium text-slate-700">
                  Route slug parameter
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="slug-input"
                    type="text"
                    value={slugInput}
                    onChange={(event) => setSlugInput(event.target.value)}
                    placeholder="example-slug"
                    className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none focus:ring-1 focus:ring-teal-700"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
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
                Owner and staff console for order acceptance, fulfilment status, menu control, and
                availability.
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
                Platform onboarding workspace for creating, configuring, and activating tenant
                restaurants.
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

      <section aria-labelledby="firebase-check-heading" className="border-t border-slate-200 pt-10">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2
              id="firebase-check-heading"
              className="font-display text-lg font-semibold tracking-tight text-slate-900"
            >
              Firebase connection check
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Signs in with Google if needed, writes one document to{' '}
              <code className="font-mono text-xs text-slate-800">healthcheck</code>, and reads it
              back from Firestore.
            </p>
          </div>

          <button
            type="button"
            onClick={onRunConnectionTest}
            disabled={testBusy || !authReady}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-teal-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {testBusy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Running check...
              </>
            ) : (
              'Test Firebase connection'
            )}
          </button>
        </div>

        <div className="mt-6 border border-slate-200 bg-white">
          <dl className="grid grid-cols-1 divide-y divide-slate-200 text-sm sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-5">
              <dt className="text-xs font-medium text-slate-500">Project ID</dt>
              <dd className="mt-1 font-mono text-xs text-slate-900 break-all">
                {firebaseProjectMeta.projectId}
              </dd>
            </div>
            <div className="p-5">
              <dt className="text-xs font-medium text-slate-500">Auth session</dt>
              <dd className="mt-1 text-xs text-slate-900">
                {!authReady
                  ? 'Checking session...'
                  : user
                    ? `${user.displayName || 'Google user'} (${user.email || user.uid})`
                    : 'Signed out'}
              </dd>
            </div>
            <div className="p-5">
              <dt className="text-xs font-medium text-slate-500">Startup reachability</dt>
              <dd className="mt-1 text-xs text-slate-900">
                {!startupCheck.done
                  ? 'Checking Firestore...'
                  : startupCheck.reachable
                    ? 'Reachable (server responded)'
                    : 'Unreachable'}
              </dd>
            </div>
          </dl>

          {startupCheck.done && !startupCheck.reachable && startupCheck.error && (
            <div className="flex items-start gap-2.5 border-t border-slate-200 bg-amber-50 px-5 py-4 text-xs text-amber-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p className="leading-relaxed">{startupCheck.error}</p>
            </div>
          )}

          {testError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 border-t border-slate-200 bg-red-50 px-5 py-4 text-xs text-red-900"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <p className="leading-relaxed break-words">{testError}</p>
            </div>
          )}

          {testResult && (
            <div className="border-t border-slate-200 px-5 py-5">
              <div className="flex items-center gap-2 text-sm font-medium text-teal-800">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
                <span>Write and server read-back succeeded</span>
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-slate-500">Document path</dt>
                  <dd className="mt-0.5 font-mono text-slate-900 break-all">
                    healthcheck/{testResult.docId}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Status / source</dt>
                  <dd className="mt-0.5 font-mono text-slate-900">
                    {testResult.status} · {testResult.source}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Created (UTC)</dt>
                  <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                    {testResult.createdAtUtc}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Created (IST, Asia/Kolkata)</dt>
                  <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                    {testResult.createdAtIst}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500">Message</dt>
                  <dd className="mt-0.5 text-slate-900">{testResult.message}</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
