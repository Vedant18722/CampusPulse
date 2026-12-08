import type { UserRole } from '../shared/types';

export type ActiveView =
  | 'dashboard'
  | 'report'
  | 'preventive'
  | 'analytics'
  | 'college_settings'
  | 'super_admin'
  | 'profile'
  | 'issue_detail';

export type PublicRoute =
  | { view: 'landing' }
  | { view: 'auth'; tab: 'login' | 'register' | 'demo' };

export type AuthRoute =
  | { view: 'dashboard' }
  | { view: 'report' }
  | { view: 'preventive' }
  | { view: 'analytics' }
  | { view: 'college_settings' }
  | { view: 'super_admin' }
  | { view: 'profile' }
  | { view: 'issue_detail'; issueId: string };

export const PUBLIC_PATHS = new Set(['/', '/login', '/register', '/signup', '/demo']);

export function normalizePathname(pathname: string): string {
  const clean = pathname.split('?')[0].split('#')[0].trim();
  if (!clean || clean === '/') return '/';
  return clean.replace(/\/+$/, '');
}

export function parsePublicRoute(pathname: string): {
  route: PublicRoute;
  requiresAuth: boolean;
} {
  const normalized = normalizePathname(pathname);
  const lower = normalized.toLowerCase();
  if (lower === '/') {
    return { route: { view: 'landing' }, requiresAuth: false };
  }
  if (lower === '/login') {
    return { route: { view: 'auth', tab: 'login' }, requiresAuth: false };
  }
  if (lower === '/register' || lower === '/signup') {
    return { route: { view: 'auth', tab: 'register' }, requiresAuth: false };
  }
  if (lower === '/demo') {
    return { route: { view: 'auth', tab: 'demo' }, requiresAuth: false };
  }
  // Any protected/nested route while unauthenticated requires login first
  return { route: { view: 'auth', tab: 'login' }, requiresAuth: true };
}

export function getDefaultRouteForRole(role: UserRole): AuthRoute {
  return role === 'SUPER_ADMIN' ? { view: 'super_admin' } : { view: 'dashboard' };
}

export function parseAuthRoute(pathname: string): AuthRoute | null {
  const normalized = normalizePathname(pathname);
  const lower = normalized.toLowerCase();

  if (lower === '/dashboard' || lower === '/issues') {
    return { view: 'dashboard' };
  }
  if (lower === '/report' || lower === '/report-issue') {
    return { view: 'report' };
  }
  if (lower === '/preventive' || lower === '/preventive-maintenance') {
    return { view: 'preventive' };
  }
  if (lower === '/analytics' || lower === '/reports') {
    return { view: 'analytics' };
  }
  if (lower === '/college-settings' || lower === '/college-setup') {
    return { view: 'college_settings' };
  }
  if (lower === '/super-admin' || lower === '/platform') {
    return { view: 'super_admin' };
  }
  if (lower === '/profile' || lower === '/settings') {
    return { view: 'profile' };
  }

  const issueMatch = normalized.match(/^\/issues\/([^/]+)$/i);
  if (issueMatch && issueMatch[1]) {
    try {
      const issueId = decodeURIComponent(issueMatch[1]).trim();
      if (issueId.length >= 3) {
        return { view: 'issue_detail', issueId };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function canAccessRoute(role: UserRole, route: AuthRoute): boolean {
  switch (route.view) {
    case 'profile':
      return true;
    case 'super_admin':
      return role === 'SUPER_ADMIN';
    case 'dashboard':
    case 'issue_detail':
      return role !== 'SUPER_ADMIN';
    case 'report':
      return role === 'STUDENT' || role === 'FACULTY' || role === 'COLLEGE_ADMIN';
    case 'preventive':
      return role === 'COLLEGE_ADMIN' || role === 'MAINTENANCE';
    case 'analytics':
    case 'college_settings':
      return role === 'COLLEGE_ADMIN';
  }
}

export function buildPathForAuthRoute(route: AuthRoute): string {
  switch (route.view) {
    case 'dashboard':
      return '/dashboard';
    case 'report':
      return '/report';
    case 'preventive':
      return '/preventive';
    case 'analytics':
      return '/analytics';
    case 'college_settings':
      return '/college-settings';
    case 'super_admin':
      return '/super-admin';
    case 'profile':
      return '/profile';
    case 'issue_detail':
      return `/issues/${encodeURIComponent(route.issueId)}`;
  }
}

export function resolveAuthorizedRoute(
  pathname: string,
  role: UserRole
): {
  route: AuthRoute;
  canonicalPath: string;
  redirectedReason: 'default' | 'unauthorized' | 'unknown' | null;
} {
  const normalized = normalizePathname(pathname);
  const lower = normalized.toLowerCase();

  // Public landing/auth paths resolve to the role's default workspace
  if (PUBLIC_PATHS.has(lower)) {
    const fallback = getDefaultRouteForRole(role);
    return {
      route: fallback,
      canonicalPath: buildPathForAuthRoute(fallback),
      redirectedReason: 'default',
    };
  }

  const parsed = parseAuthRoute(normalized);
  if (!parsed) {
    const fallback = getDefaultRouteForRole(role);
    return {
      route: fallback,
      canonicalPath: buildPathForAuthRoute(fallback),
      redirectedReason: 'unknown',
    };
  }

  if (!canAccessRoute(role, parsed)) {
    const fallback = getDefaultRouteForRole(role);
    return {
      route: fallback,
      canonicalPath: buildPathForAuthRoute(fallback),
      redirectedReason: 'unauthorized',
    };
  }

  return {
    route: parsed,
    canonicalPath: buildPathForAuthRoute(parsed),
    redirectedReason: null,
  };
}
