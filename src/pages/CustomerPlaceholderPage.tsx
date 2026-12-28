import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

export function CustomerPlaceholderPage() {
  const { slug } = useParams<{ slug: string }>();

  return (
    <section className="max-w-2xl border border-slate-200 bg-white p-8">
      <p className="font-mono text-xs text-slate-500">
        Route: /customer/{slug || ':slug'} · Milestone M0 placeholder
      </p>
      <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-slate-900">
        Customer Menu
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-slate-600">
        This placeholder confirms the dynamic customer route resolves for slug{' '}
        <span className="font-mono text-slate-900">{slug || 'unknown'}</span>. No restaurant or menu
        data is loaded yet. Public menu rendering begins in Milestone M1 and M3.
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
