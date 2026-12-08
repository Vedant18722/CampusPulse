import React, {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowUpDown,
  BarChart3,
  Bell,
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FlaskConical,
  LogOut,
  Menu,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Sparkles,
  User as UserIcon,
  Wrench,
  X,
} from 'lucide-react';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  ISSUE_CATEGORIES,
  ISSUE_STATUS_LABELS,
  type AnalyticsSummary,
  type Building,
  type College,
  type Department,
  type IssueCategory,
  type IssuePriority,
  type IssueRecord,
  type NotificationPreferences,
  type NotificationRecord,
  type PublicUser,
} from './shared/types';
import { api, ApiError, type DemoPersona, setAuthToken } from './lib/api';
import { getErrorMessage, isAbortError } from './lib/errors';
import {
  type ActiveView,
  type AuthRoute,
  buildPathForAuthRoute,
  canAccessRoute,
  getDefaultRouteForRole,
  normalizePathname,
  parsePublicRoute,
  PUBLIC_PATHS,
  resolveAuthorizedRoute,
} from './lib/router';
import { ThemeToggle } from './lib/theme';
import { CampusPulseLogo } from './components/CampusPulseLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useToast } from './components/ToastProvider';
import {
  AppLoadingScreen,
  EmptyState,
  formatCategory,
  formatDateTime,
  formatRole,
  InlineAlert,
  LoadingTableSkeleton,
  PriorityText,
  StatusText,
} from './components/UiPrimitives';

// Route- and panel-based code splitting: only download views when navigated to or opened
const LandingPage = lazy(() =>
  import('./components/LandingPage').then((m) => ({ default: m.LandingPage }))
);
const AuthGateway = lazy(() =>
  import('./components/AuthGateway').then((m) => ({ default: m.AuthGateway }))
);
const AnalyticsView = lazy(() =>
  import('./components/AnalyticsView').then((m) => ({ default: m.AnalyticsView }))
);
const CampusAssistantPanel = lazy(() =>
  import('./components/CampusAssistantPanel').then((m) => ({ default: m.CampusAssistantPanel }))
);
const CollegeManagementView = lazy(() =>
  import('./components/CollegeManagementView').then((m) => ({ default: m.CollegeManagementView }))
);
const IssueDetailView = lazy(() =>
  import('./components/IssueDetailView').then((m) => ({ default: m.IssueDetailView }))
);
const NotificationCenter = lazy(() =>
  import('./components/NotificationCenter').then((m) => ({ default: m.NotificationCenter }))
);
const PreventiveMaintenanceView = lazy(() =>
  import('./components/PreventiveMaintenanceView').then((m) => ({
    default: m.PreventiveMaintenanceView,
  }))
);
const ProfileSettingsView = lazy(() =>
  import('./components/ProfileSettingsView').then((m) => ({ default: m.ProfileSettingsView }))
);
const ReportIssueForm = lazy(() =>
  import('./components/ReportIssueForm').then((m) => ({ default: m.ReportIssueForm }))
);
const SuperAdminConsole = lazy(() =>
  import('./components/SuperAdminConsole').then((m) => ({ default: m.SuperAdminConsole }))
);

type SortOption = 'updated_desc' | 'priority_desc' | 'status_asc' | 'title_asc';

const PRIORITY_WEIGHT: Record<IssuePriority, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

const PAGE_SIZE = 10;

const CLOSED_ISSUE_STATUSES = new Set<string>([
  'RESOLVED',
  'CONFIRMED_CLOSED',
  'REJECTED',
  'CANCELLED',
]);
const PENDING_ISSUE_STATUSES = new Set<string>([
  'REPORTED',
  'UNDER_REVIEW',
  'ASSIGNED',
  'REOPENED',
]);

const INPUT_CLASS =
  'px-3 py-1.5 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#8E9F96] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50] transition-colors';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function CollegeLogoThumb({ filename, name }: { filename: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    api
      .fetchProtectedImage(filename)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSrc(url);
      })
      .catch(() => {
        if (active) setSrc(null);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [filename]);

  if (!src) return null;
  return (
    <img
      src={src}
      alt={`${name} logo`}
      width={28}
      height={28}
      loading="lazy"
      decoding="async"
      className="w-7 h-7 rounded-md object-contain bg-[#F7F9F8] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] p-0.5 shrink-0"
    />
  );
}

export default function App() {
  const { pushToast } = useToast();

  // Unauthenticated view state (synced with /, /login, /register, /demo URLs)
  const initialPublic = parsePublicRoute(window.location.pathname);
  const [unauthView, setUnauthView] = useState<'landing' | 'auth'>(initialPublic.route.view);
  const [authInitialTab, setAuthInitialTab] = useState<'login' | 'register' | 'demo'>(
    initialPublic.route.view === 'auth' ? initialPublic.route.tab : 'login'
  );
  const pendingRedirectPathRef = useRef<string | null>(
    initialPublic.requiresAuth ? normalizePathname(window.location.pathname) : null
  );

  // Authenticated state & session restoration on page refresh
  const [restoringSession, setRestoringSession] = useState(true);
  const [user, setUser] = useState<(PublicUser & { isDemoAccount: boolean }) | null>(null);
  const [demoPersonas, setDemoPersonas] = useState<DemoPersona[]>([]);
  const [switchingDemo, setSwitchingDemo] = useState(false);
  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [reportCategory, setReportCategory] = useState<IssueCategory | undefined>(undefined);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [prefillPmPattern, setPrefillPmPattern] = useState<{
    buildingId: string;
    buildingName: string;
    category: IssueCategory;
  } | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  // College data
  const [college, setCollege] = useState<College | null>(null);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [collegeUsers, setCollegeUsers] = useState<PublicUser[]>([]);
  const [issues, setIssues] = useState<IssueRecord[]>([]);
  const [adminAnalytics, setAdminAnalytics] = useState<AnalyticsSummary | null>(null);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [notifUnreadCount, setNotifUnreadCount] = useState(0);
  const [notifPreferences, setNotifPreferences] = useState<NotificationPreferences>(
    DEFAULT_NOTIFICATION_PREFERENCES
  );
  const [loadingData, setLoadingData] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Queue filters, sorting, pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [buildingFilter, setBuildingFilter] = useState('ALL');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [onlyTeaching, setOnlyTeaching] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('updated_desc');
  const [currentPage, setCurrentPage] = useState(1);

  // Close profile menu on outside click or Escape
  useEffect(() => {
    if (!profileMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileMenuOpen]);

  // Close mobile nav drawer on Escape
  useEffect(() => {
    if (!mobileNavOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setMobileNavOpen(false);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileNavOpen]);

  const workspaceAbortRef = useRef<AbortController | null>(null);

  const clearWorkspaceState = useCallback(() => {
    workspaceAbortRef.current?.abort();
    workspaceAbortRef.current = null;
    setCollege(null);
    setBuildings([]);
    setDepartments([]);
    setCollegeUsers([]);
    setIssues([]);
    setAdminAnalytics(null);
    setNotifications([]);
    setNotifUnreadCount(0);
    setDemoPersonas([]);
    setSelectedIssueId(null);
    setReportCategory(undefined);
    setGlobalError(null);
  }, []);

  const loadWorkspaceData = useCallback(
    async (activeUser: PublicUser & { isDemoAccount: boolean }) => {
      // Cancel any prior in-flight workspace fetch to prevent stale-response races
      workspaceAbortRef.current?.abort();
      const controller = new AbortController();
      workspaceAbortRef.current = controller;
      const { signal } = controller;

      setLoadingData(true);
      setGlobalError(null);
      try {
        if (activeUser.role === 'SUPER_ADMIN') {
          const notifRes = await api.getNotifications(undefined, signal);
          if (signal.aborted) return;
          setNotifications(notifRes.notifications);
          setNotifUnreadCount(notifRes.unreadCount);
          setNotifPreferences(notifRes.preferences);
          setCollege(null);
          setBuildings([]);
          setDepartments([]);
          setCollegeUsers([]);
          setIssues([]);
          setAdminAnalytics(null);
          return;
        }

        // Single parallel batch eliminates 3-step sequential request waterfall
        const isCollegeAdmin = activeUser.role === 'COLLEGE_ADMIN';
        const [notifRes, metaRes, issuesRes, usersRes, analyticsRes] = await Promise.all([
          api.getNotifications(undefined, signal),
          api.getCollegeMetadata(signal),
          api.listIssues({}, signal),
          isCollegeAdmin ? api.getCollegeUsers(signal) : Promise.resolve(null),
          isCollegeAdmin ? api.getAnalytics(signal).catch(() => null) : Promise.resolve(null),
        ]);

        if (signal.aborted) return;
        setNotifications(notifRes.notifications);
        setNotifUnreadCount(notifRes.unreadCount);
        setNotifPreferences(notifRes.preferences);
        setCollege(metaRes.college);
        setBuildings(metaRes.buildings);
        setDepartments(metaRes.departments);
        setIssues(issuesRes.issues);
        setCollegeUsers(usersRes ? usersRes.users : []);
        setAdminAnalytics(analyticsRes ? analyticsRes.analytics : null);
      } catch (err: unknown) {
        if (signal.aborted || isAbortError(err)) return;
        if (err instanceof ApiError && err.status === 401) {
          setAuthToken(null);
          clearWorkspaceState();
          setUser(null);
          setUnauthView('auth');
          setAuthInitialTab('login');
          pushToast('Your session expired. Please sign in again.', 'info');
          return;
        }
        setGlobalError(getErrorMessage(err, 'Failed to load workspace data.'));
      } finally {
        if (!signal.aborted) {
          setLoadingData(false);
        }
      }
    },
    [clearWorkspaceState, pushToast]
  );

  const applyAuthRoute = useCallback(
    (
      route: AuthRoute,
      activeRole: PublicUser['role'],
      historyMode: 'push' | 'replace' | 'none' = 'push'
    ) => {
      let target = route;
      if (!canAccessRoute(activeRole, route)) {
        target = getDefaultRouteForRole(activeRole);
        pushToast('You do not have permission to access that route.', 'error');
      }
      setActiveView(target.view);
      setSelectedIssueId(target.view === 'issue_detail' ? target.issueId : null);
      setMobileNavOpen(false);
      setProfileMenuOpen(false);

      const nextPath = buildPathForAuthRoute(target);
      if (historyMode === 'push' && window.location.pathname !== nextPath) {
        window.history.pushState({}, '', nextPath);
      } else if (historyMode === 'replace' && window.location.pathname !== nextPath) {
        window.history.replaceState({}, '', nextPath);
      }
    },
    [pushToast]
  );

  // Sync browser Back/Forward navigation for both authenticated & public routes
  useEffect(() => {
    function handlePopState() {
      const currentPath = window.location.pathname;
      if (user) {
        const resolved = resolveAuthorizedRoute(currentPath, user.role);
        setActiveView(resolved.route.view);
        setSelectedIssueId(
          resolved.route.view === 'issue_detail' ? resolved.route.issueId : null
        );
        setMobileNavOpen(false);
        setProfileMenuOpen(false);
        if (resolved.redirectedReason === 'unauthorized') {
          pushToast('Redirected to your authorized workspace.', 'error');
        }
        if (window.location.pathname !== resolved.canonicalPath) {
          window.history.replaceState({}, '', resolved.canonicalPath);
        }
        return;
      }

      const parsed = parsePublicRoute(currentPath);
      if (parsed.requiresAuth) {
        pendingRedirectPathRef.current = normalizePathname(currentPath);
        setAuthInitialTab('login');
        setUnauthView('auth');
        window.history.replaceState({}, '', '/login');
        pushToast('Please sign in to access that workspace page.', 'info');
        return;
      }
      setUnauthView(parsed.route.view);
      if (parsed.route.view === 'auth') {
        setAuthInitialTab(parsed.route.tab);
      }
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user, pushToast]);

  // Restore active server-side session across page refreshes (via HttpOnly cookie) and preserve nested route
  useEffect(() => {
    let active = true;
    api
      .me()
      .then((res) => {
        if (!active) return;
        const resolved = resolveAuthorizedRoute(window.location.pathname, res.user.role);
        setUser(res.user);
        setActiveView(resolved.route.view);
        setSelectedIssueId(
          resolved.route.view === 'issue_detail' ? resolved.route.issueId : null
        );
        pendingRedirectPathRef.current = null;
        if (resolved.redirectedReason === 'unauthorized') {
          pushToast('Redirected to your authorized workspace.', 'error');
        }
        if (window.location.pathname !== resolved.canonicalPath) {
          window.history.replaceState({}, '', resolved.canonicalPath);
        }
      })
      .catch(() => {
        if (!active) return;
        // If user directly navigated to a protected route while logged out, guide to /login
        const parsed = parsePublicRoute(window.location.pathname);
        if (parsed.requiresAuth) {
          pendingRedirectPathRef.current = normalizePathname(window.location.pathname);
          setUnauthView('auth');
          setAuthInitialTab('login');
          window.history.replaceState({}, '', '/login');
        }
      })
      .finally(() => {
        if (active) setRestoringSession(false);
      });
    return () => {
      active = false;
    };
  }, [pushToast]);

  useEffect(() => {
    if (!user) return;
    loadWorkspaceData(user);
    let active = true;
    if (user.isDemoAccount) {
      api
        .getDemoPersonas()
        .then((r) => {
          if (active) setDemoPersonas(r.personas);
        })
        .catch((err: unknown) => {
          if (active && !isAbortError(err)) {
            console.warn('[CampusPulse] Failed to load demo personas:', getErrorMessage(err));
          }
        });
    }
    return () => {
      active = false;
      workspaceAbortRef.current?.abort();
    };
  }, [user, loadWorkspaceData]);

  // Reset pagination whenever filters or sort order change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    statusFilter,
    priorityFilter,
    categoryFilter,
    buildingFilter,
    departmentFilter,
    onlyOverdue,
    onlyTeaching,
    sortBy,
  ]);

  function openAuth(tab: 'login' | 'register' | 'demo' = 'login') {
    setAuthInitialTab(tab);
    setUnauthView('auth');
    const targetPath = tab === 'register' ? '/register' : tab === 'demo' ? '/demo' : '/login';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function backToLanding() {
    pendingRedirectPathRef.current = null;
    setUnauthView('landing');
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleAuthenticated(
    nextUser: PublicUser & { isDemoAccount: boolean },
    options?: { ignorePendingRedirect?: boolean }
  ) {
    clearWorkspaceState();
    setUser(nextUser);
    setStatusFilter('ALL');
    setPriorityFilter('ALL');
    setCategoryFilter('ALL');
    setBuildingFilter('ALL');
    setDepartmentFilter('ALL');
    setSearchQuery('');
    setOnlyOverdue(false);
    setOnlyTeaching(false);
    setSortBy('updated_desc');
    setCurrentPage(1);
    setProfileMenuOpen(false);
    setNotifOpen(false);
    setAssistantOpen(false);

    const requestedPath = options?.ignorePendingRedirect
      ? null
      : pendingRedirectPathRef.current;
    pendingRedirectPathRef.current = null;

    const targetPath =
      requestedPath && !PUBLIC_PATHS.has(requestedPath.toLowerCase())
        ? requestedPath
        : buildPathForAuthRoute(getDefaultRouteForRole(nextUser.role));
    const resolved = resolveAuthorizedRoute(targetPath, nextUser.role);
    setActiveView(resolved.route.view);
    setSelectedIssueId(
      resolved.route.view === 'issue_detail' ? resolved.route.issueId : null
    );
    if (window.location.pathname !== resolved.canonicalPath) {
      window.history.replaceState({}, '', resolved.canonicalPath);
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    clearWorkspaceState();
    pendingRedirectPathRef.current = null;
    setUser(null);
    setNotifOpen(false);
    setAssistantOpen(false);
    setProfileMenuOpen(false);
    setMobileNavOpen(false);
    setUnauthView('landing');
    if (window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    pushToast('Signed out of CampusPulse.', 'info');
  }

  async function handleDemoSwitch(personaUserId: string) {
    setSwitchingDemo(true);
    try {
      const res = await api.switchDemoPersona(personaUserId);
      setAuthToken(res.token);
      handleAuthenticated(res.user, { ignorePendingRedirect: true });
      pushToast(
        `Switched demo session to ${res.user.name} (${formatRole(res.user.role)}).`,
        'success'
      );
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Unable to switch demo persona.');
      setGlobalError(msg);
      pushToast(msg, 'error');
    } finally {
      setSwitchingDemo(false);
    }
  }

  function openReportForm(initialCategory?: IssueCategory) {
    if (!user) return;
    setReportCategory(initialCategory);
    applyAuthRoute({ view: 'report' }, user.role, 'push');
  }

  function resetAllFilters() {
    setSearchQuery('');
    setStatusFilter('ALL');
    setPriorityFilter('ALL');
    setCategoryFilter('ALL');
    setBuildingFilter('ALL');
    setDepartmentFilter('ALL');
    setOnlyOverdue(false);
    setOnlyTeaching(false);
    setSortBy('updated_desc');
    setCurrentPage(1);
  }

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'ALL' ||
    priorityFilter !== 'ALL' ||
    categoryFilter !== 'ALL' ||
    buildingFilter !== 'ALL' ||
    departmentFilter !== 'ALL' ||
    onlyOverdue ||
    onlyTeaching;

  const filteredAndSortedIssues = useMemo(() => {
    const normalizedQuery = deferredSearchQuery.trim().toLowerCase();
    const filtered = issues.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (priorityFilter !== 'ALL' && item.priority !== priorityFilter) return false;
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (buildingFilter !== 'ALL' && item.buildingId !== buildingFilter) return false;
      if (departmentFilter !== 'ALL' && item.assignedDepartmentId !== departmentFilter) return false;
      if (onlyOverdue && !item.isOverdue) return false;
      if (onlyTeaching && !item.affectsTeaching) return false;
      if (normalizedQuery) {
        const hay =
          `${item.issueId} ${item.title} ${item.description} ${item.buildingName} ${item.locationDetails}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortBy === 'priority_desc') {
        const diff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
        if (diff !== 0) return diff;
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      if (sortBy === 'status_asc') {
        return a.status.localeCompare(b.status);
      }
      if (sortBy === 'title_asc') {
        return a.title.localeCompare(b.title);
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return filtered;
  }, [
    issues,
    statusFilter,
    priorityFilter,
    categoryFilter,
    buildingFilter,
    departmentFilter,
    onlyOverdue,
    onlyTeaching,
    deferredSearchQuery,
    sortBy,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedIssues.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedIssues = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredAndSortedIssues.slice(start, start + PAGE_SIZE);
  }, [filteredAndSortedIssues, safePage]);

  const technicians = useMemo(
    () => collegeUsers.filter((u) => u.role === 'MAINTENANCE' && u.status === 'ACTIVE'),
    [collegeUsers]
  );

  const unreadCount = notifUnreadCount;

  const stats = useMemo(() => {
    const total = issues.length;
    let open = 0;
    let pending = 0;
    let inProgress = 0;
    let overdue = 0;
    let criticalOrHigh = 0;
    let teachingOpen = 0;
    let awaitingConfirm = 0;
    let resolvedOrClosed = 0;

    for (let idx = 0; idx < total; idx += 1) {
      const item = issues[idx];
      const isClosed = CLOSED_ISSUE_STATUSES.has(item.status);
      if (!isClosed) {
        open += 1;
        if (item.priority === 'CRITICAL' || item.priority === 'HIGH') {
          criticalOrHigh += 1;
        }
        if (item.affectsTeaching) {
          teachingOpen += 1;
        }
      }
      if (PENDING_ISSUE_STATUSES.has(item.status)) {
        pending += 1;
      } else if (item.status === 'IN_PROGRESS') {
        inProgress += 1;
      } else if (item.status === 'RESOLVED') {
        awaitingConfirm += 1;
        resolvedOrClosed += 1;
      } else if (item.status === 'CONFIRMED_CLOSED') {
        resolvedOrClosed += 1;
      }
      if (item.isOverdue) {
        overdue += 1;
      }
    }

    const resolutionRate = total > 0 ? Math.round((resolvedOrClosed / total) * 100) : 0;
    return {
      total,
      open,
      pending,
      inProgress,
      overdue,
      criticalOrHigh,
      teachingOpen,
      awaitingConfirm,
      resolvedOrClosed,
      resolutionRate,
    };
  }, [issues]);

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-[#F7F9F8] dark:bg-[#101815] flex items-center justify-center">
        <AppLoadingScreen label="Checking CampusPulse session..." />
      </div>
    );
  }

  // Public Homepage & Auth Gateway before login (lazy-loaded chunks)
  if (!user) {
    return (
      <ErrorBoundary fallbackTitle="Unable to load page">
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#F7F9F8] dark:bg-[#101815] flex items-center justify-center">
              <AppLoadingScreen label="Loading CampusPulse..." />
            </div>
          }
        >
          {unauthView === 'landing' ? (
            <LandingPage onOpenAuth={openAuth} />
          ) : (
            <AuthGateway
              initialTab={authInitialTab}
              onBackToHome={backToLanding}
              onAuthenticated={handleAuthenticated}
            />
          )}
        </Suspense>
      </ErrorBoundary>
    );
  }

  const firstName = user.name.trim().split(/\s+/)[0] || user.name;

  const navItems: {
    id: ActiveView;
    label: string;
    icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
    show: boolean;
  }[] = [
    {
      id: 'super_admin',
      label: 'Platform Console',
      icon: Shield,
      show: user.role === 'SUPER_ADMIN',
    },
    {
      id: 'dashboard',
      label:
        user.role === 'MAINTENANCE'
          ? 'Assigned Tasks'
          : user.role === 'COLLEGE_ADMIN'
          ? 'Operations Queue'
          : 'My Issues',
      icon: user.role === 'MAINTENANCE' ? Wrench : ClipboardList,
      show: user.role !== 'SUPER_ADMIN',
    },
    {
      id: 'report',
      label: 'Report Issue',
      icon: Plus,
      show: user.role === 'STUDENT' || user.role === 'FACULTY' || user.role === 'COLLEGE_ADMIN',
    },
    {
      id: 'preventive',
      label: 'Preventive Maintenance',
      icon: CalendarCheck2,
      show: user.role === 'COLLEGE_ADMIN' || user.role === 'MAINTENANCE',
    },
    {
      id: 'analytics',
      label: 'Health & Reports',
      icon: BarChart3,
      show: user.role === 'COLLEGE_ADMIN',
    },
    {
      id: 'college_settings',
      label: 'College Setup',
      icon: Settings,
      show: user.role === 'COLLEGE_ADMIN',
    },
    {
      id: 'profile',
      label: 'Profile Settings',
      icon: UserIcon,
      show: true,
    },
  ];

  const homeRoute = getDefaultRouteForRole(user.role);

  const breadcrumbItems: { label: string; onClick?: () => void }[] =
    activeView === 'issue_detail' && selectedIssueId
      ? [
          {
            label: college?.name || user.collegeName || 'Campus',
            onClick: () => applyAuthRoute(homeRoute, user.role, 'push'),
          },
          {
            label: 'Issues',
            onClick: () => applyAuthRoute({ view: 'dashboard' }, user.role, 'push'),
          },
          { label: selectedIssueId },
        ]
      : activeView === 'report'
      ? [
          {
            label: college?.name || user.collegeName || 'Campus',
            onClick: () => applyAuthRoute(homeRoute, user.role, 'push'),
          },
          { label: 'Report Issue' },
        ]
      : activeView === 'preventive'
      ? [
          {
            label: college?.name || user.collegeName || 'Campus',
            onClick: () => applyAuthRoute(homeRoute, user.role, 'push'),
          },
          { label: 'Preventive Maintenance' },
        ]
      : activeView === 'analytics'
      ? [
          {
            label: college?.name || user.collegeName || 'Campus',
            onClick: () => applyAuthRoute(homeRoute, user.role, 'push'),
          },
          { label: 'Health & Reports' },
        ]
      : activeView === 'college_settings'
      ? [
          {
            label: college?.name || user.collegeName || 'Campus',
            onClick: () => applyAuthRoute(homeRoute, user.role, 'push'),
          },
          { label: 'College Setup' },
        ]
      : activeView === 'profile'
      ? [
          {
            label:
              user.role === 'SUPER_ADMIN'
                ? 'CampusPulse Platform'
                : college?.name || user.collegeName || 'Campus',
            onClick: () => applyAuthRoute(homeRoute, user.role, 'push'),
          },
          { label: 'Profile Settings' },
        ]
      : activeView === 'super_admin'
      ? [{ label: 'CampusPulse Platform' }, { label: 'Multi-College Governance' }]
      : [
          { label: college?.name || user.collegeName || 'Campus' },
          {
            label:
              user.role === 'MAINTENANCE'
                ? 'Maintenance Workspace'
                : user.role === 'COLLEGE_ADMIN'
                ? 'Admin Operations'
                : user.role === 'FACULTY'
                ? 'Faculty Workspace'
                : 'Student Workspace',
          },
        ];

  function openIssue(issueId: string) {
    if (!user) return;
    setNotifOpen(false);
    applyAuthRoute({ view: 'issue_detail', issueId }, user.role, 'push');
  }

  const isInitialWorkspaceLoad =
    loadingData && user.role !== 'SUPER_ADMIN' && !college && issues.length === 0;

  return (
    <div className="min-h-screen bg-[#F7F9F8] dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] flex flex-col">
      {/* Persistent Isolated Demo Sandbox Banner */}
      {user.isDemoAccount && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900/60 px-4 py-2 text-xs text-amber-950 dark:text-amber-200">
          <div className="max-w-full flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="font-mono font-bold text-amber-900 dark:text-amber-300">
                DEMO DATA
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Isolated evaluation sandbox ({user.collegeName || 'Demo Platform'}). Real institutional accounts are unaffected.
              </span>
            </div>
            {demoPersonas.length > 0 && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="demo-switcher"
                  className="font-medium text-amber-900 dark:text-amber-300 whitespace-nowrap"
                >
                  Switch Persona:
                </label>
                <select
                  id="demo-switcher"
                  value={user.userId}
                  disabled={switchingDemo}
                  onChange={(e) => handleDemoSwitch(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-amber-300 dark:border-amber-800 rounded-md bg-white dark:bg-[#18221D] text-[#17231D] dark:text-[#F0F5F2] disabled:opacity-50"
                >
                  {demoPersonas.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      [{p.institutionCode}] {p.name} — {formatRole(p.role)}
                    </option>
                  ))}
                </select>
                {switchingDemo && (
                  <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    Switching...
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 flex min-h-0">
        {/* Collapsible Desktop Sidebar */}
        <aside
          className={`hidden lg:flex lg:flex-col bg-white dark:bg-[#18221D] border-r border-[#DDE5E0] dark:border-[#26352E] shrink-0 transition-[width] duration-200 ${
            sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-64'
          }`}
        >
          <div
            className={`h-16 px-4 border-b border-[#DDE5E0] dark:border-[#26352E] flex items-center ${
              sidebarCollapsed ? 'justify-center' : 'justify-between'
            }`}
          >
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="p-1 rounded-lg hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] transition-colors"
              >
                <CampusPulseLogo variant="icon" size="sm" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => applyAuthRoute(homeRoute, user.role, 'push')}
                  aria-label="Go to primary dashboard"
                  className="text-left rounded-lg focus:outline-none"
                >
                  <CampusPulseLogo variant="horizontal" size="sm" />
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(true)}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  className="p-1.5 rounded-lg text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] transition-colors"
                >
                  <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          {!sidebarCollapsed && (
            <div className="px-4 py-3.5 border-b border-[#DDE5E0] dark:border-[#26352E] space-y-1.5">
              <div className="flex items-center gap-2.5 min-w-0">
                {college?.logoFilename && (
                  <CollegeLogoThumb filename={college.logoFilename} name={college.name} />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] truncate">
                    {user.name}
                  </p>
                  <p className="text-xs text-[#718078] dark:text-[#9EB0A6] truncate">
                    {formatRole(user.role)}
                  </p>
                </div>
              </div>
              {(college?.name || user.collegeName) && (
                <p className="text-xs font-mono text-[#087B50] dark:text-emerald-400 truncate">
                  {college?.name || user.collegeName}
                </p>
              )}
              {college?.details?.tagline && (
                <p className="text-[11px] text-[#718078] dark:text-[#8E9F96] truncate">
                  {college.details.tagline}
                </p>
              )}
            </div>
          )}

          <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main navigation">
            {navItems
              .filter((item) => item.show)
              .map((item) => {
                const Icon = item.icon;
                const active =
                  activeView === item.id ||
                  (activeView === 'issue_detail' && item.id === 'dashboard');
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    title={sidebarCollapsed ? item.label : undefined}
                    onClick={() => {
                      if (item.id === 'report') {
                        openReportForm(undefined);
                      } else if (item.id !== 'issue_detail') {
                        applyAuthRoute({ view: item.id }, user.role, 'push');
                      }
                    }}
                    className={`w-full flex items-center ${
                      sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
                    } py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#064E3B] dark:text-emerald-300'
                        : 'text-[#4B5B53] dark:text-[#A8B9B0] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!sidebarCollapsed && <span>{item.label}</span>}
                  </button>
                );
              })}
          </nav>

          <div className="p-3 border-t border-[#DDE5E0] dark:border-[#26352E] space-y-2">
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="w-full flex items-center justify-center p-2 text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] rounded-lg transition-colors"
              >
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              title={sidebarCollapsed ? 'Sign Out' : undefined}
              className={`w-full flex items-center ${
                sidebarCollapsed ? 'justify-center px-2' : 'gap-2 px-3'
              } py-2 text-xs font-medium text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] rounded-lg transition-colors`}
            >
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              {!sidebarCollapsed && <span>Sign Out</span>}
            </button>
          </div>
        </aside>

        {/* Mobile Slide-Over Navigation Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-[#101815]/60 backdrop-blur-[1px]"
              onClick={() => setMobileNavOpen(false)}
            />
            <aside className="relative z-50 w-72 max-w-[85vw] bg-white dark:bg-[#18221D] h-full flex flex-col border-r border-[#DDE5E0] dark:border-[#26352E]">
              <div className="h-16 px-4 border-b border-[#DDE5E0] dark:border-[#26352E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => applyAuthRoute(homeRoute, user.role, 'push')}
                  className="text-left"
                >
                  <CampusPulseLogo variant="horizontal" size="sm" />
                </button>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="px-4 py-3.5 border-b border-[#DDE5E0] dark:border-[#26352E]">
                <p className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] truncate">
                  {user.name}
                </p>
                <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">{formatRole(user.role)}</p>
                {user.collegeName && (
                  <p className="text-xs font-mono text-[#087B50] dark:text-emerald-400 mt-0.5 truncate">
                    {user.collegeName}
                  </p>
                )}
              </div>
              <nav className="flex-1 p-3 space-y-1">
                {navItems
                  .filter((i) => i.show)
                  .map((item) => {
                    const Icon = item.icon;
                    const active =
                      activeView === item.id ||
                      (activeView === 'issue_detail' && item.id === 'dashboard');
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          if (item.id === 'report') {
                            openReportForm(undefined);
                          } else if (item.id !== 'issue_detail') {
                            applyAuthRoute({ view: item.id }, user.role, 'push');
                          }
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                          active
                            ? 'bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#064E3B] dark:text-emerald-300'
                            : 'text-[#4B5B53] dark:text-[#A8B9B0] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]'
                        }`}
                      >
                        <Icon className="w-4 h-4" aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
              </nav>
              <div className="p-3 border-t border-[#DDE5E0] dark:border-[#26352E] space-y-3">
                <div className="flex items-center justify-between px-2">
                  <span className="text-xs text-[#718078] dark:text-[#9EB0A6]">Appearance</span>
                  <ThemeToggle variant="segmented" />
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] rounded-lg"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Bar */}
          <header className="h-16 bg-white dark:bg-[#18221D] border-b border-[#DDE5E0] dark:border-[#26352E] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 text-[#4B5B53] dark:text-[#A8B9B0] hover:text-[#17231D] dark:hover:text-[#F0F5F2] rounded-lg border border-[#DDE5E0] dark:border-[#26352E]"
              >
                <Menu className="w-4 h-4" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0">
                {breadcrumbItems.map((item, idx) => (
                  <React.Fragment key={`${item.label}-${idx}`}>
                    {idx > 0 && (
                      <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">
                        /
                      </span>
                    )}
                    {item.onClick && idx < breadcrumbItems.length - 1 ? (
                      <button
                        type="button"
                        onClick={item.onClick}
                        className="text-[#718078] dark:text-[#9EB0A6] hover:text-[#087B50] dark:hover:text-emerald-400 hover:underline truncate transition-colors"
                      >
                        {item.label}
                      </button>
                    ) : (
                      <span
                        className={
                          idx === breadcrumbItems.length - 1
                            ? 'font-semibold text-[#17231D] dark:text-[#F0F5F2] truncate'
                            : 'text-[#718078] dark:text-[#9EB0A6] truncate'
                        }
                      >
                        {item.label}
                      </span>
                    )}
                  </React.Fragment>
                ))}
              </nav>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <ThemeToggle variant="icon" />

              <button
                type="button"
                onClick={() => setAssistantOpen(true)}
                aria-label="Open Campus AI Assistant"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#087B50]/35 bg-[#E8F5EE]/70 dark:bg-[#087B50]/15 hover:bg-[#087B50] hover:text-white text-[#064E3B] dark:text-emerald-300 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Campus AI</span>
              </button>

              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 border rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  unreadCount > 0
                    ? 'border-[#087B50]/40 bg-[#E8F5EE] dark:bg-[#087B50]/20 text-[#064E3B] dark:text-emerald-300'
                    : 'border-[#DDE5E0] dark:border-[#26352E] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] text-[#4B5B53] dark:text-[#A8B9B0]'
                }`}
              >
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="font-mono tabular-nums">{unreadCount}</span>
              </button>

              {(user.role === 'STUDENT' ||
                user.role === 'FACULTY' ||
                user.role === 'COLLEGE_ADMIN') &&
                activeView !== 'report' && (
                  <button
                    type="button"
                    onClick={() => openReportForm(undefined)}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#087B50] hover:bg-[#064E3B] text-white text-xs font-semibold rounded-lg whitespace-nowrap transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Report Issue</span>
                  </button>
                )}

              {/* Profile Popover Menu */}
              <div className="relative" ref={profileMenuRef}>
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  aria-label="Open account menu"
                  aria-expanded={profileMenuOpen}
                  className="w-8 h-8 rounded-full bg-[#E8F5EE] dark:bg-[#087B50]/25 border border-[#087B50]/30 text-[#064E3B] dark:text-emerald-300 text-xs font-bold flex items-center justify-center hover:bg-[#087B50] hover:text-white transition-colors"
                >
                  {getInitials(user.name)}
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl shadow-lg p-3 z-30 space-y-3">
                    <div className="pb-2.5 border-b border-[#DDE5E0] dark:border-[#26352E]">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        <UserIcon className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400 shrink-0" />
                        <span className="truncate">{user.name}</span>
                      </div>
                      <p className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] truncate mt-0.5">
                        {user.email}
                      </p>
                      <p className="text-xs text-[#4B5B53] dark:text-[#A8B9B0] mt-1">
                        {formatRole(user.role)}
                        {user.collegeName ? ` · ${user.collegeName}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => applyAuthRoute({ view: 'profile' }, user.role, 'push')}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] border border-[#DDE5E0] dark:border-[#26352E] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] rounded-lg transition-colors"
                    >
                      <Settings className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                      <span>Profile &amp; Account Settings</span>
                    </button>
                    <div className="flex items-center justify-between px-1">
                      <span className="text-xs text-[#718078] dark:text-[#9EB0A6]">Theme</span>
                      <ThemeToggle variant="segmented" />
                    </div>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Smart Notification Center (lazy-loaded on open) */}
          {notifOpen && (
            <Suspense fallback={null}>
              <NotificationCenter
                open={notifOpen}
                onClose={() => setNotifOpen(false)}
                userRole={user.role}
                notifications={notifications}
                unreadCount={unreadCount}
                preferences={notifPreferences}
                onOpenIssue={(id) => openIssue(id)}
                onOpenPreventive={() => {
                  setNotifOpen(false);
                  applyAuthRoute({ view: 'preventive' }, user.role, 'push');
                }}
                onUpdated={({ notifications: nextList, unreadCount: nextUnread, preferences: nextPrefs }) => {
                  setNotifications(nextList);
                  setNotifUnreadCount(nextUnread);
                  setNotifPreferences(nextPrefs);
                }}
              />
            </Suspense>
          )}

          {/* Main Content Area */}
          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
            {globalError && (
              <InlineAlert
                tone="error"
                message={globalError}
                onDismiss={() => setGlobalError(null)}
              />
            )}

            {isInitialWorkspaceLoad ? (
              <AppLoadingScreen label="Loading CampusPulse workspace..." />
            ) : (
              <ErrorBoundary
                key={`${activeView}-${selectedIssueId || 'root'}`}
                fallbackTitle="Unable to render this workspace view"
                onReset={() => loadWorkspaceData(user)}
              >
                <Suspense fallback={<LoadingTableSkeleton rows={6} />}>
                  {activeView === 'super_admin' && user.role === 'SUPER_ADMIN' && (
                    <SuperAdminConsole isDemoAccount={user.isDemoAccount} />
                  )}

                  {activeView === 'report' && user.role !== 'SUPER_ADMIN' && (
                    <ReportIssueForm
                      key={reportCategory || 'default'}
                      role={user.role}
                      college={college}
                      buildings={buildings}
                      initialCategory={reportCategory}
                      onSubmitted={() => loadWorkspaceData(user)}
                      onViewIssue={(id) => openIssue(id)}
                    />
                  )}

                  {activeView === 'preventive' &&
                    (user.role === 'COLLEGE_ADMIN' || user.role === 'MAINTENANCE') && (
                      <PreventiveMaintenanceView
                        currentUser={user}
                        college={college}
                        buildings={buildings}
                        departments={departments}
                        technicians={technicians}
                        prefillPattern={prefillPmPattern}
                        onClearPrefill={() => setPrefillPmPattern(null)}
                        onNotificationsChanged={() => {
                          api
                            .getNotifications()
                            .then((res) => {
                              setNotifications(res.notifications);
                              setNotifUnreadCount(res.unreadCount);
                              setNotifPreferences(res.preferences);
                            })
                            .catch((err: unknown) => {
                              console.warn('[CampusPulse] Notification refresh failed:', getErrorMessage(err));
                            });
                        }}
                      />
                    )}

                  {activeView === 'analytics' && user.role === 'COLLEGE_ADMIN' && (
                    <AnalyticsView
                      initialAnalytics={adminAnalytics}
                      buildings={buildings}
                      departments={departments}
                      onOpenIssue={(id) => openIssue(id)}
                      onScheduleFromPattern={(pattern) => {
                        setPrefillPmPattern(pattern);
                        applyAuthRoute({ view: 'preventive' }, user.role, 'push');
                      }}
                    />
                  )}

                  {activeView === 'college_settings' &&
                    user.role === 'COLLEGE_ADMIN' &&
                    (college ? (
                      <CollegeManagementView
                        college={college}
                        buildings={buildings}
                        departments={departments}
                        users={collegeUsers}
                        onRefresh={() => loadWorkspaceData(user)}
                      />
                    ) : (
                      <LoadingTableSkeleton rows={5} />
                    ))}

                  {activeView === 'profile' && (
                    <ProfileSettingsView
                      user={user}
                      departments={departments}
                      notificationPreferences={notifPreferences}
                      onUserUpdated={(updated) => setUser(updated)}
                      onNotificationPreferencesUpdated={(nextPrefs) => setNotifPreferences(nextPrefs)}
                    />
                  )}

                  {activeView === 'issue_detail' && selectedIssueId && (
                    <IssueDetailView
                      issueId={selectedIssueId}
                      currentUser={user}
                      college={college}
                      departments={departments}
                      technicians={technicians}
                      onBack={() => applyAuthRoute({ view: 'dashboard' }, user.role, 'push')}
                      onUpdated={() => loadWorkspaceData(user)}
                      onSelectIssue={(id) => openIssue(id)}
                    />
                  )}
                </Suspense>

                {activeView === 'dashboard' && user.role !== 'SUPER_ADMIN' && (
                  <div className="space-y-6 cp-enter">
                    {/* Role-Specific Personalized Welcome Header */}
                    <section className="flex flex-wrap items-end justify-between gap-4">
                      <div>
                        <h1 className="text-2xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
                          Welcome back, {firstName}
                        </h1>
                        <p className="text-sm text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                          {user.role === 'STUDENT' &&
                            'Report campus facility issues, track repair milestones, and confirm resolution once fixed.'}
                          {user.role === 'FACULTY' &&
                            'Report classroom AV or lab equipment faults affecting teaching and monitor restoration.'}
                          {user.role === 'MAINTENANCE' &&
                            'Prioritized work queue for your assigned tasks and department tickets.'}
                          {user.role === 'COLLEGE_ADMIN' &&
                            `Campus operations overview for ${user.collegeName || 'your institution'}.`}
                        </p>
                      </div>

                      {/* Role-Specific Quick Actions */}
                      <div className="flex flex-wrap items-center gap-2.5">
                        {user.role === 'FACULTY' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openReportForm('IT_AV')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#087B50] hover:bg-[#064E3B] text-white text-xs font-semibold rounded-lg transition-colors"
                            >
                              <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Report Classroom Issue</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openReportForm('LAB_EQUIPMENT')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#087B50]/40 bg-[#E8F5EE] dark:bg-[#087B50]/15 text-[#064E3B] dark:text-emerald-300 hover:bg-[#087B50] hover:text-white text-xs font-semibold rounded-lg transition-colors"
                            >
                              <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Report Lab Issue</span>
                            </button>
                          </>
                        )}

                        {user.role === 'STUDENT' && (
                          <button
                            type="button"
                            onClick={() => openReportForm(undefined)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] text-white text-xs font-semibold rounded-lg transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Report Campus Issue</span>
                          </button>
                        )}

                        {user.role === 'COLLEGE_ADMIN' && (
                          <>
                            <button
                              type="button"
                              onClick={() => applyAuthRoute({ view: 'analytics' }, user.role, 'push')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg transition-colors"
                            >
                              <BarChart3 className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                              <span>Analytics & Hotspots</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                applyAuthRoute({ view: 'college_settings' }, user.role, 'push')
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg transition-colors"
                            >
                              <Settings className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                              <span>College Setup</span>
                            </button>
                          </>
                        )}
                      </div>
                    </section>

                    {/* Role-Specific Real-Data KPI Cards */}
                    {user.role === 'STUDENT' && (
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Total Reported
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                            {stats.total}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Pending Review / Assigned
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                            {stats.pending}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            In Progress
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                            {stats.inProgress}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Resolved & Closed
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                            {stats.resolvedOrClosed}
                          </span>
                          {stats.awaitingConfirm > 0 && (
                            <span className="text-xs text-[#087B50] dark:text-emerald-400 font-medium">
                              {stats.awaitingConfirm} awaiting your confirmation
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {user.role === 'FACULTY' && (
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Submitted Reports
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                            {stats.total}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Teaching-Impacting Open
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-red-700 dark:text-red-400 tabular-nums">
                            {stats.teachingOpen}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            In Progress
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                            {stats.inProgress}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Resolved & Closed
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                            {stats.resolvedOrClosed}
                          </span>
                          {stats.awaitingConfirm > 0 && (
                            <span className="text-xs text-[#087B50] dark:text-emerald-400 font-medium">
                              {stats.awaitingConfirm} ready to verify
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {user.role === 'MAINTENANCE' && (
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Assigned Queue Tasks
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                            {stats.total}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Critical & High Open
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-red-700 dark:text-red-400 tabular-nums">
                            {stats.criticalOrHigh}
                          </span>
                          {stats.overdue > 0 && (
                            <span className="text-xs font-mono text-red-700 dark:text-red-400 tabular-nums">
                              {stats.overdue} past SLA
                            </span>
                          )}
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Active In Progress
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                            {stats.inProgress}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Completed Tasks
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                            {stats.resolvedOrClosed}
                          </span>
                        </div>
                      </div>
                    )}

                    {user.role === 'COLLEGE_ADMIN' && (
                      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Total College Issues
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                            {stats.total}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Open Issues
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                            {stats.open}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Overdue SLA
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-red-700 dark:text-red-400 tabular-nums">
                            {stats.overdue}
                          </span>
                        </div>
                        <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Resolution Rate
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                            {stats.resolutionRate}%
                          </span>
                        </div>
                        <div className="col-span-2 lg:col-span-1 bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4">
                          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
                            Avg Resolution Time
                          </span>
                          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                            {adminAnalytics?.avgResolutionHours !== null &&
                            adminAnalytics?.avgResolutionHours !== undefined
                              ? `${adminAnalytics.avgResolutionHours}h`
                              : '—'}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Search, Filter & Sort Toolbar */}
                    <section className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                        <div className="lg:col-span-2 relative">
                          <Search
                            className="w-4 h-4 text-[#718078] dark:text-[#9EB0A6] absolute left-3 top-1/2 -translate-y-1/2"
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search by ID, title, room, or description..."
                            aria-label="Search issues"
                            className={`${INPUT_CLASS} w-full pl-9`}
                          />
                        </div>

                        <select
                          aria-label="Filter by status"
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value)}
                          className={INPUT_CLASS}
                        >
                          <option value="ALL">All Statuses</option>
                          {Object.entries(ISSUE_STATUS_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>

                        <select
                          aria-label="Filter by priority"
                          value={priorityFilter}
                          onChange={(e) => setPriorityFilter(e.target.value)}
                          className={INPUT_CLASS}
                        >
                          <option value="ALL">All Priorities</option>
                          <option value="CRITICAL">Critical</option>
                          <option value="HIGH">High</option>
                          <option value="MEDIUM">Medium</option>
                          <option value="LOW">Low</option>
                        </select>

                        <select
                          aria-label="Filter by building"
                          value={buildingFilter}
                          onChange={(e) => setBuildingFilter(e.target.value)}
                          className={INPUT_CLASS}
                        >
                          <option value="ALL">All Buildings</option>
                          {buildings.map((b) => (
                            <option key={b.buildingId} value={b.buildingId}>
                              {b.name}
                            </option>
                          ))}
                        </select>

                        <select
                          aria-label="Filter by category"
                          value={categoryFilter}
                          onChange={(e) => setCategoryFilter(e.target.value)}
                          className={INPUT_CLASS}
                        >
                          <option value="ALL">All Categories</option>
                          {ISSUE_CATEGORIES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex flex-wrap items-center gap-4 text-xs text-[#4B5B53] dark:text-[#A8B9B0]">
                          {(user.role === 'COLLEGE_ADMIN' || user.role === 'MAINTENANCE') && (
                            <select
                              aria-label="Filter by department"
                              value={departmentFilter}
                              onChange={(e) => setDepartmentFilter(e.target.value)}
                              className={INPUT_CLASS}
                            >
                              <option value="ALL">All Departments</option>
                              {departments.map((d) => (
                                <option key={d.departmentId} value={d.departmentId}>
                                  {d.name}
                                </option>
                              ))}
                            </select>
                          )}

                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={onlyOverdue}
                              onChange={(e) => setOnlyOverdue(e.target.checked)}
                              className="accent-[#087B50]"
                            />
                            <span>Overdue SLA only</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={onlyTeaching}
                              onChange={(e) => setOnlyTeaching(e.target.checked)}
                              className="accent-[#087B50]"
                            />
                            <span>Teaching impact only</span>
                          </label>

                          {hasActiveFilters && (
                            <button
                              type="button"
                              onClick={resetAllFilters}
                              className="inline-flex items-center gap-1 text-[#087B50] dark:text-emerald-400 hover:underline font-medium"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              <span>Clear filters</span>
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="inline-flex items-center gap-1.5">
                            <ArrowUpDown
                              className="w-3.5 h-3.5 text-[#718078] dark:text-[#9EB0A6]"
                              aria-hidden="true"
                            />
                            <select
                              aria-label="Sort issues"
                              value={sortBy}
                              onChange={(e) => setSortBy(e.target.value as SortOption)}
                              className={INPUT_CLASS}
                            >
                              <option value="updated_desc">Newest Updated</option>
                              <option value="priority_desc">Highest Priority</option>
                              <option value="status_asc">Status (A–Z)</option>
                              <option value="title_asc">Title (A–Z)</option>
                            </select>
                          </div>
                          <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums whitespace-nowrap">
                            {filteredAndSortedIssues.length} of {issues.length}
                          </span>
                        </div>
                      </div>
                    </section>

                    {/* Issues Table with Pagination */}
                    {loadingData ? (
                      <LoadingTableSkeleton rows={5} />
                    ) : filteredAndSortedIssues.length === 0 ? (
                      <EmptyState
                        title="No matching issues found"
                        description={
                          issues.length === 0
                            ? user.role === 'MAINTENANCE'
                              ? 'No maintenance tasks are currently assigned to you or your department.'
                              : 'No campus issues have been submitted yet.'
                            : 'Adjust or clear your search and filter selections.'
                        }
                        action={
                          hasActiveFilters ? (
                            <button
                              type="button"
                              onClick={resetAllFilters}
                              className="px-4 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] text-[#17231D] dark:text-[#F0F5F2] text-xs font-semibold rounded-lg transition-colors"
                            >
                              Reset Filters
                            </button>
                          ) : user.role !== 'MAINTENANCE' && issues.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => openReportForm(undefined)}
                              className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] text-white text-sm font-semibold rounded-lg transition-colors"
                            >
                              Report First Issue
                            </button>
                          ) : undefined
                        }
                      />
                    ) : (
                      <section className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#F7F9F8] dark:bg-[#131C18] border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                              <tr>
                                <th className="px-4 py-3 font-medium">Issue</th>
                                <th className="px-4 py-3 font-medium">Location</th>
                                <th className="px-4 py-3 font-medium">Priority</th>
                                <th className="px-4 py-3 font-medium">Status</th>
                                <th className="px-4 py-3 font-medium">Assignee</th>
                                <th className="px-4 py-3 font-medium text-right">Updated</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                              {paginatedIssues.map((item) => (
                                <tr
                                  key={item.issueId}
                                  onClick={() => openIssue(item.issueId)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      openIssue(item.issueId);
                                    }
                                  }}
                                  tabIndex={0}
                                  className="hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]/60 focus:outline-none focus:bg-[#E8F5EE]/50 dark:focus:bg-[#087B50]/15 cursor-pointer transition-colors"
                                >
                                  <td className="px-4 py-3.5 max-w-md">
                                    <div className="font-semibold text-[#17231D] dark:text-[#F0F5F2] text-sm">
                                      {item.title}
                                    </div>
                                    <div className="mt-0.5 text-[#718078] dark:text-[#9EB0A6]">
                                      <span className="font-mono">{item.issueId}</span>
                                      {' · '}
                                      {formatCategory(item.category)}
                                      {item.affectsTeaching ? ' · Teaching Impact' : ''}
                                    </div>
                                  </td>
                                  <td className="px-4 py-3.5 text-[#4B5B53] dark:text-[#A8B9B0]">
                                    <div className="font-medium text-[#17231D] dark:text-[#D5E1DA]">
                                      {item.buildingName}
                                    </div>
                                    <div className="text-[#718078] dark:text-[#9EB0A6]">
                                      {item.locationDetails}
                                    </div>
                                  </td>
                                  <td className="px-4 py-3.5">
                                    <PriorityText
                                      priority={item.priority}
                                      safetyEscalation={item.safetyEscalationRequired}
                                    />
                                  </td>
                                  <td className="px-4 py-3.5">
                                    <StatusText status={item.status} isOverdue={item.isOverdue} />
                                  </td>
                                  <td className="px-4 py-3.5 text-[#4B5B53] dark:text-[#A8B9B0]">
                                    {item.assignedToName ||
                                      item.assignedDepartmentName ||
                                      'Unassigned'}
                                  </td>
                                  <td className="px-4 py-3.5 text-right font-mono text-[#718078] dark:text-[#9EB0A6] whitespace-nowrap tabular-nums">
                                    {formatDateTime(item.updatedAt)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Pagination Footer */}
                        {totalPages > 1 && (
                          <div className="px-4 py-3 border-t border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#131C18] flex flex-wrap items-center justify-between gap-3 text-xs">
                            <span className="font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
                              Showing {(safePage - 1) * PAGE_SIZE + 1}–
                              {Math.min(safePage * PAGE_SIZE, filteredAndSortedIssues.length)} of{' '}
                              {filteredAndSortedIssues.length}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={safePage <= 1}
                                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#EDF2EF] dark:hover:bg-[#1F2D27] disabled:opacity-40 text-[#17231D] dark:text-[#F0F5F2] font-medium rounded-lg transition-colors"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Previous</span>
                              </button>
                              <span className="font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums px-1">
                                Page {safePage} / {totalPages}
                              </span>
                              <button
                                type="button"
                                disabled={safePage >= totalPages}
                                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#EDF2EF] dark:hover:bg-[#1F2D27] disabled:opacity-40 text-[#17231D] dark:text-[#F0F5F2] font-medium rounded-lg transition-colors"
                              >
                                <span>Next</span>
                                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        )}
                      </section>
                    )}
                  </div>
                )}
              </ErrorBoundary>
            )}
          </main>
        </div>
      </div>

      {assistantOpen && (
        <Suspense fallback={null}>
          <CampusAssistantPanel
            open={assistantOpen}
            onClose={() => setAssistantOpen(false)}
            user={user}
          />
        </Suspense>
      )}
    </div>
  );
}
