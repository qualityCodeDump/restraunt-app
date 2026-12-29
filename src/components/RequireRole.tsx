import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import type { UserRole } from '../lib/models';
import { evaluateRouteAccess } from '../lib/roles';
import { AccessDeniedPage } from '../pages/AccessDeniedPage';

interface RequireRoleProps {
  allowedRoles: readonly UserRole[];
  requireRestaurantId?: boolean;
  children: ReactNode;
}

export function RequireRole({
  allowedRoles,
  requireRestaurantId = false,
  children,
}: RequireRoleProps) {
  const { user, authReady, claimsLoading, claims } = useAuth();
  const location = useLocation();

  if (!authReady || (user && claimsLoading)) {
    return (
      <section className="max-w-2xl border border-slate-200 bg-white p-8">
        <p className="text-sm text-slate-600">Checking session and role permissions...</p>
      </section>
    );
  }

  const decision = evaluateRouteAccess(Boolean(user), claims, allowedRoles, requireRestaurantId);

  if (!decision.allowed) {
    if (decision.reason === 'unauthenticated') {
      const next = `${location.pathname}${location.search}`;
      return <Navigate to={`/signin?next=${encodeURIComponent(next)}`} replace />;
    }

    return (
      <AccessDeniedPage
        reason={decision.reason}
        requiredRoles={allowedRoles}
        attemptedPath={location.pathname}
      />
    );
  }

  return <>{children}</>;
}
