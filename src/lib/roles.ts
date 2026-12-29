import type { ParsedToken } from 'firebase/auth';
import { UserRole } from './models';

const VALID_ROLES = new Set<string>(Object.values(UserRole));

export interface AuthClaimsState {
  /** Parsed custom claim role, or null when no valid role claim is present yet. */
  role: UserRole | null;
  /** Raw string claim if present on the token (useful for diagnosing misconfigured claims). */
  rawRole: string | null;
  /** True only when the ID token explicitly carries a valid role claim. */
  hasExplicitRole: boolean;
  /**
   * Role label for UI display only: when a signed-in user has no role claim yet
   * (e.g. first-time Google customer), display "customer (no claim yet)".
   * Never used for protected route authorization.
   */
  displayRole: UserRole;
  restaurantId: string | null;
  deactivatedClaim: boolean;
  /** Value of users/{uid}.active from Firestore, or null when doc does not exist / unread. */
  userDocActive: boolean | null;
  /** True when either token.deactivated === true OR users/{uid}.active === false. */
  isDeactivated: boolean;
  /** True when role is owner/staff but token lacks a non-empty restaurantId claim. */
  missingTenantId: boolean;
}

export type AccessDenialReason =
  | 'unauthenticated'
  | 'deactivated'
  | 'missing_tenant'
  | 'forbidden';

export type RouteAccessDecision =
  | { allowed: true }
  | { allowed: false; reason: AccessDenialReason };

export const EMPTY_CLAIMS_STATE: AuthClaimsState = {
  role: null,
  rawRole: null,
  hasExplicitRole: false,
  displayRole: UserRole.CUSTOMER,
  restaurantId: null,
  deactivatedClaim: false,
  userDocActive: null,
  isDeactivated: false,
  missingTenantId: false,
};

export function isValidRole(value: unknown): value is UserRole {
  return typeof value === 'string' && VALID_ROLES.has(value);
}

export function isTenantScopedRole(role: UserRole | null): boolean {
  return role === UserRole.OWNER || role === UserRole.STAFF;
}

export function buildClaimsState(
  tokenClaims: ParsedToken | null | undefined,
  userDocActive: boolean | null
): AuthClaimsState {
  const rawRoleValue = tokenClaims?.role;
  const rawRole = typeof rawRoleValue === 'string' && rawRoleValue.trim() ? rawRoleValue.trim() : null;
  const role = isValidRole(rawRole) ? rawRole : null;
  const hasExplicitRole = role !== null;

  const rawRestaurantId = tokenClaims?.restaurantId;
  const restaurantId =
    typeof rawRestaurantId === 'string' && rawRestaurantId.trim() ? rawRestaurantId.trim() : null;

  const deactivatedClaim = tokenClaims?.deactivated === true;
  const isDeactivated = deactivatedClaim || userDocActive === false;
  const missingTenantId = isTenantScopedRole(role) && !restaurantId;

  return {
    role,
    rawRole,
    hasExplicitRole,
    displayRole: role ?? UserRole.CUSTOMER,
    restaurantId,
    deactivatedClaim,
    userDocActive,
    isDeactivated,
    missingTenantId,
  };
}

export function getRoleLabel(claims: AuthClaimsState): string {
  if (claims.isDeactivated) {
    return claims.role ? `${claims.role} (deactivated)` : 'deactivated';
  }
  if (!claims.hasExplicitRole) {
    return claims.rawRole ? `unknown (${claims.rawRole})` : 'customer (no role claim)';
  }
  return claims.role ?? 'customer';
}

/**
 * Returns the primary workspace route for an active signed-in user.
 * Admin -> /admin; Owner/Staff (with restaurantId) -> /restaurant; others -> /.
 */
export function getDefaultRouteForClaims(claims: AuthClaimsState): string {
  if (claims.isDeactivated) return '/';
  if (claims.role === UserRole.ADMIN) return '/admin';
  if (isTenantScopedRole(claims.role) && !claims.missingTenantId) return '/restaurant';
  return '/';
}

/**
 * Restricts ?next= redirects strictly to same-origin relative paths.
 * Blocks protocol-relative URLs (//evil.com), schemes (https://), and backslashes.
 */
export function sanitizeNextPath(rawNext: string | null | undefined): string | null {
  if (!rawNext || typeof rawNext !== 'string') return null;
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith('/')) return null;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  if (trimmed.includes('://')) return null;
  if (trimmed.includes('\\')) return null;
  return trimmed;
}

/**
 * Authorizes a protected route against the approved M2 guard matrix.
 * Requires an explicit custom claim role — missing role NEVER grants protected access.
 * Admin is strictly /admin-only and refused at /restaurant.
 */
export function evaluateRouteAccess(
  isSignedIn: boolean,
  claims: AuthClaimsState,
  allowedRoles: readonly UserRole[],
  requireRestaurantId: boolean
): RouteAccessDecision {
  if (!isSignedIn) {
    return { allowed: false, reason: 'unauthenticated' };
  }
  if (claims.isDeactivated) {
    return { allowed: false, reason: 'deactivated' };
  }
  if (!claims.hasExplicitRole || !claims.role || !allowedRoles.includes(claims.role)) {
    return { allowed: false, reason: 'forbidden' };
  }
  if (requireRestaurantId && claims.missingTenantId) {
    return { allowed: false, reason: 'missing_tenant' };
  }
  return { allowed: true };
}
