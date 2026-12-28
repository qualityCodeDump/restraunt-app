import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

export function RestaurantPlaceholderPage() {
  return (
    <section className="max-w-2xl border border-slate-200 bg-white p-8">
      <p className="font-mono text-xs text-slate-500">
        Route: /restaurant · Milestone M0 placeholder
      </p>
      <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-slate-900">
        Restaurant Dashboard
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-slate-600">
        This placeholder confirms the restaurant dashboard route resolves cleanly. Role-based
        email/password guard routing is added in Milestone M2, and order management begins in
        Milestone M6.
      </p>
      <Link
        to="/"
        className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 transition-colors hover:text-teal-800 whitespace-nowrap shrink-0"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to overview
      </Link>
    </section>
  );
}
