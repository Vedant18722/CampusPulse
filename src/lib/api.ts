import type {
  AdminInsightResponse,
  AnalyticsSummary,
  AssistantMessage,
  Building,
  College,
  CollegeCategoryConfig,
  CollegeEscalationSettings,
  CollegeJoinRequest,
  Department,
  DuplicateCandidate,
  InstitutionOnboardingRequest,
  IssueCategory,
  IssueRecord,
  JoinRequestStatusView,
  NotificationCategory,
  NotificationPreferences,
  NotificationRecord,
  PlatformAuditLog,
  PlatformOverview,
  PreventiveFrequency,
  PreventiveRecommendation,
  PreventiveSchedule,
  PreventiveStatus,
  PriorityConfig,
  PublicCollegeSummary,
  PublicUser,
  ReportFilterParams,
  UserRole,
} from '../shared/types';

// Keep auth token strictly in JS memory (never persisted in localStorage/sessionStorage).
// Session persistence across refreshes is provided by the server's HttpOnly session cookie.
let authToken: string | null = null;

// Bounded, strictly session-scoped protected image blob cache (cleared on logout/account switch)
const MAX_CACHED_IMAGES = 40;
const protectedImageCache = new Map<string, Promise<Blob>>();

export function setAuthToken(token: string | null) {
  if (token !== authToken) {
    protectedImageCache.clear();
  }
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const AI_TIMEOUT_MS = 35_000;

async function apiRequest<T>(path: string, init: ApiRequestOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: externalSignal, ...fetchInit } = init;
  const headers = new Headers(fetchInit.headers || {});
  headers.set('X-Requested-With', 'CampusPulse');
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (!(fetchInit.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let res: Response;
  try {
    res = await fetch(path, {
      ...fetchInit,
      credentials: 'include',
      headers,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if (externalSignal?.aborted && !timedOut) {
      throw err;
    }
    if (timedOut) {
      throw new ApiError('The server took too long to respond. Please try again.', 408);
    }
    throw new ApiError('Unable to connect to the server. Please check your connection and try again.', 0);
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  const contentType = res.headers.get('content-type') || '';
  let data: unknown = null;
  try {
    data = contentType.includes('application/json') ? await res.json() : await res.text();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errorRecord =
      typeof data === 'object' && data !== null && 'error' in data
        ? (data as { error?: unknown }).error
        : null;
    const msg = errorRecord ? String(errorRecord) : `Request failed with status ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export interface DemoPersona {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  collegeId: string | null;
  collegeName: string;
  institutionCode: string;
  departmentName: string | null;
}

export interface HealthInfo {
  status: string;
  database: 'OK' | 'ERROR';
  geminiConfigured: boolean;
  needsSuperAdminBootstrap: boolean;
  uptimeSeconds: number;
}

export interface CodeValidationResponse {
  valid: boolean;
  college: PublicCollegeSummary;
}

export const api = {
  health: () => apiRequest<HealthInfo>('/api/health'),

  // Public College Directory, Onboarding & Contact
  searchPublicColleges: (query = '') => {
    const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    return apiRequest<{ colleges: PublicCollegeSummary[]; hasDemoColleges: boolean }>(`/api/public/colleges${qs}`);
  },

  validateInstitutionCode: (institutionCode: string) =>
    apiRequest<CodeValidationResponse>('/api/public/colleges/validate-code', {
      method: 'POST',
      body: JSON.stringify({ institutionCode }),
    }),

  submitJoinRequest: (body: {
    collegeId: string;
    name: string;
    email: string;
    password: string;
    requestedRole: 'STUDENT' | 'FACULTY' | 'MAINTENANCE';
    departmentId?: string | null;
    notes?: string;
  }) =>
    apiRequest<{ request: JoinRequestStatusView; message: string }>('/api/auth/join-requests', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  checkJoinRequestStatus: (email: string) =>
    apiRequest<{ requests: JoinRequestStatusView[] }>(
      `/api/auth/join-requests/status?email=${encodeURIComponent(email.trim())}`
    ),

  submitInstitutionOnboarding: (body: {
    collegeName: string;
    institutionCode: string;
    adminName: string;
    adminEmail: string;
    adminPassword: string;
    notes?: string;
  }) =>
    apiRequest<{ request: InstitutionOnboardingRequest; message: string }>('/api/public/institution-requests', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  submitContactInquiry: (body: {
    name: string;
    email: string;
    institution?: string;
    message: string;
  }) =>
    apiRequest<{ inquiryId: string; submittedAt: string; message: string }>('/api/public/contact', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Auth
  bootstrapSuperAdmin: (body: { name: string; email: string; password: string; bootstrapSecret?: string }) =>
    apiRequest<{ token: string; user: PublicUser & { isDemoAccount: boolean } }>('/api/auth/bootstrap-super-admin', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  register: (body: {
    name: string;
    email: string;
    password: string;
    institutionCode?: string;
    collegeId?: string;
    role: 'STUDENT' | 'FACULTY';
    departmentId?: string | null;
  }) =>
    apiRequest<{ token: string; user: PublicUser & { isDemoAccount: boolean } }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    apiRequest<{ token: string; user: PublicUser & { isDemoAccount: boolean } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  logout: () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  me: (signal?: AbortSignal) =>
    apiRequest<{ user: PublicUser & { isDemoAccount: boolean } }>('/api/auth/me', { signal }),

  updateProfile: (body: { name: string; departmentId?: string | null }) =>
    apiRequest<{ user: PublicUser & { isDemoAccount: boolean } }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Demo Sandbox
  getDemoPersonas: () => apiRequest<{ isDemo: boolean; personas: DemoPersona[] }>('/api/demo/personas'),

  switchDemoPersona: (userId: string) =>
    apiRequest<{ token: string; user: PublicUser & { isDemoAccount: boolean } }>('/api/demo/switch', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  // Super Admin
  getPlatformOverview: () => apiRequest<PlatformOverview>('/api/super-admin/overview'),

  registerCollege: (body: { name: string; institutionCode: string }) =>
    apiRequest<{ college: College }>('/api/super-admin/colleges', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateCollegeStatus: (collegeId: string, status: 'ACTIVE' | 'SUSPENDED') =>
    apiRequest<{ college: College }>(`/api/super-admin/colleges/${collegeId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getCollegeAdmins: () => apiRequest<{ admins: PublicUser[] }>('/api/super-admin/admins'),

  createCollegeAdmin: (body: { collegeId: string; name: string; email: string; password: string }) =>
    apiRequest<{ admin: PublicUser }>('/api/super-admin/admins', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateCollegeAdminStatus: (userId: string, status: 'ACTIVE' | 'SUSPENDED') =>
    apiRequest<{ ok: boolean }>(`/api/super-admin/admins/${userId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getOnboardingRequests: () =>
    apiRequest<{ requests: InstitutionOnboardingRequest[] }>('/api/super-admin/onboarding-requests'),

  reviewOnboardingRequest: (onboardingId: string, body: { decision: 'APPROVED' | 'REJECTED'; reviewNote?: string }) =>
    apiRequest<{ request: InstitutionOnboardingRequest; college?: College; admin?: PublicUser }>(
      `/api/super-admin/onboarding-requests/${onboardingId}/review`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  getPlatformAuditLogs: () => apiRequest<{ logs: PlatformAuditLog[] }>('/api/super-admin/audit-logs'),

  // College Metadata & Management
  getCollegeMetadata: (signal?: AbortSignal) =>
    apiRequest<{ college: College; buildings: Building[]; departments: Department[] }>(
      '/api/college/metadata',
      { signal }
    ),

  addBuilding: (body: { name: string; locationDetails: string }) =>
    apiRequest<{ building: Building }>('/api/college/buildings', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateBuilding: (buildingId: string, body: { name: string; locationDetails: string }) =>
    apiRequest<{ building: Building }>(`/api/college/buildings/${buildingId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteBuilding: (buildingId: string) =>
    apiRequest<{ ok: boolean }>(`/api/college/buildings/${buildingId}`, {
      method: 'DELETE',
    }),

  addDepartment: (body: { name: string; description: string }) =>
    apiRequest<{ department: Department }>('/api/college/departments', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateDepartment: (departmentId: string, body: { name: string; description: string }) =>
    apiRequest<{ department: Department }>(`/api/college/departments/${departmentId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteDepartment: (departmentId: string) =>
    apiRequest<{ ok: boolean }>(`/api/college/departments/${departmentId}`, {
      method: 'DELETE',
    }),

  updateCollegeProfile: (body: {
    name: string;
    tagline: string;
    website: string;
    supportEmail: string;
    campusAddress: string;
  }) =>
    apiRequest<{ college: College }>('/api/college/profile', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  uploadCollegeLogo: (file: File) => {
    const fd = new FormData();
    fd.append('logo', file);
    return apiRequest<{ college: College }>('/api/college/logo', {
      method: 'POST',
      body: fd,
    });
  },

  deleteCollegeLogo: () =>
    apiRequest<{ college: College }>('/api/college/logo', {
      method: 'DELETE',
    }),

  updateCollegeCategories: (categories: CollegeCategoryConfig[]) =>
    apiRequest<{ college: College }>('/api/college/categories', {
      method: 'PATCH',
      body: JSON.stringify({ categories }),
    }),

  updateEscalationSettings: (settings: CollegeEscalationSettings) =>
    apiRequest<{ college: College }>('/api/college/escalation-settings', {
      method: 'PATCH',
      body: JSON.stringify(settings),
    }),

  getCollegeUsers: (signal?: AbortSignal) =>
    apiRequest<{ users: PublicUser[] }>('/api/college/users', { signal }),

  createCollegeUser: (body: {
    name: string;
    email: string;
    password: string;
    role: 'STUDENT' | 'FACULTY' | 'MAINTENANCE' | 'COLLEGE_ADMIN';
    departmentId?: string | null;
  }) =>
    apiRequest<{ user: PublicUser }>('/api/college/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateCollegeUserStatus: (userId: string, status: 'ACTIVE' | 'SUSPENDED') =>
    apiRequest<{ ok: boolean }>(`/api/college/users/${userId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getCollegeJoinRequests: () =>
    apiRequest<{ requests: CollegeJoinRequest[] }>('/api/college/join-requests'),

  reviewCollegeJoinRequest: (requestId: string, body: { decision: 'APPROVED' | 'REJECTED'; reviewNote?: string }) =>
    apiRequest<{ request: CollegeJoinRequest; user?: PublicUser }>(
      `/api/college/join-requests/${requestId}/review`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  updatePriorityConfig: (config: PriorityConfig) =>
    apiRequest<{ priorityConfig: PriorityConfig }>('/api/college/priority-config', {
      method: 'PATCH',
      body: JSON.stringify(config),
    }),

  // Issues
  listIssues: (
    filters: Record<string, string | boolean | undefined> = {},
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && v !== '' && v !== 'ALL') {
        qs.set(k, String(v));
      }
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ issues: IssueRecord[] }>(`/api/issues${suffix}`, { signal });
  },

  getIssue: (issueId: string) => apiRequest<{ issue: IssueRecord }>(`/api/issues/${issueId}`),

  checkDuplicates: (body: {
    buildingId: string;
    locationDetails: string;
    category: string;
    title: string;
    description: string;
  }) =>
    apiRequest<{ matches: DuplicateCandidate[] }>('/api/issues/check-duplicates', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createIssue: (formData: FormData) =>
    apiRequest<{ issue: IssueRecord }>('/api/issues', {
      method: 'POST',
      body: formData,
    }),

  triageIssue: (
    issueId: string,
    body: {
      category?: string;
      priority?: string;
      assignedDepartmentId?: string | null;
      reason: string;
    }
  ) =>
    apiRequest<{ issue: IssueRecord }>(`/api/issues/${issueId}/triage`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  assignIssue: (
    issueId: string,
    body: { technicianId: string; departmentId?: string | null; reason?: string; idempotencyKey?: string }
  ) =>
    apiRequest<{ issue: IssueRecord }>(`/api/issues/${issueId}/assign`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  transitionStatus: (
    issueId: string,
    body: {
      targetStatus: string;
      reason?: string;
      resolutionNotes?: string;
      adminUnavailableOverride?: boolean;
      idempotencyKey?: string;
      feedbackRating?: number;
      feedbackComment?: string;
    }
  ) =>
    apiRequest<{ issue: IssueRecord; deduplicated?: boolean }>(`/api/issues/${issueId}/status`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  addNote: (issueId: string, body: { note: string; kind: 'WORK_NOTE' | 'CLARIFICATION' | 'INFO_REQUESTED' }) =>
    apiRequest<{ issue: IssueRecord }>(`/api/issues/${issueId}/notes`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  uploadEvidence: (issueId: string, file: File) => {
    const fd = new FormData();
    fd.append('image', file);
    return apiRequest<{ issue: IssueRecord }>(`/api/issues/${issueId}/evidence`, {
      method: 'POST',
      body: fd,
    });
  },

  submitFeedback: (issueId: string, body: { rating: number; comment: string }) =>
    apiRequest<{ issue: IssueRecord }>(`/api/issues/${issueId}/feedback`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  linkDuplicate: (issueId: string, relatedIssueId: string) =>
    apiRequest<{ issue: IssueRecord }>(`/api/issues/${issueId}/duplicates`, {
      method: 'POST',
      body: JSON.stringify({ relatedIssueId }),
    }),

  escalateOverdue: () => apiRequest<{ escalatedCount: number }>('/api/issues/escalate-overdue', { method: 'POST' }),

  // Analytics, Insights & Advanced Reporting
  getAnalytics: (signal?: AbortSignal) =>
    apiRequest<{ analytics: AnalyticsSummary }>('/api/analytics/overview', { signal }),

  generateAiInsights: () =>
    apiRequest<{ insights: AdminInsightResponse }>('/api/analytics/ai-insights', {
      method: 'POST',
      timeoutMs: AI_TIMEOUT_MS,
    }),

  getReportPreview: (filters: ReportFilterParams = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v && v !== 'ALL') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{
      filters: ReportFilterParams;
      totalMatches: number;
      openCount: number;
      overdueCount: number;
      resolvedCount: number;
    }>(`/api/analytics/report-preview${suffix}`);
  },

  downloadCsvExport: async (filters: ReportFilterParams = {}): Promise<void> => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v && v !== 'ALL') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const headers: Record<string, string> = { 'X-Requested-With': 'CampusPulse' };
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    let res: Response;
    try {
      res = await fetch(`/api/analytics/export.csv${suffix}`, { credentials: 'include', headers });
    } catch {
      throw new ApiError('Unable to connect to the server to export CSV.', 0);
    }
    if (!res.ok) {
      throw new ApiError('Failed to export CSV report.', res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `campuspulse-operations-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  downloadPdfExport: async (filters: ReportFilterParams = {}): Promise<void> => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v && v !== 'ALL') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const headers: Record<string, string> = { 'X-Requested-With': 'CampusPulse' };
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    let res: Response;
    try {
      res = await fetch(`/api/analytics/export.pdf${suffix}`, { credentials: 'include', headers });
    } catch {
      throw new ApiError('Unable to connect to the server to export PDF.', 0);
    }
    if (!res.ok) {
      throw new ApiError('Failed to generate PDF report.', res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `campuspulse-operations-report-${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // Campus AI Assistant
  getAssistantMessages: () =>
    apiRequest<{ messages: AssistantMessage[] }>('/api/assistant/messages'),

  sendAssistantMessage: (message: string) =>
    apiRequest<{ userMessage: AssistantMessage; assistantMessage: AssistantMessage }>(
      '/api/assistant/chat',
      {
        method: 'POST',
        body: JSON.stringify({ message }),
        timeoutMs: AI_TIMEOUT_MS,
      }
    ),

  clearAssistantMessages: () =>
    apiRequest<{ ok: boolean }>('/api/assistant/messages', { method: 'DELETE' }),

  // Preventive Maintenance Scheduler
  getPreventiveSchedules: () =>
    apiRequest<{
      schedules: PreventiveSchedule[];
      recommendations: PreventiveRecommendation[];
    }>('/api/maintenance/schedules'),

  createPreventiveSchedule: (body: {
    title: string;
    description: string;
    buildingId: string;
    departmentId?: string | null;
    category: IssueCategory;
    assignedTo?: string | null;
    frequency: PreventiveFrequency;
    dueDate: string;
  }) =>
    apiRequest<{ schedule: PreventiveSchedule }>('/api/maintenance/schedules', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updatePreventiveSchedule: (
    scheduleId: string,
    body: {
      title?: string;
      description?: string;
      assignedTo?: string | null;
      departmentId?: string | null;
      dueDate?: string;
      frequency?: PreventiveFrequency;
      status?: Exclude<PreventiveStatus, 'OVERDUE'>;
    }
  ) =>
    apiRequest<{ schedule: PreventiveSchedule }>(`/api/maintenance/schedules/${scheduleId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  completePreventiveSchedule: (scheduleId: string, notes: string) =>
    apiRequest<{ schedule: PreventiveSchedule; nextCycleScheduled: boolean }>(
      `/api/maintenance/schedules/${scheduleId}/complete`,
      {
        method: 'POST',
        body: JSON.stringify({ notes }),
      }
    ),

  deletePreventiveSchedule: (scheduleId: string) =>
    apiRequest<{ ok: boolean }>(`/api/maintenance/schedules/${scheduleId}`, {
      method: 'DELETE',
    }),

  sendPreventiveReminders: () =>
    apiRequest<{ remindersSent: number }>('/api/maintenance/schedules/send-reminders', {
      method: 'POST',
    }),

  // Smart Notification Center
  getNotifications: (
    filters?: {
      unreadOnly?: boolean;
      category?: NotificationCategory | 'ALL';
    },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    if (filters?.unreadOnly) qs.set('unreadOnly', 'true');
    if (filters?.category && filters.category !== 'ALL') qs.set('category', filters.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{
      notifications: NotificationRecord[];
      unreadCount: number;
      preferences: NotificationPreferences;
    }>(`/api/notifications${suffix}`, { signal });
  },

  getNotificationPreferences: () =>
    apiRequest<{ preferences: NotificationPreferences }>('/api/notifications/preferences'),

  updateNotificationPreferences: (preferences: NotificationPreferences) =>
    apiRequest<{ preferences: NotificationPreferences }>('/api/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify(preferences),
    }),

  markNotificationRead: (notificationId: string) =>
    apiRequest<{ ok: boolean }>(`/api/notifications/${notificationId}/read`, { method: 'POST' }),

  markAllNotificationsRead: () =>
    apiRequest<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  // Authorized protected image blob loader with session-scoped deduplication cache
  fetchProtectedImage: async (filename: string): Promise<string> => {
    let blobPromise = protectedImageCache.get(filename);
    if (!blobPromise) {
      const headers: Record<string, string> = { 'X-Requested-With': 'CampusPulse' };
      if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
      blobPromise = (async () => {
        let res: Response;
        try {
          res = await fetch(`/api/uploads/${encodeURIComponent(filename)}`, {
            credentials: 'include',
            headers,
          });
        } catch {
          throw new ApiError('Unable to connect to the server to load image.', 0);
        }
        if (!res.ok) {
          throw new ApiError('Unable to load protected attachment.', res.status);
        }
        return res.blob();
      })();

      if (protectedImageCache.size >= MAX_CACHED_IMAGES) {
        const oldestKey = protectedImageCache.keys().next().value;
        if (oldestKey !== undefined) protectedImageCache.delete(oldestKey);
      }
      protectedImageCache.set(filename, blobPromise);
      blobPromise.catch(() => {
        if (protectedImageCache.get(filename) === blobPromise) {
          protectedImageCache.delete(filename);
        }
      });
    }

    const blob = await blobPromise;
    return URL.createObjectURL(blob);
  },
};
