import { Link } from 'react-router-dom';
import { ShieldAlert, RefreshCw, ArrowLeft, LogOut } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { UserRole } from '../lib/models';
import {
  getDefaultRouteForClaims,
  getRoleLabel,
  type AccessDenialReason,
} from '../lib/roles';

interface AccessDeniedPageProps {
  reason: Exclude<AccessDenialReason, 'unauthenticated'>;
  requiredRoles: readonly UserRole[];
  attemptedPath: string;
}

export function AccessDeniedPage({
  reason,
  requiredRoles,
  attemptedPath,
}: AccessDeniedPageProps) {
  const { user, claims, authBusy, signOut, refreshToken } = useAuth();
  const defaultRoute = getDefaultRouteForClaims(claims);

  let title = 'Access denied';
  let description = `Your account does not have permission to view ${attemptedPath}.`;

  if (reason === 'deactivated') {
    title = 'Account deactivated';
    description = claims.deactivatedClaim
      ? 'This account has been deactivated by its authentication claim (deactivated: true). Access to protected routes is blocked.'
      : 'This account has been deactivated in Firestore (users/{uid}.active is false). Access to protected routes is blocked.';
  } else if (reason === 'missing_tenant') {
    title = 'Account misconfigured (missing restaurantId)';
    description =
      'Your account carries an owner or staff role claim, but no restaurantId claim is assigned. A platform administrator must assign a restaurantId before you can access the restaurant dashboard.';
  } else if (reason === 'forbidden') {
    if (!claims.hasExplicitRole) {
      title = 'Protected route requires a staff, owner, or admin role';
      description = `Your account has no role claim yet (treated as customer for display only). Public routes (/ and /customer/:slug) remain accessible, but ${attemptedPath} requires one of: ${requiredRoles.join(', ')}.`;
    } else if (claims.role === UserRole.ADMIN && attemptedPath === '/restaurant') {
      title = 'Admin accounts cannot access /restaurant';
      description =
        'In Milestone M2, admin accounts are restricted strictly to /admin. Use an owner or staff account assigned to a restaurantId to access /restaurant.';
    } else {
      description = `Your current role (${getRoleLabel(claims)}) does not have access to ${attemptedPath}. Required role: ${requiredRoles.join(' or ')}.`;
    }
  }

  return (
    <section className="max-w-2xl border border-slate-200 bg-white">
      <div className="border-b border-red-200 bg-red-50 px-6 py-5">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
          <div>
            <p className="font-mono text-xs text-red-700">
              Access refused · {attemptedPath}
            </p>
            <h1 className="mt-1 font-display text-xl font-semibold tracking-tight text-slate-900">
              {title}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-700">{description}</p>
          </div>
        </div>
      </div>

      <dl className="grid grid-cols-1 divide-y divide-slate-200 text-xs sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <dt className="font-medium text-slate-500">Signed-in account</dt>
          <dd className="mt-1 font-mono text-slate-900 break-all">
            {user?.email || user?.uid || 'Unknown'}
          </dd>
        </div>
        <div className="p-5">
          <dt className="font-medium text-slate-500">Current claims</dt>
          <dd className="mt-1 font-mono text-slate-900 break-all">
            role={claims.role ?? claims.rawRole ?? 'none'}
            {claims.restaurantId ? `, restaurantId=${claims.restaurantId}` : ''}
            {claims.deactivatedClaim ? ', deactivated=true' : ''}
            {claims.userDocActive === false ? ', profile.active=false' : ''}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 px-6 py-5">
        {defaultRoute !== attemptedPath && defaultRoute !== '/' && (
          <Link
            to={defaultRoute}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            Go to {defaultRoute}
          </Link>
        )}
        <Link
          to="/"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Overview
        </Link>
        <button
          type="button"
          onClick={() => void refreshToken()}
          disabled={authBusy}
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
    </section>
  );
}
