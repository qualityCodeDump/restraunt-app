import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { getRoleLabel } from '../lib/roles';

export function RestaurantPlaceholderPage() {
  const { user, claims } = useAuth();

  return (
    <section className="max-w-2xl border border-slate-200 bg-white">
      <div className="p-8">
        <p className="font-mono text-xs text-slate-500">
          Route: /restaurant · Milestone M2 guarded workspace
        </p>
        <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-slate-900">
          Restaurant Dashboard
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          Access granted for your active owner/staff account. Order queues, accept/reject controls,
          and menu management will be added in Milestones M6–M9.
        </p>
      </div>

      <dl className="grid grid-cols-1 divide-y divide-slate-200 border-t border-slate-200 text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <dt className="font-medium text-slate-500">Account</dt>
          <dd className="mt-1 font-mono text-slate-900 break-all">
            {user?.email || user?.uid}
          </dd>
        </div>
        <div className="p-5">
          <dt className="font-medium text-slate-500">Role claim</dt>
          <dd className="mt-1 font-mono text-slate-900">{getRoleLabel(claims)}</dd>
        </div>
        <div className="p-5">
          <dt className="font-medium text-slate-500">Scoped restaurantId</dt>
          <dd className="mt-1 font-mono text-slate-900 break-all">
            {claims.restaurantId}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 px-8 py-5">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 transition-colors hover:text-teal-800 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to overview
        </Link>
        <Link
          to="/signin"
          className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
        >
          Session &amp; claims
        </Link>
      </div>
    </section>
  );
}
