import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import path from 'node:path';
import zlib from 'node:zlib';
import { z } from 'zod';
import type { AppDatabase } from './db.ts';
import type {
  AiAnalysisRow,
  AnalyticsIssueRow,
  BuildingRow,
  CollegeRow,
  CountRow,
  DepartmentRow,
  DuplicateCandidateRow,
  DuplicateLinkJoinedRow,
  IssueHistoryJoinedRow,
  IssueJoinedRow,
  NotificationPrefsRow,
  RawIssueRow,
  UserJoinedRow,
} from './dbTypes.ts';
import { TenantCache } from './services/tenantCache.ts';
import {
  createDefaultCollegeDetails,
  DEFAULT_ESCALATION_SETTINGS,
  DEFAULT_NOTIFICATION_PREFERENCES,
  DEFAULT_PRIORITY_CONFIG,
  ISSUE_CATEGORIES,
  type AiAnalysisRecord,
  type AnalyticsSummary,
  type Building,
  type College,
  type CollegeDetails,
  type CollegeJoinRequest,
  type Department,
  type InstitutionOnboardingRequest,
  type IssueCategory,
  type IssueHistoryRecord,
  type IssuePriority,
  type IssueRecord,
  type IssueStatus,
  type JoinRequestStatusView,
  type NotificationCategory,
  type NotificationPreferences,
  type PreventiveFrequency,
  type PreventiveRecommendation,
  type PreventiveSchedule,
  type PriorityConfig,
  type PublicCollegeSummary,
  type PublicUser,
  type ReportFilterParams,
  type UserRole,
} from '../src/shared/types.ts';
import {
  isValidEmail,
  validateInstitutionCodeFormat,
  validatePasswordStrength,
} from '../src/shared/validation.ts';
import { calculateCollegeAnalytics } from './rules/analyticsEngine.ts';
import { findPotentialDuplicates } from './rules/duplicateEngine.ts';
import {
  calculateSlaDueIso,
  evaluateDeterministicPriority,
  mergePriorityConfig,
  resolvePriorityWithSafetyGuard,
} from './rules/priorityEngine.ts';
import {
  assertSameCollege,
  canUserViewIssue,
  validateStatusTransition,
} from './rules/workflowEngine.ts';
import {
  analyzeIssueWithGemini,
  chatWithCampusAssistant,
  generateAdminInsightsWithGemini,
  type GeminiClientLike,
} from './services/geminiService.ts';
import { generateOperationsReportPdf } from './services/reportPdfService.ts';
import {
  createRateLimiter,
  escapeCsvCell,
  generateId,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  MAX_IMAGE_BYTES,
  resolveSafeUploadPath,
  saveValidatedImage,
  validateImageBuffer,
  verifyPassword,
} from './services/security.ts';

export interface AuthenticatedUser extends PublicUser {
  isDemoAccount: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      sessionTokenHash?: string;
    }
  }
}

export interface CreateAppOptions {
  db: AppDatabase;
  uploadsDir: string;
  geminiClientOverride?: GeminiClientLike;
  disableRateLimit?: boolean;
}

const SESSION_TTL_HOURS = 48;
const SESSION_COOKIE_NAME = 'campuspulse_sid';
const CATEGORY_VALUES = ISSUE_CATEGORIES.map((c) => c.value) as [IssueCategory, ...IssueCategory[]];

function parseCookies(headerValue: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!headerValue) return cookies;
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, rawToken: string) {
  const maxAge = SESSION_TTL_HOURS * 3600;
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAge}`,
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function passesCookieCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'CampusPulse') return true;
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

const ISSUE_CATEGORY_VALUES = [
  'ELECTRICAL',
  'PLUMBING',
  'HVAC',
  'IT_AV',
  'STRUCTURAL',
  'SAFETY_HAZARD',
  'SANITATION',
  'LAB_EQUIPMENT',
  'FURNITURE',
  'ACCESSIBILITY',
  'OTHER',
] as const;

const PRIORITY_VALUES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;

const STATUS_VALUES = [
  'REPORTED',
  'UNDER_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
  'CONFIRMED_CLOSED',
  'REOPENED',
  'REJECTED',
  'CANCELLED',
] as const;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES + 1024, // allow validation helper to return crisp 400 error
    files: 1,
  },
});

function parsePriorityConfig(raw: string | null | undefined): PriorityConfig {
  if (!raw) return { ...DEFAULT_PRIORITY_CONFIG };
  try {
    return mergePriorityConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PRIORITY_CONFIG };
  }
}

function parseCollegeDetails(raw: string | null | undefined): CollegeDetails {
  const defaults = createDefaultCollegeDetails();
  if (!raw) return defaults;
  try {
    const parsed = JSON.parse(raw) as Partial<CollegeDetails>;
    const savedCatMap = new Map<string, any>();
    if (Array.isArray(parsed.categories)) {
      for (const c of parsed.categories) {
        if (c && typeof c.code === 'string') {
          savedCatMap.set(c.code, c);
        }
      }
    }
    const categories = ISSUE_CATEGORIES.map((base) => {
      const saved = savedCatMap.get(base.value);
      return {
        code: base.value,
        label:
          saved && typeof saved.label === 'string' && saved.label.trim().length >= 2
            ? saved.label.trim().slice(0, 80)
            : base.label,
        enabled: saved && typeof saved.enabled === 'boolean' ? saved.enabled : true,
        defaultDepartmentId:
          saved && typeof saved.defaultDepartmentId === 'string' && saved.defaultDepartmentId.trim()
            ? saved.defaultDepartmentId.trim()
            : null,
      };
    });
    const esc: Partial<CollegeDetails['escalationSettings']> = parsed.escalationSettings || {};
    return {
      tagline: typeof parsed.tagline === 'string' ? parsed.tagline.slice(0, 180) : '',
      website: typeof parsed.website === 'string' ? parsed.website.slice(0, 200) : '',
      supportEmail: typeof parsed.supportEmail === 'string' ? parsed.supportEmail.slice(0, 150) : '',
      campusAddress: typeof parsed.campusAddress === 'string' ? parsed.campusAddress.slice(0, 240) : '',
      categories,
      escalationSettings: {
        autoEscalateHoursOverdue:
          typeof esc.autoEscalateHoursOverdue === 'number' &&
          esc.autoEscalateHoursOverdue >= 1 &&
          esc.autoEscalateHoursOverdue <= 720
            ? Math.round(esc.autoEscalateHoursOverdue)
            : DEFAULT_ESCALATION_SETTINGS.autoEscalateHoursOverdue,
        notifyAdminOnCritical:
          typeof esc.notifyAdminOnCritical === 'boolean'
            ? esc.notifyAdminOnCritical
            : DEFAULT_ESCALATION_SETTINGS.notifyAdminOnCritical,
        requirePhotoForResolution:
          typeof esc.requirePhotoForResolution === 'boolean'
            ? esc.requirePhotoForResolution
            : DEFAULT_ESCALATION_SETTINGS.requirePhotoForResolution,
        allowStudentSelfRegister:
          typeof esc.allowStudentSelfRegister === 'boolean'
            ? esc.allowStudentSelfRegister
            : DEFAULT_ESCALATION_SETTINGS.allowStudentSelfRegister,
      },
    };
  } catch {
    return defaults;
  }
}

function mapUserRow(row: UserJoinedRow): AuthenticatedUser {
  return {
    userId: row.user_id,
    collegeId: row.college_id ?? null,
    collegeName: row.college_name ?? null,
    institutionCode: row.institution_code ?? null,
    isDemoCollege: Boolean(row.college_is_demo),
    name: row.name,
    email: row.email,
    role: row.role,
    departmentId: row.department_id ?? null,
    departmentName: row.department_name ?? null,
    status: row.status,
    isDemoAccount: Boolean(row.is_demo_account),
    createdAt: row.created_at,
  };
}

function mapCollegeRow(row: CollegeRow): College {
  return {
    collegeId: row.college_id,
    name: row.name,
    institutionCode: row.institution_code,
    status: row.status,
    isDemo: Boolean(row.is_demo),
    logoFilename: row.logo_filename ?? null,
    details: parseCollegeDetails(row.details_json),
    priorityConfig: parsePriorityConfig(row.priority_config_json),
    createdAt: row.created_at,
  };
}

const CLOSED_ISSUE_STATUSES = new Set<IssueStatus>([
  'RESOLVED',
  'CONFIRMED_CLOSED',
  'REJECTED',
  'CANCELLED',
]);

function mapIssueRow(row: IssueJoinedRow, nowMs: number = Date.now()): IssueRecord {
  const isOverdue = !CLOSED_ISSUE_STATUSES.has(row.status) && new Date(row.sla_due_at).getTime() < nowMs;
  return {
    issueId: row.issue_id,
    collegeId: row.college_id,
    isDemo: Boolean(row.college_is_demo),
    reporterId: row.reporter_id,
    reporterName: row.reporter_name,
    reporterRole: row.reporter_role,
    title: row.title,
    description: row.description,
    category: row.category,
    buildingId: row.building_id,
    buildingName: row.building_name,
    locationDetails: row.location_details,
    affectedPeople: row.affected_people,
    affectsTeaching: Boolean(row.affects_teaching),
    safetyFlag: Boolean(row.safety_flag),
    reportedSeverity: row.reported_severity,
    priority: row.priority,
    priorityScore: row.priority_score,
    priorityExplanation: row.priority_explanation,
    safetyEscalationRequired: Boolean(row.safety_escalation_required),
    status: row.status,
    assignedDepartmentId: row.assigned_department_id ?? null,
    assignedDepartmentName: row.assigned_department_name ?? null,
    assignedTo: row.assigned_to ?? null,
    assignedToName: row.assigned_to_name ?? null,
    imageFilename: row.image_filename ?? null,
    resolutionImageFilename: row.resolution_image_filename ?? null,
    resolutionNotes: row.resolution_notes ?? null,
    feedbackRating: row.feedback_rating ?? null,
    feedbackComment: row.feedback_comment ?? null,
    slaDueAt: row.sla_due_at,
    isOverdue,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? null,
    closedAt: row.closed_at ?? null,
  };
}

export function createApp(options: CreateAppOptions) {
  const { db, uploadsDir, geminiClientOverride, disableRateLimit } = options;
  fs.mkdirSync(uploadsDir, { recursive: true });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Lightweight gzip compression for JSON & text payloads >= 1 KiB (skips /api/auth and binary streams)
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/auth')) {
      return next();
    }
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!acceptEncoding.includes('gzip')) {
      return next();
    }
    res.vary('Accept-Encoding');
    const origSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (
        res.headersSent ||
        res.getHeader('Content-Encoding') ||
        body === undefined ||
        body === null
      ) {
        return origSend(body as never);
      }
      const contentType = String(res.getHeader('Content-Type') || '');
      const isCompressible =
        contentType.includes('application/json') ||
        contentType.includes('text/') ||
        contentType.includes('javascript') ||
        contentType.includes('svg+xml');
      if (!isCompressible) {
        return origSend(body as never);
      }
      const rawBuffer = Buffer.isBuffer(body)
        ? body
        : typeof body === 'string'
          ? Buffer.from(body, 'utf8')
          : null;
      if (!rawBuffer || rawBuffer.length < 1024) {
        return origSend(body as never);
      }
      const compressed = zlib.gzipSync(rawBuffer, { level: 6 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', String(compressed.length));
      res.end(compressed);
      return res;
    }) as Response['send'];
    return next();
  });

  // Strictly collegeId-scoped bounded read cache with automatic invalidation on successful writes
  const tenantCache = new TenantCache({ maxEntries: 300, defaultTtlMs: 45_000 });
  let lastSessionPruneAt = 0;

  // Prevent browser/proxy caching on authentication endpoints & auto-invalidate college cache after mutations
  app.use('/api/auth', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  app.use('/api', (req, res, next) => {
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.method !== 'OPTIONS' &&
      !req.path.startsWith('/assistant/') &&
      req.path !== '/issues/check-duplicates'
    ) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          if (req.user?.collegeId) {
            tenantCache.invalidateCollege(req.user.collegeId);
          } else if (req.path.startsWith('/super-admin/colleges')) {
            tenantCache.clear();
          }
        }
      });
    }
    next();
  });

  const noopMiddleware = (_req: Request, _res: Response, next: NextFunction) => next();

  const authRateLimit = disableRateLimit
    ? noopMiddleware
    : createRateLimiter({
        windowMs: 60_000,
        maxRequests: 30,
        message: 'Too many authentication attempts. Please wait a minute.',
      });

  const aiRateLimit = disableRateLimit
    ? noopMiddleware
    : createRateLimiter({
        windowMs: 60_000,
        maxRequests: 15,
        message: 'AI endpoint rate limit reached. Please wait a moment.',
      });

  // Helper: issue a server-side session token (with throttled expired-session pruning)
  function createSessionForUser(userId: string): string {
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const now = new Date();
    const nowIso = now.toISOString();
    if (now.getTime() - lastSessionPruneAt > 5 * 60_000) {
      lastSessionPruneAt = now.getTime();
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso);
    }
    const expiresAt = new Date(now.getTime() + SESSION_TTL_HOURS * 3600 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, userId, expiresAt, nowIso);
    return rawToken;
  }

  function loadUserById(userId: string): AuthenticatedUser | null {
    const row = db
      .prepare(`
        SELECT u.*, c.name AS college_name, c.institution_code, c.is_demo AS college_is_demo,
               c.status AS college_status, d.name AS department_name
        FROM users u
        LEFT JOIN colleges c ON c.college_id = u.college_id
        LEFT JOIN departments d ON d.department_id = u.department_id
        WHERE u.user_id = ?
      `)
      .get(userId) as UserJoinedRow | undefined;
    if (!row) return null;
    if (row.status !== 'ACTIVE') return null;
    if (row.college_id && row.college_status !== 'ACTIVE') return null;
    return mapUserRow(row);
  }

  function getUserNotificationPreferences(userId: string): NotificationPreferences {
    const row = db
      .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
      .get(userId) as NotificationPrefsRow | undefined;
    if (!row) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    return {
      statusUpdates: Boolean(row.status_updates),
      assignments: Boolean(row.assignments),
      escalations: Boolean(row.escalations),
      maintenanceReminders: Boolean(row.maintenance_reminders),
      feedbackUpdates: Boolean(row.feedback_updates),
    };
  }

  // Helper: notification writer (respects per-user notification preferences)
  function notifyUser(
    collegeId: string,
    userId: string,
    issueId: string | null,
    message: string,
    category: NotificationCategory = 'STATUS_UPDATE'
  ) {
    const prefs = getUserNotificationPreferences(userId);
    if (category === 'STATUS_UPDATE' && !prefs.statusUpdates) return;
    if (category === 'ASSIGNMENT' && !prefs.assignments) return;
    if (category === 'ESCALATION' && !prefs.escalations) return;
    if (category === 'MAINTENANCE' && !prefs.maintenanceReminders) return;
    if (category === 'FEEDBACK' && !prefs.feedbackUpdates) return;

    db.prepare(`
      INSERT INTO notifications (notification_id, college_id, user_id, issue_id, category, message, read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(generateId('NOTIF'), collegeId, userId, issueId, category, message, new Date().toISOString());
  }

  function notifyCollegeAdmins(
    collegeId: string,
    issueId: string | null,
    message: string,
    excludeUserId?: string,
    category: NotificationCategory = 'STATUS_UPDATE'
  ) {
    const admins = db
      .prepare(`SELECT user_id FROM users WHERE college_id = ? AND role = 'COLLEGE_ADMIN' AND status = 'ACTIVE'`)
      .all(collegeId) as { user_id: string }[];
    for (const admin of admins) {
      if (excludeUserId && admin.user_id === excludeUserId) continue;
      notifyUser(collegeId, admin.user_id, issueId, message, category);
    }
  }

  function recordHistory(params: {
    collegeId: string;
    issueId: string;
    actorId: string;
    action: string;
    oldValue?: string | null;
    newValue?: string | null;
    reason?: string | null;
    idempotencyKey?: string | null;
  }): boolean {
    if (params.idempotencyKey) {
      const existing = db
        .prepare('SELECT history_id FROM issue_history WHERE issue_id = ? AND idempotency_key = ?')
        .get(params.issueId, params.idempotencyKey);
      if (existing) return false;
    }
    db.prepare(`
      INSERT INTO issue_history (
        history_id, college_id, issue_id, actor_id, action, old_value, new_value, reason, idempotency_key, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateId('HIST'),
      params.collegeId,
      params.issueId,
      params.actorId,
      params.action,
      params.oldValue ?? null,
      params.newValue ?? null,
      params.reason ?? null,
      params.idempotencyKey ?? null,
      new Date().toISOString()
    );
    return true;
  }

  function recordPlatformAudit(actorId: string, targetCollegeId: string | null, action: string, details: string) {
    db.prepare(`
      INSERT INTO platform_audit_logs (audit_id, actor_id, target_college_id, action, details, timestamp)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(generateId('AUD'), actorId, targetCollegeId, action, details, new Date().toISOString());
  }

  // Auth Middleware — strictly resolves identity from server session in a single JOIN query
  function requireAuth(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';

    const rawToken = bearer || cookieToken;
    const usingCookieAuth = !bearer && Boolean(cookieToken);

    if (!rawToken) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (usingCookieAuth && !passesCookieCsrfCheck(req)) {
      return res.status(403).json({ error: 'Cross-site request blocked. Please reload and try again.' });
    }

    const tokenHash = hashSessionToken(rawToken);
    const row = db
      .prepare(`
        SELECT s.expires_at AS session_expires_at,
               u.*, c.name AS college_name, c.institution_code, c.is_demo AS college_is_demo,
               c.status AS college_status, d.name AS department_name
        FROM sessions s
        JOIN users u ON u.user_id = s.user_id
        LEFT JOIN colleges c ON c.college_id = u.college_id
        LEFT JOIN departments d ON d.department_id = u.department_id
        WHERE s.token_hash = ?
      `)
      .get(tokenHash) as (UserJoinedRow & { session_expires_at: string }) | undefined;

    if (!row) {
      if (usingCookieAuth) clearSessionCookie(req, res);
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }
    if (new Date(row.session_expires_at).getTime() < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      if (usingCookieAuth) clearSessionCookie(req, res);
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    if (row.status !== 'ACTIVE' || (row.college_id && row.college_status !== 'ACTIVE')) {
      if (usingCookieAuth) clearSessionCookie(req, res);
      return res.status(403).json({ error: 'Account or institution is currently inactive.' });
    }

    req.user = mapUserRow(row);
    req.sessionTokenHash = tokenHash;
    return next();
  }

  function requireRole(...roles: UserRole[]) {
    return (req: Request, res: Response, next: NextFunction) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      if (!roles.includes(req.user.role)) {
        return res.status(403).json({ error: 'You do not have permission to perform this action.' });
      }
      return next();
    };
  }

  // ==================== HEALTH & BOOTSTRAP STATUS ====================

  app.get('/api/health', (_req, res) => {
    let dbOk = true;
    try {
      db.prepare('SELECT 1').get();
    } catch {
      dbOk = false;
    }
    const realSuperAdminExists = Boolean(
      db
        .prepare(`SELECT 1 FROM users WHERE role = 'SUPER_ADMIN' AND is_demo_account = 0 LIMIT 1`)
        .get()
    );
    res.json({
      status: dbOk ? 'ok' : 'degraded',
      database: dbOk ? 'OK' : 'ERROR',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY || geminiClientOverride),
      needsSuperAdminBootstrap: !realSuperAdminExists,
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  // ==================== AUTHENTICATION ====================

  // First-run Platform Super Admin bootstrap (one-time claim, no hardcoded prod credentials)
  app.post('/api/auth/bootstrap-super-admin', authRateLimit, (req, res) => {
    const existing = db
      .prepare(`SELECT 1 FROM users WHERE role = 'SUPER_ADMIN' AND is_demo_account = 0 LIMIT 1`)
      .get();
    if (existing) {
      return res.status(409).json({ error: 'Platform Super Admin has already been initialized.' });
    }

    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      email: z.string().trim().email().max(150),
      password: z.string().min(8).max(128),
      bootstrapSecret: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid name, email, and password (minimum 8 characters).' });
    }

    const passwordCheck = validatePasswordStrength(parsed.data.password);
    if (!passwordCheck.valid) {
      return res.status(400).json({ error: passwordCheck.message });
    }

    const configuredSecret = (process.env.SUPER_ADMIN_BOOTSTRAP_SECRET || '').trim();
    if (configuredSecret && parsed.data.bootstrapSecret !== configuredSecret) {
      return res.status(403).json({ error: 'Invalid bootstrap secret.' });
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const emailConflict = db.prepare('SELECT 1 FROM users WHERE email = ?').get(normalizedEmail);
    if (emailConflict) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const userId = generateId('USR');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account, created_at)
      VALUES (?, NULL, ?, ?, ?, 'SUPER_ADMIN', NULL, 'ACTIVE', 0, ?)
    `).run(userId, parsed.data.name, normalizedEmail, hashPassword(parsed.data.password), now);

    recordPlatformAudit(userId, null, 'SUPER_ADMIN_BOOTSTRAPPED', `Initialized platform super admin account ${normalizedEmail}`);

    const token = createSessionForUser(userId);
    setSessionCookie(req, res, token);
    res.setHeader('Cache-Control', 'no-store');
    const user = loadUserById(userId)!;
    return res.status(201).json({ token, user });
  });

  // ==================== PUBLIC COLLEGE DIRECTORY, CODE VALIDATION & ONBOARDING ====================

  function buildPublicCollegeSummary(
    collegeRow: CollegeRow,
    preloadedDepartments?: { departmentId: string; name: string }[]
  ): PublicCollegeSummary {
    const departments =
      preloadedDepartments ??
      (
        db
          .prepare('SELECT department_id, name FROM departments WHERE college_id = ? ORDER BY name ASC')
          .all(collegeRow.college_id) as Array<{ department_id: string; name: string }>
      ).map((d) => ({ departmentId: d.department_id, name: d.name }));
    return {
      collegeId: collegeRow.college_id,
      name: collegeRow.name,
      institutionCode: collegeRow.institution_code,
      status: collegeRow.status,
      isDemo: Boolean(collegeRow.is_demo),
      departments,
    };
  }

  app.get('/api/public/colleges', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const includeDemo = req.query.includeDemo === 'true';

    let rows: CollegeRow[];
    if (q) {
      const pattern = `%${q}%`;
      rows = db
        .prepare(`
          SELECT * FROM colleges
          WHERE (${includeDemo ? '1 = 1' : 'is_demo = 0'})
            AND (name LIKE ? COLLATE NOCASE OR institution_code LIKE ? COLLATE NOCASE)
          ORDER BY status ASC, name ASC
          LIMIT 50
        `)
        .all(pattern, pattern) as CollegeRow[];
    } else {
      rows = db
        .prepare(`
          SELECT * FROM colleges
          WHERE ${includeDemo ? '1 = 1' : 'is_demo = 0'}
          ORDER BY status ASC, name ASC
          LIMIT 50
        `)
        .all() as CollegeRow[];
    }

    // Batch-fetch departments for all returned colleges in 1 query (eliminates N+1 query pattern)
    const deptByCollege = new Map<string, { departmentId: string; name: string }[]>();
    if (rows.length > 0) {
      const placeholders = rows.map(() => '?').join(', ');
      const deptRows = db
        .prepare(
          `SELECT college_id, department_id, name FROM departments WHERE college_id IN (${placeholders}) ORDER BY name ASC`
        )
        .all(...rows.map((r) => r.college_id)) as Array<{
        college_id: string;
        department_id: string;
        name: string;
      }>;
      for (const d of deptRows) {
        const list = deptByCollege.get(d.college_id) ?? [];
        list.push({ departmentId: d.department_id, name: d.name });
        deptByCollege.set(d.college_id, list);
      }
    }

    const demoCount =
      (db.prepare('SELECT COUNT(*) AS cnt FROM colleges WHERE is_demo = 1').get() as CountRow | undefined)
        ?.cnt || 0;
    return res.json({
      colleges: rows.map((row) =>
        buildPublicCollegeSummary(row, deptByCollege.get(row.college_id) ?? [])
      ),
      hasDemoColleges: Number(demoCount) > 0,
    });
  });

  app.post('/api/public/colleges/validate-code', authRateLimit, (req, res) => {
    const schema = z.object({
      institutionCode: z.string().trim().min(2).max(32),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || !validateInstitutionCodeFormat(parsed.data.institutionCode)) {
      return res.status(400).json({
        valid: false,
        reason: 'INVALID_FORMAT',
        error: 'Enter a valid institution code (letters, numbers, hyphens, or underscores).',
      });
    }

    const code = parsed.data.institutionCode.toUpperCase();
    const row = db
      .prepare('SELECT * FROM colleges WHERE UPPER(institution_code) = ?')
      .get(code) as any;

    if (!row) {
      return res.status(404).json({
        valid: false,
        reason: 'NOT_FOUND',
        error: `No registered college matches institution code "${code}". Check with your college administrator.`,
      });
    }

    const summary = buildPublicCollegeSummary(row);
    if (row.is_demo === 1) {
      return res.status(400).json({
        valid: false,
        reason: 'DEMO_COLLEGE',
        college: summary,
        error: 'This code belongs to a Demo Sandbox college. Use the Demo Sandbox below to explore it instead of registering.',
      });
    }
    if (row.status !== 'ACTIVE') {
      return res.status(403).json({
        valid: false,
        reason: 'SUSPENDED',
        college: summary,
        error: `${row.name} is currently suspended and cannot accept new registrations.`,
      });
    }

    return res.json({ valid: true, college: summary });
  });

  // Real institutional registration (Student or Faculty joining an active non-demo college by institutionCode or collegeId)
  app.post('/api/auth/register', authRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawRole = typeof req.body?.role === 'string' ? req.body.role.trim().toUpperCase() : '';
    if (rawRole === 'SUPER_ADMIN' || rawRole === 'COLLEGE_ADMIN') {
      return res.status(403).json({
        error: 'Administrator accounts cannot be self-registered. Submit an Institution Onboarding Request for platform review.',
      });
    }
    if (rawRole === 'MAINTENANCE') {
      return res.status(400).json({
        error: 'Maintenance staff accounts require college administrator approval. Submit a College Join Request instead.',
      });
    }

    const schema = z
      .object({
        name: z.string().trim().min(2).max(100),
        email: z.string().trim().email().max(150),
        password: z.string().min(8).max(128),
        institutionCode: z.string().trim().min(2).max(32).optional(),
        collegeId: z.string().trim().min(1).max(64).optional(),
        role: z.enum(['STUDENT', 'FACULTY']),
        departmentId: z.string().trim().nullable().optional(),
      })
      .refine((v) => Boolean(v.institutionCode || v.collegeId), {
        message: 'Select a college or enter an institution code.',
      });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Provide a valid full name, email, institution code, role, and password (minimum 8 characters).',
      });
    }

    const passwordCheck = validatePasswordStrength(parsed.data.password);
    if (!passwordCheck.valid) {
      return res.status(400).json({ error: passwordCheck.message });
    }

    let college: { college_id: string; status: string; is_demo: number; details_json: string | null } | undefined;
    if (parsed.data.institutionCode) {
      const code = parsed.data.institutionCode.toUpperCase();
      college = db
        .prepare('SELECT college_id, status, is_demo, details_json FROM colleges WHERE UPPER(institution_code) = ?')
        .get(code) as { college_id: string; status: string; is_demo: number; details_json: string | null } | undefined;
    } else if (parsed.data.collegeId) {
      college = db
        .prepare('SELECT college_id, status, is_demo, details_json FROM colleges WHERE college_id = ?')
        .get(parsed.data.collegeId) as { college_id: string; status: string; is_demo: number; details_json: string | null } | undefined;
    }

    if (!college) {
      return res.status(404).json({ error: 'Institution code not found. Contact your college administrator.' });
    }
    if (college.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'This institution is currently suspended.' });
    }
    if (college.is_demo === 1) {
      return res.status(400).json({ error: 'Use the Demo Sandbox to explore demo colleges instead of creating a production account.' });
    }
    const collegeDetails = parseCollegeDetails(college.details_json);
    if (!collegeDetails.escalationSettings.allowStudentSelfRegister) {
      return res.status(403).json({
        error: 'Direct self-registration is disabled for this college. Please submit a College Join Request for administrator approval.',
      });
    }

    let departmentId: string | null = parsed.data.departmentId ? parsed.data.departmentId : null;
    if (departmentId) {
      const dept = db
        .prepare('SELECT college_id FROM departments WHERE department_id = ?')
        .get(departmentId) as { college_id: string } | undefined;
      if (!dept || !assertSameCollege(college.college_id, dept.college_id)) {
        return res.status(400).json({ error: 'Selected department does not belong to this institution.' });
      }
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const exists = db.prepare('SELECT 1 FROM users WHERE email = ?').get(normalizedEmail);
    if (exists) {
      return res.status(409).json({ error: 'An account with this email is already registered.' });
    }

    const userId = generateId('USR');
    db.prepare(`
      INSERT INTO users (user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0, ?)
    `).run(
      userId,
      college.college_id,
      parsed.data.name,
      normalizedEmail,
      hashPassword(parsed.data.password),
      parsed.data.role,
      departmentId,
      new Date().toISOString()
    );

    const token = createSessionForUser(userId);
    setSessionCookie(req, res, token);
    const user = loadUserById(userId)!;
    return res.status(201).json({ token, user });
  });

  // Submit a College Join Request (requires College Admin approval — supports STUDENT, FACULTY, MAINTENANCE)
  app.post('/api/auth/join-requests', authRateLimit, (req, res) => {
    const rawRole = typeof req.body?.requestedRole === 'string' ? req.body.requestedRole.toUpperCase() : '';
    if (rawRole === 'SUPER_ADMIN' || rawRole === 'COLLEGE_ADMIN') {
      return res.status(403).json({
        error: 'Administrator roles cannot be requested through college join requests.',
      });
    }

    const schema = z.object({
      collegeId: z.string().trim().min(1),
      name: z.string().trim().min(2).max(100),
      email: z.string().trim().email().max(150),
      password: z.string().min(8).max(128),
      requestedRole: z.enum(['STUDENT', 'FACULTY', 'MAINTENANCE']),
      departmentId: z.string().trim().nullable().optional(),
      notes: z.string().trim().max(400).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Complete all required fields with a valid email and password.' });
    }

    const passwordCheck = validatePasswordStrength(parsed.data.password);
    if (!passwordCheck.valid) {
      return res.status(400).json({ error: passwordCheck.message });
    }

    const college = db
      .prepare('SELECT college_id, name, institution_code, status, is_demo FROM colleges WHERE college_id = ?')
      .get(parsed.data.collegeId) as any;

    if (!college) {
      return res.status(404).json({ error: 'Selected college was not found.' });
    }
    if (college.is_demo === 1) {
      return res.status(400).json({ error: 'Demo colleges do not accept join requests. Use the Demo Sandbox instead.' });
    }
    if (college.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'This college is currently suspended and cannot accept join requests.' });
    }

    let departmentId: string | null = parsed.data.departmentId ? parsed.data.departmentId : null;
    if (departmentId) {
      const dept = db
        .prepare('SELECT college_id FROM departments WHERE department_id = ?')
        .get(departmentId) as { college_id: string } | undefined;
      if (!dept || !assertSameCollege(college.college_id, dept.college_id)) {
        return res.status(400).json({ error: 'Selected department does not belong to the chosen college.' });
      }
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(normalizedEmail)) {
      return res.status(409).json({ error: 'An account with this email is already registered. Please sign in.' });
    }
    const duplicatePending = db
      .prepare(`SELECT 1 FROM college_join_requests WHERE email = ? AND college_id = ? AND status = 'PENDING'`)
      .get(normalizedEmail, college.college_id);
    if (duplicatePending) {
      return res.status(409).json({ error: 'You already have a pending join request for this college.' });
    }

    const requestId = generateId('JREQ');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO college_join_requests (
        request_id, college_id, name, email, password_hash, requested_role, department_id, notes, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
    `).run(
      requestId,
      college.college_id,
      parsed.data.name,
      normalizedEmail,
      hashPassword(parsed.data.password),
      parsed.data.requestedRole,
      departmentId,
      parsed.data.notes || '',
      now
    );

    notifyCollegeAdmins(
      college.college_id,
      null,
      `New ${parsed.data.requestedRole.toLowerCase()} join request from ${parsed.data.name} (${normalizedEmail}) awaiting approval.`
    );

    const view: JoinRequestStatusView = {
      requestId,
      collegeId: college.college_id,
      collegeName: college.name,
      institutionCode: college.institution_code,
      requestedRole: parsed.data.requestedRole,
      status: 'PENDING',
      reviewNote: null,
      createdAt: now,
      reviewedAt: null,
    };

    return res.status(201).json({
      request: view,
      message: `Join request submitted to ${college.name}. You can sign in once a College Administrator approves it.`,
    });
  });

  app.get('/api/auth/join-requests/status', authRateLimit, (req, res) => {
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    const emailSchema = z.string().email();
    if (!emailSchema.safeParse(email).success) {
      return res.status(400).json({ error: 'Provide a valid email address to check request status.' });
    }

    const rows = db
      .prepare(`
        SELECT r.request_id, r.college_id, r.requested_role, r.status, r.review_note, r.created_at, r.reviewed_at,
               c.name AS college_name, c.institution_code
        FROM college_join_requests r
        JOIN colleges c ON c.college_id = r.college_id
        WHERE r.email = ?
        ORDER BY r.created_at DESC
        LIMIT 10
      `)
      .all(email) as any[];

    const requests: JoinRequestStatusView[] = rows.map((r) => ({
      requestId: r.request_id,
      collegeId: r.college_id,
      collegeName: r.college_name,
      institutionCode: r.institution_code,
      requestedRole: r.requested_role,
      status: r.status,
      reviewNote: r.review_note ?? null,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at ?? null,
    }));

    return res.json({ requests });
  });

  // Submit New Institution Onboarding Request (reviewed by Platform Super Admin before college or admin creation)
  app.post('/api/public/institution-requests', authRateLimit, (req, res) => {
    const schema = z.object({
      collegeName: z.string().trim().min(3).max(120),
      institutionCode: z
        .string()
        .trim()
        .min(2)
        .max(32)
        .regex(/^[A-Za-z0-9_-]+$/, 'Institution code may only contain letters, numbers, hyphens, and underscores.'),
      adminName: z.string().trim().min(2).max(100),
      adminEmail: z.string().trim().email().max(150),
      adminPassword: z.string().min(8).max(128),
      notes: z.string().trim().max(500).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Provide valid institution and administrator details.' });
    }

    const passwordCheck = validatePasswordStrength(parsed.data.adminPassword);
    if (!passwordCheck.valid) {
      return res.status(400).json({ error: passwordCheck.message });
    }

    const code = parsed.data.institutionCode.toUpperCase();
    const email = parsed.data.adminEmail.toLowerCase();

    if (db.prepare('SELECT 1 FROM colleges WHERE UPPER(institution_code) = ?').get(code)) {
      return res.status(409).json({ error: `Institution code ${code} is already registered.` });
    }
    if (
      db
        .prepare(`SELECT 1 FROM institution_onboarding_requests WHERE UPPER(institution_code) = ? AND status = 'PENDING'`)
        .get(code)
    ) {
      return res.status(409).json({ error: `An onboarding request for institution code ${code} is already pending review.` });
    }
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      return res.status(409).json({ error: 'This administrator email is already associated with an existing account.' });
    }
    if (
      db
        .prepare(`SELECT 1 FROM institution_onboarding_requests WHERE admin_email = ? AND status = 'PENDING'`)
        .get(email)
    ) {
      return res.status(409).json({ error: 'An onboarding request for this email is already pending review.' });
    }

    const onboardingId = generateId('ONB');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO institution_onboarding_requests (
        onboarding_id, college_name, institution_code, admin_name, admin_email, admin_password_hash, notes, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
    `).run(
      onboardingId,
      parsed.data.collegeName,
      code,
      parsed.data.adminName,
      email,
      hashPassword(parsed.data.adminPassword),
      parsed.data.notes || '',
      now
    );

    const requestRecord: InstitutionOnboardingRequest = {
      onboardingId,
      collegeName: parsed.data.collegeName,
      institutionCode: code,
      adminName: parsed.data.adminName,
      adminEmail: email,
      notes: parsed.data.notes || '',
      status: 'PENDING',
      reviewedBy: null,
      reviewNote: null,
      createdCollegeId: null,
      createdAt: now,
      reviewedAt: null,
    };

    return res.status(201).json({
      request: requestRecord,
      message: `Institution onboarding request for ${parsed.data.collegeName} (${code}) has been submitted for Platform Super Admin approval.`,
    });
  });

  // Public Contact Inquiry persistence
  app.post('/api/public/contact', authRateLimit, (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      email: z.string().trim().email().max(150),
      institution: z.string().trim().max(120).optional().default(''),
      message: z.string().trim().min(10).max(2000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide your name, a valid email, and a message (at least 10 characters).' });
    }

    const inquiryId = generateId('INQ');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO contact_inquiries (inquiry_id, name, email, institution, message, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      inquiryId,
      parsed.data.name,
      parsed.data.email.toLowerCase(),
      parsed.data.institution || '',
      parsed.data.message,
      now
    );

    return res.status(201).json({
      inquiryId,
      submittedAt: now,
      message: 'Your message has been recorded. Our campus onboarding team will respond shortly.',
    });
  });

  // Real email/password login (never logs into isolated demo sandbox accounts)
  app.post('/api/auth/login', authRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const schema = z.object({
      email: z.string().trim().email(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid email address and password.' });
    }

    const row = db
      .prepare(`
        SELECT u.*, c.status AS college_status
        FROM users u
        LEFT JOIN colleges c ON c.college_id = u.college_id
        WHERE u.email = ?
      `)
      .get(parsed.data.email.toLowerCase()) as any;

    if (row && row.is_demo_account === 1) {
      return res.status(401).json({
        error:
          'This email belongs to an isolated Demo Sandbox persona. Select that role in the Demo Sandbox panel to enter without a password, or sign in with your registered institutional account.',
      });
    }

    if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (row.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'Your account has been suspended.' });
    }
    if (row.college_id && row.college_status !== 'ACTIVE') {
      return res.status(403).json({ error: 'Your institution is currently suspended.' });
    }

    const token = createSessionForUser(row.user_id);
    setSessionCookie(req, res, token);
    const user = loadUserById(row.user_id)!;
    return res.json({ token, user });
  });

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
    const usingCookieAuth = !bearer && Boolean(cookieToken);

    if (usingCookieAuth && !passesCookieCsrfCheck(req)) {
      return res.status(403).json({ error: 'Cross-site request blocked.' });
    }
    const tokensToRevoke = new Set<string>();
    if (bearer) tokensToRevoke.add(bearer);
    if (cookieToken) tokensToRevoke.add(cookieToken);
    for (const rawToken of tokensToRevoke) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(rawToken));
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ user: req.user });
  });

  app.patch('/api/auth/profile', requireAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const schema = z.object({
      name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(100),
      departmentId: z.string().trim().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid profile details.',
      });
    }

    const activeUser = req.user!;
    let nextDepartmentId: string | null = activeUser.departmentId;

    if (parsed.data.departmentId !== undefined) {
      if (activeUser.role === 'SUPER_ADMIN' || !activeUser.collegeId) {
        nextDepartmentId = null;
      } else if (parsed.data.departmentId === null || parsed.data.departmentId === '') {
        nextDepartmentId = null;
      } else {
        const dept = db
          .prepare(
            'SELECT department_id FROM departments WHERE department_id = ? AND college_id = ?'
          )
          .get(parsed.data.departmentId, activeUser.collegeId) as any;
        if (!dept) {
          return res.status(400).json({
            error: 'Selected department does not belong to your college.',
          });
        }
        nextDepartmentId = dept.department_id;
      }
    }

    db.prepare('UPDATE users SET name = ?, department_id = ? WHERE user_id = ?').run(
      parsed.data.name,
      nextDepartmentId,
      activeUser.userId
    );

    const updatedUser = loadUserById(activeUser.userId)!;
    return res.json({ user: updatedUser });
  });

  app.post('/api/auth/change-password', requireAuth, authRateLimit, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const activeUser = req.user!;
    if (activeUser.isDemoAccount) {
      return res.status(403).json({
        error:
          'Demo Sandbox accounts use passwordless role switching and cannot have their passwords changed.',
      });
    }

    const schema = z.object({
      currentPassword: z.string().min(1, 'Current password is required.'),
      newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Provide your current and new password.',
      });
    }

    const strengthCheck = validatePasswordStrength(parsed.data.newPassword);
    if (!strengthCheck.valid) {
      return res.status(400).json({ error: strengthCheck.message });
    }

    if (parsed.data.currentPassword === parsed.data.newPassword) {
      return res.status(400).json({
        error: 'New password must be different from your current password.',
      });
    }

    const row = db
      .prepare('SELECT password_hash FROM users WHERE user_id = ?')
      .get(activeUser.userId) as any;

    if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const nextHash = hashPassword(parsed.data.newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE user_id = ?').run(
      nextHash,
      activeUser.userId
    );

    // Revoke other active sessions for this user while keeping the current session valid
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
        activeUser.userId,
        req.sessionTokenHash
      );
    }

    return res.json({
      ok: true,
      message: 'Password updated successfully. Other active sessions have been signed out.',
    });
  });

  // ==================== ISOLATED DEMO SANDBOX ====================

  app.get('/api/demo/personas', (_req, res) => {
    const personas = db
      .prepare(`
        SELECT u.user_id, u.name, u.email, u.role, u.college_id,
               c.name AS college_name, c.institution_code, d.name AS department_name
        FROM users u
        LEFT JOIN colleges c ON c.college_id = u.college_id
        LEFT JOIN departments d ON d.department_id = u.department_id
        WHERE u.is_demo_account = 1 AND u.status = 'ACTIVE'
        ORDER BY CASE WHEN u.college_id IS NULL THEN 0 ELSE 1 END, c.name, u.role, u.name
      `)
      .all()
      .map((r: any) => ({
        userId: r.user_id,
        name: r.name,
        email: r.email,
        role: r.role,
        collegeId: r.college_id,
        collegeName: r.college_name || 'Demo Platform Sandbox',
        institutionCode: r.institution_code || 'DEMO-PLATFORM',
        departmentName: r.department_name || null,
      }));
    return res.json({ isDemo: true, personas });
  });

  app.post('/api/demo/switch', authRateLimit, (req, res) => {
    const schema = z.object({ userId: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Demo persona userId is required.' });
    }

    // Strictly verify the target user is an isolated demo account
    const row = db
      .prepare(`
        SELECT u.user_id, u.is_demo_account, u.status, u.college_id, c.is_demo AS college_is_demo, c.status AS college_status
        FROM users u
        LEFT JOIN colleges c ON c.college_id = u.college_id
        WHERE u.user_id = ?
      `)
      .get(parsed.data.userId) as any;

    if (!row || row.is_demo_account !== 1) {
      return res.status(403).json({ error: 'Demo sandbox switch is strictly restricted to isolated demo accounts.' });
    }
    if (row.college_id && row.college_is_demo !== 1) {
      return res.status(403).json({ error: 'Demo sandbox cannot access real institutional tenants.' });
    }
    if (row.status !== 'ACTIVE' || (row.college_id && row.college_status !== 'ACTIVE')) {
      return res.status(403).json({ error: 'Selected demo persona or demo college is currently suspended.' });
    }

    const token = createSessionForUser(row.user_id);
    setSessionCookie(req, res, token);
    res.setHeader('Cache-Control', 'no-store');
    const user = loadUserById(row.user_id)!;
    return res.json({ token, user });
  });

  // ==================== PLATFORM SUPER ADMIN ====================

  app.get('/api/super-admin/overview', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const demoOnly = req.user!.isDemoAccount;
    const collegeRows = (
      demoOnly
        ? db.prepare('SELECT * FROM colleges WHERE is_demo = 1 ORDER BY created_at DESC').all()
        : db.prepare('SELECT * FROM colleges ORDER BY is_demo ASC, created_at DESC').all()
    ) as CollegeRow[];

    const nowIso = new Date().toISOString();

    // O(1) batched SQL aggregates (replaces 3N+1 per-college query loop)
    const userAggRows = db
      .prepare(`
        SELECT college_id,
               COUNT(*) AS user_cnt,
               SUM(CASE WHEN role = 'COLLEGE_ADMIN' THEN 1 ELSE 0 END) AS admin_cnt
        FROM users
        WHERE college_id IS NOT NULL
        GROUP BY college_id
      `)
      .all() as Array<{ college_id: string; user_cnt: number; admin_cnt: number }>;
    const userAggByCollege = new Map(userAggRows.map((r) => [r.college_id, r]));

    const issueAggRows = db
      .prepare(`
        SELECT
          college_id,
          COUNT(*) AS total,
          SUM(CASE WHEN status NOT IN ('RESOLVED','CONFIRMED_CLOSED','REJECTED','CANCELLED') THEN 1 ELSE 0 END) AS open_cnt,
          SUM(CASE WHEN status NOT IN ('RESOLVED','CONFIRMED_CLOSED','REJECTED','CANCELLED') AND priority = 'CRITICAL' THEN 1 ELSE 0 END) AS crit_open,
          SUM(CASE WHEN status NOT IN ('RESOLVED','CONFIRMED_CLOSED','REJECTED','CANCELLED') AND sla_due_at < ? THEN 1 ELSE 0 END) AS overdue_cnt
        FROM issues
        GROUP BY college_id
      `)
      .all(nowIso) as Array<{
      college_id: string;
      total: number;
      open_cnt: number;
      crit_open: number;
      overdue_cnt: number;
    }>;
    const issueAggByCollege = new Map(issueAggRows.map((r) => [r.college_id, r]));

    let totalUsers = 0;
    let totalIssues = 0;
    let openIssues = 0;
    let criticalOpenIssues = 0;
    let overdueIssues = 0;

    const colleges = collegeRows.map((c) => {
      const userStats = userAggByCollege.get(c.college_id);
      const issueStats = issueAggByCollege.get(c.college_id);
      const userCount = Number(userStats?.user_cnt || 0);
      const adminCount = Number(userStats?.admin_cnt || 0);
      const t = Number(issueStats?.total || 0);
      const o = Number(issueStats?.open_cnt || 0);
      const cr = Number(issueStats?.crit_open || 0);
      const ov = Number(issueStats?.overdue_cnt || 0);

      totalUsers += userCount;
      totalIssues += t;
      openIssues += o;
      criticalOpenIssues += cr;
      overdueIssues += ov;

      return {
        collegeId: c.college_id,
        name: c.name,
        institutionCode: c.institution_code,
        status: c.status,
        isDemo: Boolean(c.is_demo),
        userCount,
        adminCount,
        totalIssues: t,
        openIssues: o,
        overdueIssues: ov,
        createdAt: c.created_at,
      };
    });

    let uploadsWritable = true;
    try {
      fs.accessSync(uploadsDir, fs.constants.W_OK);
    } catch {
      uploadsWritable = false;
    }

    return res.json({
      totalColleges: colleges.length,
      activeColleges: colleges.filter((c) => c.status === 'ACTIVE').length,
      suspendedColleges: colleges.filter((c) => c.status === 'SUSPENDED').length,
      totalUsers,
      totalIssues,
      openIssues,
      criticalOpenIssues,
      overdueIssues,
      serviceHealth: {
        database: 'OK',
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY || geminiClientOverride),
        uploadsWritable,
        uptimeSeconds: Math.round(process.uptime()),
      },
      colleges,
    });
  });

  app.post('/api/super-admin/colleges', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(3).max(120),
      institutionCode: z
        .string()
        .trim()
        .min(2)
        .max(32)
        .regex(/^[A-Za-z0-9_-]+$/, 'Institution code may only contain letters, numbers, hyphens, and underscores.'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid college data.' });
    }

    const code = parsed.data.institutionCode.toUpperCase();
    const conflict = db
      .prepare('SELECT 1 FROM colleges WHERE UPPER(institution_code) = ?')
      .get(code);
    if (conflict) {
      return res.status(409).json({ error: `Institution code ${code} is already registered.` });
    }

    const collegeId = generateId('COL');
    const now = new Date().toISOString();
    const isDemo = req.user!.isDemoAccount ? 1 : 0;

    db.prepare(`
      INSERT INTO colleges (college_id, name, institution_code, status, is_demo, priority_config_json, created_at)
      VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?)
    `).run(collegeId, parsed.data.name, code, isDemo, JSON.stringify(DEFAULT_PRIORITY_CONFIG), now);

    // Create default core department so college can operate immediately
    db.prepare(`
      INSERT INTO departments (department_id, college_id, name, description)
      VALUES (?, ?, 'General Facilities', 'Default campus maintenance and operations department')
    `).run(generateId('DEPT'), collegeId,);

    recordPlatformAudit(
      req.user!.userId,
      collegeId,
      'COLLEGE_REGISTERED',
      `Registered ${isDemo ? 'demo ' : ''}college "${parsed.data.name}" (${code})`
    );

    const row = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(collegeId) as CollegeRow;
    return res.status(201).json({ college: mapCollegeRow(row) });
  });

  app.patch('/api/super-admin/colleges/:collegeId/status', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const schema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Status must be ACTIVE or SUSPENDED.' });
    }

    const target = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(req.params.collegeId) as any;
    if (!target) {
      return res.status(404).json({ error: 'College not found.' });
    }
    if (req.user!.isDemoAccount && target.is_demo !== 1) {
      return res.status(403).json({ error: 'Demo super admin cannot modify real institutional tenants.' });
    }

    db.prepare('UPDATE colleges SET status = ? WHERE college_id = ?').run(parsed.data.status, target.college_id);
    recordPlatformAudit(
      req.user!.userId,
      target.college_id,
      'COLLEGE_STATUS_UPDATED',
      `Changed ${target.name} status from ${target.status} to ${parsed.data.status}`
    );

    const updated = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(target.college_id) as CollegeRow;
    return res.json({ college: mapCollegeRow(updated) });
  });

  app.get('/api/super-admin/admins', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const demoFilter = req.user!.isDemoAccount ? 'AND c.is_demo = 1' : '';
    const rows = db
      .prepare(`
        SELECT u.*, c.name AS college_name, c.institution_code, c.is_demo AS college_is_demo
        FROM users u
        JOIN colleges c ON c.college_id = u.college_id
        WHERE u.role = 'COLLEGE_ADMIN' ${demoFilter}
        ORDER BY u.created_at DESC
      `)
      .all() as UserJoinedRow[];
    return res.json({ admins: rows.map(mapUserRow) });
  });

  app.post('/api/super-admin/admins', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const schema = z.object({
      collegeId: z.string().min(1),
      name: z.string().trim().min(2).max(100),
      email: z.string().trim().email().max(150),
      password: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide valid collegeId, name, email, and password (8+ chars).' });
    }

    const college = db
      .prepare('SELECT college_id, name, is_demo FROM colleges WHERE college_id = ?')
      .get(parsed.data.collegeId) as any;
    if (!college) {
      return res.status(404).json({ error: 'Target college not found.' });
    }
    if (req.user!.isDemoAccount && college.is_demo !== 1) {
      return res.status(403).json({ error: 'Demo super admin cannot create administrators for real colleges.' });
    }

    const email = parsed.data.email.toLowerCase();
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      return res.status(409).json({ error: 'A user with this email already exists.' });
    }

    const userId = generateId('USR');
    db.prepare(`
      INSERT INTO users (user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account, created_at)
      VALUES (?, ?, ?, ?, ?, 'COLLEGE_ADMIN', NULL, 'ACTIVE', ?, ?)
    `).run(userId, college.college_id, parsed.data.name, email, hashPassword(parsed.data.password), college.is_demo, new Date().toISOString());

    recordPlatformAudit(
      req.user!.userId,
      college.college_id,
      'COLLEGE_ADMIN_CREATED',
      `Created college administrator ${email} for ${college.name}`
    );

    return res.status(201).json({ admin: loadUserById(userId) });
  });

  app.patch('/api/super-admin/admins/:userId/status', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const schema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Status must be ACTIVE or SUSPENDED.' });
    }

    const target = db
      .prepare(`
        SELECT u.*, c.is_demo AS college_is_demo, c.name AS college_name
        FROM users u
        JOIN colleges c ON c.college_id = u.college_id
        WHERE u.user_id = ? AND u.role = 'COLLEGE_ADMIN'
      `)
      .get(req.params.userId) as any;

    if (!target) {
      return res.status(404).json({ error: 'College administrator not found.' });
    }
    if (req.user!.isDemoAccount && target.college_is_demo !== 1) {
      return res.status(403).json({ error: 'Demo super admin cannot manage real college administrators.' });
    }

    db.prepare('UPDATE users SET status = ? WHERE user_id = ?').run(parsed.data.status, target.user_id);
    if (parsed.data.status === 'SUSPENDED') {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.user_id);
    }
    recordPlatformAudit(
      req.user!.userId,
      target.college_id,
      'COLLEGE_ADMIN_STATUS_UPDATED',
      `Set admin ${target.email} (${target.college_name}) status to ${parsed.data.status}`
    );

    return res.json({ ok: true, userId: target.user_id, status: parsed.data.status });
  });

  app.get('/api/super-admin/audit-logs', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    const demoOnly = req.user!.isDemoAccount;
    const rows = (
      demoOnly
        ? db
            .prepare(`
              SELECT l.*, u.name AS actor_name, c.name AS target_college_name
              FROM platform_audit_logs l
              JOIN users u ON u.user_id = l.actor_id
              LEFT JOIN colleges c ON c.college_id = l.target_college_id
              WHERE u.is_demo_account = 1 OR c.is_demo = 1
              ORDER BY l.timestamp DESC LIMIT 100
            `)
            .all()
        : db
            .prepare(`
              SELECT l.*, u.name AS actor_name, c.name AS target_college_name
              FROM platform_audit_logs l
              JOIN users u ON u.user_id = l.actor_id
              LEFT JOIN colleges c ON c.college_id = l.target_college_id
              ORDER BY l.timestamp DESC LIMIT 100
            `)
            .all()
    ) as any[];

    return res.json({
      logs: rows.map((r) => ({
        auditId: r.audit_id,
        actorId: r.actor_id,
        actorName: r.actor_name,
        targetCollegeId: r.target_college_id,
        targetCollegeName: r.target_college_name,
        action: r.action,
        details: r.details,
        timestamp: r.timestamp,
      })),
    });
  });

  // Super Admin: Review New Institution Onboarding Requests (real production super admins only)
  app.get('/api/super-admin/onboarding-requests', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    if (req.user!.isDemoAccount) {
      return res.json({ requests: [] });
    }
    const rows = db
      .prepare(`
        SELECT o.*, u.name AS reviewed_by_name
        FROM institution_onboarding_requests o
        LEFT JOIN users u ON u.user_id = o.reviewed_by
        ORDER BY CASE WHEN o.status = 'PENDING' THEN 0 ELSE 1 END, o.created_at DESC
        LIMIT 100
      `)
      .all() as any[];

    const requests: InstitutionOnboardingRequest[] = rows.map((r) => ({
      onboardingId: r.onboarding_id,
      collegeName: r.college_name,
      institutionCode: r.institution_code,
      adminName: r.admin_name,
      adminEmail: r.admin_email,
      notes: r.notes || '',
      status: r.status,
      reviewedBy: r.reviewed_by ?? null,
      reviewedByName: r.reviewed_by_name ?? null,
      reviewNote: r.review_note ?? null,
      createdCollegeId: r.created_college_id ?? null,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at ?? null,
    }));

    return res.json({ requests });
  });

  app.post('/api/super-admin/onboarding-requests/:onboardingId/review', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
    if (req.user!.isDemoAccount) {
      return res.status(403).json({ error: 'Demo super admin cannot approve or reject real institution onboarding requests.' });
    }

    const schema = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      reviewNote: z.string().trim().max(400).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
    }

    const onboarding = db
      .prepare('SELECT * FROM institution_onboarding_requests WHERE onboarding_id = ?')
      .get(req.params.onboardingId) as any;

    if (!onboarding) {
      return res.status(404).json({ error: 'Onboarding request not found.' });
    }
    if (onboarding.status !== 'PENDING') {
      return res.status(409).json({ error: `This onboarding request has already been ${onboarding.status.toLowerCase()}.` });
    }

    const now = new Date().toISOString();

    if (parsed.data.decision === 'REJECTED') {
      db.prepare(`
        UPDATE institution_onboarding_requests
        SET status = 'REJECTED', reviewed_by = ?, review_note = ?, reviewed_at = ?
        WHERE onboarding_id = ?
      `).run(req.user!.userId, parsed.data.reviewNote || 'Request declined by platform administration.', now, onboarding.onboarding_id);

      recordPlatformAudit(
        req.user!.userId,
        null,
        'INSTITUTION_ONBOARDING_REJECTED',
        `Rejected onboarding request for ${onboarding.college_name} (${onboarding.institution_code})`
      );

      return res.json({
        request: {
          onboardingId: onboarding.onboarding_id,
          collegeName: onboarding.college_name,
          institutionCode: onboarding.institution_code,
          adminName: onboarding.admin_name,
          adminEmail: onboarding.admin_email,
          notes: onboarding.notes || '',
          status: 'REJECTED',
          reviewedBy: req.user!.userId,
          reviewedByName: req.user!.name,
          reviewNote: parsed.data.reviewNote || 'Request declined by platform administration.',
          createdCollegeId: null,
          createdAt: onboarding.created_at,
          reviewedAt: now,
        } satisfies InstitutionOnboardingRequest,
      });
    }

    // APPROVED: verify uniqueness and atomically provision College + default department + verified College Admin
    if (db.prepare('SELECT 1 FROM colleges WHERE UPPER(institution_code) = ?').get(onboarding.institution_code.toUpperCase())) {
      return res.status(409).json({ error: `Institution code ${onboarding.institution_code} is already registered.` });
    }
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(onboarding.admin_email.toLowerCase())) {
      return res.status(409).json({ error: `Email ${onboarding.admin_email} is already registered.` });
    }

    const collegeId = generateId('COL');
    const adminUserId = generateId('USR');
    const approveTx = db.transaction(() => {
      db.prepare(`
        INSERT INTO colleges (college_id, name, institution_code, status, is_demo, priority_config_json, created_at)
        VALUES (?, ?, ?, 'ACTIVE', 0, ?, ?)
      `).run(collegeId, onboarding.college_name, onboarding.institution_code.toUpperCase(), JSON.stringify(DEFAULT_PRIORITY_CONFIG), now);

      db.prepare(`
        INSERT INTO departments (department_id, college_id, name, description)
        VALUES (?, ?, 'General Facilities', 'Default campus maintenance and operations department')
      `).run(generateId('DEPT'), collegeId);

      db.prepare(`
        INSERT INTO users (user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account, created_at)
        VALUES (?, ?, ?, ?, ?, 'COLLEGE_ADMIN', NULL, 'ACTIVE', 0, ?)
      `).run(
        adminUserId,
        collegeId,
        onboarding.admin_name,
        onboarding.admin_email.toLowerCase(),
        onboarding.admin_password_hash,
        now
      );

      db.prepare(`
        UPDATE institution_onboarding_requests
        SET status = 'APPROVED', reviewed_by = ?, review_note = ?, created_college_id = ?, reviewed_at = ?
        WHERE onboarding_id = ?
      `).run(req.user!.userId, parsed.data.reviewNote || 'Approved and provisioned.', collegeId, now, onboarding.onboarding_id);

      recordPlatformAudit(
        req.user!.userId,
        collegeId,
        'INSTITUTION_ONBOARDING_APPROVED',
        `Approved onboarding for "${onboarding.college_name}" (${onboarding.institution_code}) with admin ${onboarding.admin_email}`
      );
    });
    approveTx();

    const collegeRow = db.prepare('SELECT * FROM colleges WHERE college_id = ?').get(collegeId);
    return res.json({
      request: {
        onboardingId: onboarding.onboarding_id,
        collegeName: onboarding.college_name,
        institutionCode: onboarding.institution_code,
        adminName: onboarding.admin_name,
        adminEmail: onboarding.admin_email,
        notes: onboarding.notes || '',
        status: 'APPROVED',
        reviewedBy: req.user!.userId,
        reviewedByName: req.user!.name,
        reviewNote: parsed.data.reviewNote || 'Approved and provisioned.',
        createdCollegeId: collegeId,
        createdAt: onboarding.created_at,
        reviewedAt: now,
      } satisfies InstitutionOnboardingRequest,
      college: mapCollegeRow(collegeRow as CollegeRow),
      admin: loadUserById(adminUserId),
    });
  });

  // ==================== COLLEGE RESOURCES (TENANT-SCOPED) ====================

  app.get('/api/college/metadata', requireAuth, (req, res) => {
    if (!req.user!.collegeId) {
      return res.status(400).json({ error: 'Platform super admin accounts are not bound to a single college.' });
    }
    const collegeId = req.user!.collegeId;
    const cached = tenantCache.get<{
      college: College;
      buildings: Building[];
      departments: Department[];
    }>(collegeId, 'metadata');
    if (cached) {
      return res.json(cached);
    }

    const collegeRow = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(collegeId) as CollegeRow | undefined;
    if (!collegeRow) {
      return res.status(404).json({ error: 'College record not found.' });
    }

    const buildings: Building[] = (
      db
        .prepare('SELECT * FROM buildings WHERE college_id = ? ORDER BY name ASC')
        .all(collegeId) as BuildingRow[]
    ).map((b) => ({
      buildingId: b.building_id,
      collegeId: b.college_id,
      name: b.name,
      locationDetails: b.location_details,
    }));

    const departments: Department[] = (
      db
        .prepare('SELECT * FROM departments WHERE college_id = ? ORDER BY name ASC')
        .all(collegeId) as DepartmentRow[]
    ).map((d) => ({
      departmentId: d.department_id,
      collegeId: d.college_id,
      name: d.name,
      description: d.description,
    }));

    const payload = {
      college: mapCollegeRow(collegeRow),
      buildings,
      departments,
    };
    tenantCache.set(collegeId, 'metadata', payload, 60_000);
    return res.json(payload);
  });

  // College Admin: manage buildings, departments, users, priority config
  app.post('/api/college/buildings', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      locationDetails: z.string().trim().max(200).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Building name must be between 2 and 100 characters.' });
    }

    const collegeId = req.user!.collegeId!;
    const buildingId = generateId('BLDG');
    try {
      db.prepare('INSERT INTO buildings (building_id, college_id, name, location_details) VALUES (?, ?, ?, ?)')
        .run(buildingId, collegeId, parsed.data.name, parsed.data.locationDetails);
    } catch {
      return res.status(409).json({ error: 'A building with this name already exists in your college.' });
    }

    return res.status(201).json({
      building: {
        buildingId,
        collegeId,
        name: parsed.data.name,
        locationDetails: parsed.data.locationDetails,
      },
    });
  });

  app.post('/api/college/departments', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      description: z.string().trim().max(250).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Department name must be between 2 and 100 characters.' });
    }

    const collegeId = req.user!.collegeId!;
    const departmentId = generateId('DEPT');
    try {
      db.prepare('INSERT INTO departments (department_id, college_id, name, description) VALUES (?, ?, ?, ?)')
        .run(departmentId, collegeId, parsed.data.name, parsed.data.description);
    } catch {
      return res.status(409).json({ error: 'A department with this name already exists in your college.' });
    }

    return res.status(201).json({
      department: {
        departmentId,
        collegeId,
        name: parsed.data.name,
        description: parsed.data.description,
      },
    });
  });

  // College Customization: Edit/Delete Buildings & Departments, Profile, Logo, Categories, Escalation Settings
  app.patch('/api/college/buildings/:buildingId', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      locationDetails: z.string().trim().max(200).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Building name must be between 2 and 100 characters.' });
    }
    const collegeId = req.user!.collegeId!;
    const existing = db
      .prepare('SELECT building_id FROM buildings WHERE building_id = ? AND college_id = ?')
      .get(req.params.buildingId, collegeId);
    if (!existing) {
      return res.status(404).json({ error: 'Building not found in your college.' });
    }
    try {
      db.prepare('UPDATE buildings SET name = ?, location_details = ? WHERE building_id = ? AND college_id = ?')
        .run(parsed.data.name, parsed.data.locationDetails, req.params.buildingId, collegeId);
    } catch {
      return res.status(409).json({ error: 'Another building with this name already exists in your college.' });
    }
    return res.json({
      building: {
        buildingId: req.params.buildingId,
        collegeId,
        name: parsed.data.name,
        locationDetails: parsed.data.locationDetails,
      },
    });
  });

  app.delete('/api/college/buildings/:buildingId', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const existing = db
      .prepare('SELECT building_id FROM buildings WHERE building_id = ? AND college_id = ?')
      .get(req.params.buildingId, collegeId);
    if (!existing) {
      return res.status(404).json({ error: 'Building not found in your college.' });
    }
    const issueRef = db
      .prepare('SELECT COUNT(*) AS cnt FROM issues WHERE building_id = ? AND college_id = ?')
      .get(req.params.buildingId, collegeId) as { cnt: number };
    const schedRef = db
      .prepare('SELECT COUNT(*) AS cnt FROM preventive_schedules WHERE building_id = ? AND college_id = ?')
      .get(req.params.buildingId, collegeId) as { cnt: number };
    if (issueRef.cnt > 0 || schedRef.cnt > 0) {
      return res.status(409).json({
        error: `Cannot delete this building because it is linked to ${issueRef.cnt} issue(s) and ${schedRef.cnt} maintenance schedule(s). Rename or update its details instead.`,
      });
    }
    db.prepare('DELETE FROM buildings WHERE building_id = ? AND college_id = ?')
      .run(req.params.buildingId, collegeId);
    return res.json({ ok: true });
  });

  app.patch('/api/college/departments/:departmentId', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      description: z.string().trim().max(250).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Department name must be between 2 and 100 characters.' });
    }
    const collegeId = req.user!.collegeId!;
    const existing = db
      .prepare('SELECT department_id FROM departments WHERE department_id = ? AND college_id = ?')
      .get(req.params.departmentId, collegeId);
    if (!existing) {
      return res.status(404).json({ error: 'Department not found in your college.' });
    }
    try {
      db.prepare('UPDATE departments SET name = ?, description = ? WHERE department_id = ? AND college_id = ?')
        .run(parsed.data.name, parsed.data.description, req.params.departmentId, collegeId);
    } catch {
      return res.status(409).json({ error: 'Another department with this name already exists in your college.' });
    }
    return res.json({
      department: {
        departmentId: req.params.departmentId,
        collegeId,
        name: parsed.data.name,
        description: parsed.data.description,
      },
    });
  });

  app.delete('/api/college/departments/:departmentId', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const existing = db
      .prepare('SELECT department_id FROM departments WHERE department_id = ? AND college_id = ?')
      .get(req.params.departmentId, collegeId);
    if (!existing) {
      return res.status(404).json({ error: 'Department not found in your college.' });
    }
    db.prepare('DELETE FROM departments WHERE department_id = ? AND college_id = ?')
      .run(req.params.departmentId, collegeId);
    return res.json({ ok: true });
  });

  app.patch('/api/college/profile', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(3).max(120),
      tagline: z.string().trim().max(180).default(''),
      website: z.string().trim().max(200).default(''),
      supportEmail: z.string().trim().max(150).default(''),
      campusAddress: z.string().trim().max(240).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'College name must be between 3 and 120 characters.' });
    }
    if (parsed.data.website) {
      try {
        const u = new URL(parsed.data.website);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return res.status(400).json({ error: 'Website URL must start with http:// or https://.' });
        }
      } catch {
        return res.status(400).json({ error: 'Provide a valid website URL starting with https://.' });
      }
    }
    if (parsed.data.supportEmail && !isValidEmail(parsed.data.supportEmail)) {
      return res.status(400).json({ error: 'Provide a valid support email address.' });
    }

    const collegeId = req.user!.collegeId!;
    const row = db.prepare('SELECT * FROM colleges WHERE college_id = ?').get(collegeId) as any;
    const currentDetails = parseCollegeDetails(row?.details_json);
    const nextDetails: CollegeDetails = {
      ...currentDetails,
      tagline: parsed.data.tagline,
      website: parsed.data.website,
      supportEmail: parsed.data.supportEmail,
      campusAddress: parsed.data.campusAddress,
    };

    db.prepare('UPDATE colleges SET name = ?, details_json = ? WHERE college_id = ?')
      .run(parsed.data.name, JSON.stringify(nextDetails), collegeId);

    const updated = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(collegeId) as CollegeRow;
    return res.json({ college: mapCollegeRow(updated) });
  });

  app.post(
    '/api/college/logo',
    requireAuth,
    requireRole('COLLEGE_ADMIN'),
    upload.single('logo'),
    (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: 'Please select a PNG, JPEG, or WebP logo image.' });
      }
      const checked = validateImageBuffer(req.file.buffer, req.file.mimetype);
      if (!checked.valid || !checked.extension) {
        return res.status(400).json({ error: checked.error || 'Invalid logo image.' });
      }
      const collegeId = req.user!.collegeId!;
      const existing = db
        .prepare('SELECT logo_filename FROM colleges WHERE college_id = ?')
        .get(collegeId) as { logo_filename: string | null } | undefined;

      const filename = saveValidatedImage(uploadsDir, req.file.buffer, checked.extension);
      db.prepare('UPDATE colleges SET logo_filename = ? WHERE college_id = ?').run(filename, collegeId);

      // Safely remove previous logo file if present
      if (existing?.logo_filename) {
        const oldPath = resolveSafeUploadPath(uploadsDir, existing.logo_filename);
        if (oldPath && fs.existsSync(oldPath)) {
          try {
            fs.unlinkSync(oldPath);
          } catch {
            // Non-blocking cleanup
          }
        }
      }

      const updated = db
        .prepare('SELECT * FROM colleges WHERE college_id = ?')
        .get(collegeId) as CollegeRow;
      return res.json({ college: mapCollegeRow(updated) });
    }
  );

  app.delete('/api/college/logo', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const existing = db
      .prepare('SELECT logo_filename FROM colleges WHERE college_id = ?')
      .get(collegeId) as { logo_filename: string | null } | undefined;

    db.prepare('UPDATE colleges SET logo_filename = NULL WHERE college_id = ?').run(collegeId);
    if (existing?.logo_filename) {
      const oldPath = resolveSafeUploadPath(uploadsDir, existing.logo_filename);
      if (oldPath && fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // Non-blocking cleanup
        }
      }
    }

    const updated = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(collegeId) as CollegeRow;
    return res.json({ college: mapCollegeRow(updated) });
  });

  app.patch('/api/college/categories', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      categories: z
        .array(
          z.object({
            code: z.enum(CATEGORY_VALUES),
            label: z.string().trim().min(2).max(80),
            enabled: z.boolean(),
            defaultDepartmentId: z.string().trim().nullable().optional(),
          })
        )
        .min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid issue category configuration.' });
    }

    const enabledCount = parsed.data.categories.filter((c) => c.enabled).length;
    if (enabledCount < 1) {
      return res.status(400).json({ error: 'At least one issue category must remain enabled.' });
    }

    const collegeId = req.user!.collegeId!;
    const validDepts = new Set(
      (
        db
          .prepare('SELECT department_id FROM departments WHERE college_id = ?')
          .all(collegeId) as { department_id: string }[]
      ).map((d) => d.department_id)
    );

    const catInputMap = new Map(parsed.data.categories.map((c) => [c.code, c]));
    const normalized = ISSUE_CATEGORIES.map((base) => {
      const item = catInputMap.get(base.value);
      const deptId =
        item?.defaultDepartmentId && validDepts.has(item.defaultDepartmentId)
          ? item.defaultDepartmentId
          : null;
      return {
        code: base.value,
        label: item ? item.label : base.label,
        enabled: item ? item.enabled : true,
        defaultDepartmentId: deptId,
      };
    });

    const row = db.prepare('SELECT details_json FROM colleges WHERE college_id = ?').get(collegeId) as any;
    const currentDetails = parseCollegeDetails(row?.details_json);
    const nextDetails: CollegeDetails = {
      ...currentDetails,
      categories: normalized,
    };

    db.prepare('UPDATE colleges SET details_json = ? WHERE college_id = ?')
      .run(JSON.stringify(nextDetails), collegeId);

    const updated = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(collegeId) as CollegeRow;
    return res.json({ college: mapCollegeRow(updated) });
  });

  app.patch('/api/college/escalation-settings', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      autoEscalateHoursOverdue: z.number().int().min(1).max(720),
      notifyAdminOnCritical: z.boolean(),
      requirePhotoForResolution: z.boolean(),
      allowStudentSelfRegister: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid college escalation and policy settings.' });
    }

    const collegeId = req.user!.collegeId!;
    const row = db.prepare('SELECT details_json FROM colleges WHERE college_id = ?').get(collegeId) as any;
    const currentDetails = parseCollegeDetails(row?.details_json);
    const nextDetails: CollegeDetails = {
      ...currentDetails,
      escalationSettings: parsed.data,
    };

    db.prepare('UPDATE colleges SET details_json = ? WHERE college_id = ?')
      .run(JSON.stringify(nextDetails), collegeId);

    const updated = db
      .prepare('SELECT * FROM colleges WHERE college_id = ?')
      .get(collegeId) as CollegeRow;
    return res.json({ college: mapCollegeRow(updated) });
  });

  app.get('/api/college/users', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const rows = db
      .prepare(`
        SELECT u.*, c.name AS college_name, c.institution_code, c.is_demo AS college_is_demo, d.name AS department_name
        FROM users u
        LEFT JOIN colleges c ON c.college_id = u.college_id
        LEFT JOIN departments d ON d.department_id = u.department_id
        WHERE u.college_id = ?
        ORDER BY u.role, u.name
      `)
      .all(collegeId) as UserJoinedRow[];
    return res.json({ users: rows.map(mapUserRow) });
  });

  app.post('/api/college/users', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      email: z.string().trim().email().max(150),
      password: z.string().min(8).max(128),
      role: z.enum(['STUDENT', 'FACULTY', 'MAINTENANCE', 'COLLEGE_ADMIN']),
      departmentId: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid name, email, role, and password (8+ chars) are required.' });
    }

    const collegeId = req.user!.collegeId!;
    const college = db.prepare('SELECT is_demo FROM colleges WHERE college_id = ?').get(collegeId) as any;

    let departmentId: string | null = parsed.data.departmentId ?? null;
    if (departmentId) {
      const dept = db
        .prepare('SELECT college_id FROM departments WHERE department_id = ?')
        .get(departmentId) as { college_id: string } | undefined;
      if (!dept || !assertSameCollege(collegeId, dept.college_id)) {
        return res.status(403).json({ error: 'Department does not belong to your college.' });
      }
    }

    const email = parsed.data.email.toLowerCase();
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      return res.status(409).json({ error: 'A user with this email already exists.' });
    }

    const userId = generateId('USR');
    db.prepare(`
      INSERT INTO users (user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
    `).run(
      userId,
      collegeId,
      parsed.data.name,
      email,
      hashPassword(parsed.data.password),
      parsed.data.role,
      departmentId,
      college?.is_demo ? 1 : 0,
      new Date().toISOString()
    );

    return res.status(201).json({ user: loadUserById(userId) });
  });

  app.patch('/api/college/users/:userId/status', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Status must be ACTIVE or SUSPENDED.' });
    }
    const target = db.prepare('SELECT user_id, college_id FROM users WHERE user_id = ?').get(req.params.userId) as any;
    if (!target || !assertSameCollege(req.user!.collegeId, target.college_id)) {
      return res.status(403).json({ error: 'Cannot manage users outside your college.' });
    }
    if (target.user_id === req.user!.userId) {
      return res.status(400).json({ error: 'You cannot suspend your own account.' });
    }
    db.prepare('UPDATE users SET status = ? WHERE user_id = ?').run(parsed.data.status, target.user_id);
    if (parsed.data.status === 'SUSPENDED') {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.user_id);
    }
    return res.json({ ok: true });
  });

  // College Admin: View and review college join requests (strictly tenant-isolated)
  app.get('/api/college/join-requests', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const rows = db
      .prepare(`
        SELECT r.*, c.name AS college_name, c.institution_code,
               d.name AS department_name, rev.name AS reviewed_by_name
        FROM college_join_requests r
        JOIN colleges c ON c.college_id = r.college_id
        LEFT JOIN departments d ON d.department_id = r.department_id
        LEFT JOIN users rev ON rev.user_id = r.reviewed_by
        WHERE r.college_id = ?
        ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.created_at DESC
        LIMIT 100
      `)
      .all(collegeId) as any[];

    const requests: CollegeJoinRequest[] = rows.map((r) => ({
      requestId: r.request_id,
      collegeId: r.college_id,
      collegeName: r.college_name,
      institutionCode: r.institution_code,
      name: r.name,
      email: r.email,
      requestedRole: r.requested_role,
      departmentId: r.department_id ?? null,
      departmentName: r.department_name ?? null,
      notes: r.notes || '',
      status: r.status,
      reviewedBy: r.reviewed_by ?? null,
      reviewedByName: r.reviewed_by_name ?? null,
      reviewNote: r.review_note ?? null,
      createdAt: r.created_at,
      reviewedAt: r.reviewed_at ?? null,
    }));

    return res.json({ requests });
  });

  app.post('/api/college/join-requests/:requestId/review', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      reviewNote: z.string().trim().max(400).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
    }

    const collegeId = req.user!.collegeId!;
    const joinReq = db
      .prepare(`
        SELECT r.*, d.name AS department_name
        FROM college_join_requests r
        LEFT JOIN departments d ON d.department_id = r.department_id
        WHERE r.request_id = ?
      `)
      .get(req.params.requestId) as any;

    if (!joinReq || !assertSameCollege(collegeId, joinReq.college_id)) {
      return res.status(404).json({ error: 'Join request not found for your college.' });
    }
    if (joinReq.status !== 'PENDING') {
      return res.status(409).json({ error: `This join request has already been ${joinReq.status.toLowerCase()}.` });
    }

    const now = new Date().toISOString();

    if (parsed.data.decision === 'REJECTED') {
      db.prepare(`
        UPDATE college_join_requests
        SET status = 'REJECTED', reviewed_by = ?, review_note = ?, reviewed_at = ?
        WHERE request_id = ?
      `).run(req.user!.userId, parsed.data.reviewNote || 'Declined by college administration.', now, joinReq.request_id);

      return res.json({
        request: {
          requestId: joinReq.request_id,
          collegeId: joinReq.college_id,
          name: joinReq.name,
          email: joinReq.email,
          requestedRole: joinReq.requested_role,
          departmentId: joinReq.department_id ?? null,
          departmentName: joinReq.department_name ?? null,
          notes: joinReq.notes || '',
          status: 'REJECTED',
          reviewedBy: req.user!.userId,
          reviewedByName: req.user!.name,
          reviewNote: parsed.data.reviewNote || 'Declined by college administration.',
          createdAt: joinReq.created_at,
          reviewedAt: now,
        } satisfies CollegeJoinRequest,
      });
    }

    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(joinReq.email.toLowerCase())) {
      return res.status(409).json({ error: 'A user with this email already exists.' });
    }

    const collegeRow = db.prepare('SELECT is_demo, name FROM colleges WHERE college_id = ?').get(collegeId) as any;
    const newUserId = generateId('USR');

    const approveJoinTx = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
      `).run(
        newUserId,
        collegeId,
        joinReq.name,
        joinReq.email.toLowerCase(),
        joinReq.password_hash,
        joinReq.requested_role,
        joinReq.department_id ?? null,
        collegeRow?.is_demo ? 1 : 0,
        now
      );

      db.prepare(`
        UPDATE college_join_requests
        SET status = 'APPROVED', reviewed_by = ?, review_note = ?, reviewed_at = ?
        WHERE request_id = ?
      `).run(req.user!.userId, parsed.data.reviewNote || 'Approved by college administration.', now, joinReq.request_id);

      notifyUser(
        collegeId,
        newUserId,
        null,
        `Welcome to ${collegeRow?.name || 'CampusPulse'}! Your ${joinReq.requested_role.toLowerCase()} membership has been approved.`
      );
    });
    approveJoinTx();

    return res.json({
      request: {
        requestId: joinReq.request_id,
        collegeId: joinReq.college_id,
        name: joinReq.name,
        email: joinReq.email,
        requestedRole: joinReq.requested_role,
        departmentId: joinReq.department_id ?? null,
        departmentName: joinReq.department_name ?? null,
        notes: joinReq.notes || '',
        status: 'APPROVED',
        reviewedBy: req.user!.userId,
        reviewedByName: req.user!.name,
        reviewNote: parsed.data.reviewNote || 'Approved by college administration.',
        createdAt: joinReq.created_at,
        reviewedAt: now,
      } satisfies CollegeJoinRequest,
      user: loadUserById(newUserId),
    });
  });

  app.patch('/api/college/priority-config', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      criticalThreshold: z.number().int().min(50).max(100),
      highThreshold: z.number().int().min(30).max(95),
      mediumThreshold: z.number().int().min(10).max(80),
      criticalSlaHours: z.number().int().min(1).max(72),
      highSlaHours: z.number().int().min(2).max(168),
      mediumSlaHours: z.number().int().min(4).max(336),
      lowSlaHours: z.number().int().min(12).max(720),
      teachingImpactBonus: z.number().int().min(0).max(40),
      recurrenceBonus: z.number().int().min(0).max(40),
      overdueBonus: z.number().int().min(0).max(40),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid priority threshold values.' });
    }
    if (
      parsed.data.criticalThreshold <= parsed.data.highThreshold ||
      parsed.data.highThreshold <= parsed.data.mediumThreshold
    ) {
      return res.status(400).json({
        error: 'Thresholds must follow Critical > High > Medium.',
      });
    }

    const collegeId = req.user!.collegeId!;
    db.prepare('UPDATE colleges SET priority_config_json = ? WHERE college_id = ?')
      .run(JSON.stringify(parsed.data), collegeId);

    return res.json({ priorityConfig: parsed.data });
  });

  // ==================== ISSUES WORKFLOW ====================

  function queryIssueBase(whereSql: string, params: unknown[]): IssueJoinedRow[] {
    return db
      .prepare(`
        SELECT i.*,
               c.is_demo AS college_is_demo,
               rep.name AS reporter_name, rep.role AS reporter_role,
               b.name AS building_name,
               d.name AS assigned_department_name,
               tech.name AS assigned_to_name
        FROM issues i
        JOIN colleges c ON c.college_id = i.college_id
        JOIN users rep ON rep.user_id = i.reporter_id
        JOIN buildings b ON b.building_id = i.building_id
        LEFT JOIN departments d ON d.department_id = i.assigned_department_id
        LEFT JOIN users tech ON tech.user_id = i.assigned_to
        ${whereSql}
      `)
      .all(...params) as IssueJoinedRow[];
  }

  function loadFullIssueDetails(
    issueId: string,
    collegeId: string,
    preloadedRow?: IssueJoinedRow
  ): IssueRecord | null {
    const baseRow =
      preloadedRow ??
      queryIssueBase('WHERE i.issue_id = ? AND i.college_id = ?', [issueId, collegeId])[0];
    if (!baseRow) return null;
    const issue = mapIssueRow(baseRow);

    const aiRow = db
      .prepare('SELECT * FROM ai_analysis WHERE issue_id = ? AND college_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(issueId, collegeId) as AiAnalysisRow | undefined;

    issue.aiAnalysis = aiRow
      ? ({
          analysisId: aiRow.analysis_id,
          collegeId: aiRow.college_id,
          issueId: aiRow.issue_id,
          modelUsed: aiRow.model_used,
          status: aiRow.status,
          imageAnalyzed: Boolean(aiRow.image_analyzed),
          suggestedCategory: aiRow.suggested_category,
          suggestedDepartment: aiRow.suggested_department,
          suggestedSeverity: aiRow.suggested_severity,
          suggestedAction: aiRow.suggested_action,
          confidence: aiRow.confidence,
          safetyConcern: Boolean(aiRow.safety_concern),
          explanation: aiRow.explanation,
          createdAt: aiRow.created_at,
        } satisfies AiAnalysisRecord)
      : null;

    const historyRows = db
      .prepare(`
        SELECT h.*, u.name AS actor_name, u.role AS actor_role
        FROM issue_history h
        JOIN users u ON u.user_id = h.actor_id
        WHERE h.issue_id = ? AND h.college_id = ?
        ORDER BY h.timestamp ASC
      `)
      .all(issueId, collegeId) as IssueHistoryJoinedRow[];

    issue.history = historyRows.map(
      (h): IssueHistoryRecord => ({
        historyId: h.history_id,
        collegeId: h.college_id,
        issueId: h.issue_id,
        actorId: h.actor_id,
        actorName: h.actor_name,
        actorRole: h.actor_role,
        action: h.action,
        oldValue: h.old_value,
        newValue: h.new_value,
        reason: h.reason,
        timestamp: h.timestamp,
      })
    );

    const dupRows = db
      .prepare(`
        SELECT dl.*,
               CASE WHEN dl.original_issue_id = ? THEN i2.title ELSE i1.title END AS related_title,
               CASE WHEN dl.original_issue_id = ? THEN i2.status ELSE i1.status END AS related_status,
               u.name AS created_by_name
        FROM duplicate_links dl
        JOIN issues i1 ON i1.issue_id = dl.original_issue_id
        JOIN issues i2 ON i2.issue_id = dl.related_issue_id
        JOIN users u ON u.user_id = dl.created_by
        WHERE dl.college_id = ? AND (dl.original_issue_id = ? OR dl.related_issue_id = ?)
        ORDER BY dl.created_at DESC
      `)
      .all(issueId, issueId, collegeId, issueId, issueId) as DuplicateLinkJoinedRow[];

    issue.duplicateLinks = dupRows.map((d) => ({
      linkId: d.link_id,
      collegeId: d.college_id,
      originalIssueId: d.original_issue_id,
      relatedIssueId: d.related_issue_id,
      relatedTitle: d.related_title,
      relatedStatus: d.related_status,
      createdBy: d.created_by,
      createdByName: d.created_by_name,
      createdAt: d.created_at,
    }));

    // Compute live potential duplicates within same college (bounded to recent active issues)
    const collegeIssues = (
      db
        .prepare(`
          SELECT i.issue_id, i.college_id, i.building_id, b.name AS building_name,
                 i.location_details, i.category, i.title, i.description, i.status, i.created_at
          FROM issues i
          JOIN buildings b ON b.building_id = i.building_id
          WHERE i.college_id = ?
            AND i.issue_id != ?
            AND i.status NOT IN ('CONFIRMED_CLOSED', 'REJECTED', 'CANCELLED')
          ORDER BY i.created_at DESC
          LIMIT 250
        `)
        .all(collegeId, issueId) as DuplicateCandidateRow[]
    ).map((r) => ({
      issueId: r.issue_id,
      collegeId: r.college_id,
      buildingId: r.building_id,
      buildingName: r.building_name,
      locationDetails: r.location_details,
      category: r.category,
      title: r.title,
      description: r.description,
      status: r.status,
      createdAt: r.created_at,
    }));

    issue.potentialDuplicates = findPotentialDuplicates(
      {
        issueId: issue.issueId,
        collegeId: issue.collegeId,
        buildingId: issue.buildingId,
        locationDetails: issue.locationDetails,
        category: issue.category,
        title: issue.title,
        description: issue.description,
        createdAt: issue.createdAt,
      },
      collegeIssues
    );

    return issue;
  }

  // List issues strictly scoped to user's college and role permissions
  app.get('/api/issues', requireAuth, (req, res) => {
    const user = req.user!;
    if (user.role === 'SUPER_ADMIN' || !user.collegeId) {
      return res.status(403).json({
        error: 'Platform super admins do not have unrestricted access to individual college complaint records.',
      });
    }

    const conditions: string[] = ['i.college_id = ?'];
    const params: unknown[] = [user.collegeId];

    if (user.role === 'STUDENT' || user.role === 'FACULTY') {
      conditions.push('i.reporter_id = ?');
      params.push(user.userId);
    } else if (user.role === 'MAINTENANCE') {
      if (user.departmentId) {
        conditions.push('(i.assigned_to = ? OR (i.assigned_to IS NULL AND i.assigned_department_id = ?))');
        params.push(user.userId, user.departmentId);
      } else {
        conditions.push('i.assigned_to = ?');
        params.push(user.userId);
      }
    }

    const { status, priority, category, buildingId, departmentId, search, onlyOverdue, affectsTeaching } =
      req.query;

    if (typeof status === 'string' && status && status !== 'ALL') {
      conditions.push('i.status = ?');
      params.push(status);
    }
    if (typeof priority === 'string' && priority && priority !== 'ALL') {
      conditions.push('i.priority = ?');
      params.push(priority);
    }
    if (typeof category === 'string' && category && category !== 'ALL') {
      conditions.push('i.category = ?');
      params.push(category);
    }
    if (typeof buildingId === 'string' && buildingId && buildingId !== 'ALL') {
      conditions.push('i.building_id = ?');
      params.push(buildingId);
    }
    if (typeof departmentId === 'string' && departmentId && departmentId !== 'ALL') {
      conditions.push('i.assigned_department_id = ?');
      params.push(departmentId);
    }
    if (affectsTeaching === 'true') {
      conditions.push('i.affects_teaching = 1');
    }
    if (typeof search === 'string' && search.trim()) {
      const like = `%${search.trim()}%`;
      conditions.push('(i.title LIKE ? OR i.description LIKE ? OR i.issue_id LIKE ? OR i.location_details LIKE ?)');
      params.push(like, like, like, like);
    }

    const rows = queryIssueBase(
      `WHERE ${conditions.join(' AND ')} ORDER BY CASE i.priority WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END, i.created_at DESC`,
      params
    );

    let mapped = rows.map((r) => mapIssueRow(r));
    if (onlyOverdue === 'true') {
      mapped = mapped.filter((m) => m.isOverdue);
    }

    return res.json({ issues: mapped });
  });

  // Pre-submit duplicate check for reporter awareness
  app.post('/api/issues/check-duplicates', requireAuth, requireRole('STUDENT', 'FACULTY', 'COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      buildingId: z.string().min(1),
      locationDetails: z.string().default(''),
      category: z.enum(ISSUE_CATEGORY_VALUES),
      title: z.string().default(''),
      description: z.string().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid duplicate check payload.' });
    }

    const collegeId = req.user!.collegeId!;
    const existing = db
      .prepare(`
        SELECT i.issue_id, i.college_id, i.building_id, b.name AS building_name,
               i.location_details, i.category, i.title, i.description, i.status, i.created_at
        FROM issues i
        JOIN buildings b ON b.building_id = i.building_id
        WHERE i.college_id = ?
      `)
      .all(collegeId)
      .map((r: any) => ({
        issueId: r.issue_id,
        collegeId: r.college_id,
        buildingId: r.building_id,
        buildingName: r.building_name,
        locationDetails: r.location_details,
        category: r.category,
        title: r.title,
        description: r.description,
        status: r.status,
        createdAt: r.created_at,
      }));

    // For students/faculty, expose only non-private metadata (title, building, status, score)
    const matches = findPotentialDuplicates({ collegeId, ...parsed.data }, existing);
    return res.json({ matches });
  });

  // Create new issue (multipart/form-data or JSON) with optional photo + deterministic rules + Gemini analyzer
  app.post(
    '/api/issues',
    requireAuth,
    requireRole('STUDENT', 'FACULTY', 'COLLEGE_ADMIN'),
    aiRateLimit,
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        upload.single('image')(req, res, (err: any) => {
          if (err) {
            return res.status(400).json({ error: err.message || 'Image upload failed.' });
          }
          next();
        });
      } else {
        next();
      }
    },
    async (req, res) => {
      const user = req.user!;
      const collegeId = user.collegeId!;

      // Reject any client attempt to spoof collegeId
      if (req.body?.collegeId && req.body.collegeId !== collegeId) {
        return res.status(403).json({ error: 'Cannot submit issues for another college.' });
      }

      const rawBody = {
        title: typeof req.body?.title === 'string' ? req.body.title : '',
        description: typeof req.body?.description === 'string' ? req.body.description : '',
        category: req.body?.category,
        buildingId: typeof req.body?.buildingId === 'string' ? req.body.buildingId : '',
        locationDetails: typeof req.body?.locationDetails === 'string' ? req.body.locationDetails : '',
        affectedPeople: Number(req.body?.affectedPeople ?? 1),
        affectsTeaching:
          req.body?.affectsTeaching === true || req.body?.affectsTeaching === 'true',
        safetyFlag: req.body?.safetyFlag === true || req.body?.safetyFlag === 'true',
        reportedSeverity: req.body?.reportedSeverity || 'MEDIUM',
      };

      const schema = z.object({
        title: z.string().trim().min(5, 'Title must be at least 5 characters.').max(160),
        description: z.string().trim().min(10, 'Description must be at least 10 characters.').max(2500),
        category: z.enum(ISSUE_CATEGORY_VALUES),
        buildingId: z.string().min(1, 'Building selection is required.'),
        locationDetails: z.string().trim().min(2, 'Floor and room/location details are required.').max(200),
        affectedPeople: z.number().int().min(1).max(10000),
        affectsTeaching: z.boolean(),
        safetyFlag: z.boolean(),
        reportedSeverity: z.enum(PRIORITY_VALUES),
      });

      const parsed = schema.safeParse(rawBody);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid issue form input.' });
      }

      // Verify building belongs to caller's college
      const building = db
        .prepare('SELECT building_id, college_id, name FROM buildings WHERE building_id = ?')
        .get(parsed.data.buildingId) as { building_id: string; college_id: string; name: string } | undefined;

      if (!building || !assertSameCollege(collegeId, building.college_id)) {
        return res.status(403).json({ error: 'Selected building does not belong to your college.' });
      }

      // Validate optional uploaded image
      let savedFilename: string | null = null;
      let validatedImageForAi: { buffer: Buffer; mimeType: string } | null = null;
      if (req.file) {
        const check = validateImageBuffer(req.file.buffer, req.file.mimetype);
        if (!check.valid || !check.extension || !check.mimeType) {
          return res.status(400).json({ error: check.error || 'Invalid image file.' });
        }
        savedFilename = saveValidatedImage(uploadsDir, req.file.buffer, check.extension);
        validatedImageForAi = { buffer: req.file.buffer, mimeType: check.mimeType };
      }

      const collegeRow = db.prepare('SELECT priority_config_json FROM colleges WHERE college_id = ?').get(collegeId) as any;
      const priorityCfg = parsePriorityConfig(collegeRow?.priority_config_json);

      // Count recent recurring incidents in same building & category (last 30 days)
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
      const recentCountRow = db
        .prepare(`
          SELECT COUNT(*) AS cnt FROM issues
          WHERE college_id = ? AND building_id = ? AND category = ? AND created_at >= ?
        `)
        .get(collegeId, building.building_id, parsed.data.category, thirtyDaysAgo) as any;
      const recentRecurringCount = Number(recentCountRow?.cnt || 0);

      // Deterministic Priority Engine (always executes regardless of Gemini status)
      const deterministic = evaluateDeterministicPriority({
        title: parsed.data.title,
        description: parsed.data.description,
        category: parsed.data.category,
        reportedSeverity: parsed.data.reportedSeverity,
        safetyFlag: parsed.data.safetyFlag,
        affectedPeople: parsed.data.affectedPeople,
        affectsTeaching: parsed.data.affectsTeaching,
        hoursSinceReported: 0,
        recentRecurringCount,
        isOverdue: false,
        config: priorityCfg,
      });

      const departments = db
        .prepare('SELECT name FROM departments WHERE college_id = ?')
        .all(collegeId)
        .map((d: any) => d.name as string);

      // Run Gemini Smart Analyzer through server-side SDK (gracefully falls back if unavailable/fails)
      const aiOutcome = await analyzeIssueWithGemini({
        title: parsed.data.title,
        description: parsed.data.description,
        reportedCategory: parsed.data.category,
        buildingName: building.name,
        locationDetails: parsed.data.locationDetails,
        availableDepartments: departments,
        image: validatedImageForAi,
        clientOverride: geminiClientOverride,
      });

      const effectivePriority = resolvePriorityWithSafetyGuard(
        deterministic,
        aiOutcome.suggestedSeverity
      );

      const now = new Date().toISOString();
      const slaDueAt = calculateSlaDueIso(now, effectivePriority, priorityCfg);
      const issueId = generateId('ISS');

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO issues (
            issue_id, college_id, reporter_id, title, description, category, building_id,
            location_details, affected_people, affects_teaching, safety_flag, reported_severity,
            priority, priority_score, priority_explanation, safety_escalation_required, status,
            image_filename, sla_due_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REPORTED', ?, ?, ?, ?)
        `).run(
          issueId,
          collegeId,
          user.userId,
          parsed.data.title,
          parsed.data.description,
          parsed.data.category,
          building.building_id,
          parsed.data.locationDetails,
          parsed.data.affectedPeople,
          parsed.data.affectsTeaching ? 1 : 0,
          parsed.data.safetyFlag ? 1 : 0,
          parsed.data.reportedSeverity,
          effectivePriority,
          deterministic.score,
          deterministic.explanation,
          deterministic.safetyEscalationRequired ? 1 : 0,
          savedFilename,
          slaDueAt,
          now,
          now
        );

        db.prepare(`
          INSERT INTO ai_analysis (
            analysis_id, college_id, issue_id, model_used, status, image_analyzed,
            suggested_category, suggested_department, suggested_severity, suggested_action,
            confidence, safety_concern, explanation, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          generateId('AI'),
          collegeId,
          issueId,
          aiOutcome.modelUsed,
          aiOutcome.status,
          aiOutcome.imageAnalyzed ? 1 : 0,
          aiOutcome.suggestedCategory,
          aiOutcome.suggestedDepartment,
          aiOutcome.suggestedSeverity,
          aiOutcome.suggestedAction,
          aiOutcome.confidence,
          aiOutcome.safetyConcern ? 1 : 0,
          aiOutcome.explanation,
          now
        );

        recordHistory({
          collegeId,
          issueId,
          actorId: user.userId,
          action: 'ISSUE_REPORTED',
          oldValue: null,
          newValue: 'REPORTED',
          reason: deterministic.explanation,
        });

        notifyUser(
          collegeId,
          user.userId,
          issueId,
          `Your issue "${parsed.data.title}" (${issueId}) was submitted with ${effectivePriority} priority.`
        );

        const adminMsg = deterministic.safetyEscalationRequired
          ? `CRITICAL SAFETY ESCALATION: ${issueId} reported in ${building.name} (${parsed.data.locationDetails}) requires immediate human review.`
          : `New ${effectivePriority} priority issue ${issueId} reported in ${building.name}: "${parsed.data.title}".`;
        notifyCollegeAdmins(collegeId, issueId, adminMsg, user.userId);
      });

      tx();

      const fullIssue = loadFullIssueDetails(issueId, collegeId);
      return res.status(201).json({ issue: fullIssue });
    }
  );

  // Get single issue details with strict tenant + role check (single base query)
  app.get('/api/issues/:issueId', requireAuth, (req, res) => {
    const user = req.user!;
    const raw = queryIssueBase('WHERE i.issue_id = ?', [req.params.issueId])[0];
    if (!raw) {
      return res.status(404).json({ error: 'Issue not found.' });
    }

    const allowed = canUserViewIssue({
      userRole: user.role,
      userId: user.userId,
      userCollegeId: user.collegeId,
      userDepartmentId: user.departmentId,
      issueCollegeId: raw.college_id,
      issueReporterId: raw.reporter_id,
      issueAssignedTo: raw.assigned_to,
      issueAssignedDepartmentId: raw.assigned_department_id,
    });

    if (!allowed) {
      return res.status(403).json({ error: 'Access denied to this issue.' });
    }

    const issue = loadFullIssueDetails(raw.issue_id, raw.college_id, raw);
    return res.json({ issue });
  });

  // College Admin triage: update category, department, priority with audit history
  app.patch('/api/issues/:issueId/triage', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      category: z.enum(ISSUE_CATEGORY_VALUES).optional(),
      priority: z.enum(PRIORITY_VALUES).optional(),
      assignedDepartmentId: z.string().nullable().optional(),
      reason: z.string().trim().min(3, 'Please provide a brief audit reason for triage changes.').max(400),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid triage update.' });
    }

    const user = req.user!;
    const collegeId = user.collegeId!;
    const issue = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(req.params.issueId) as any;
    if (!issue || !assertSameCollege(collegeId, issue.college_id)) {
      return res.status(403).json({ error: 'Issue not found in your college.' });
    }

    if (parsed.data.assignedDepartmentId) {
      const dept = db
        .prepare('SELECT college_id FROM departments WHERE department_id = ?')
        .get(parsed.data.assignedDepartmentId) as any;
      if (!dept || !assertSameCollege(collegeId, dept.college_id)) {
        return res.status(403).json({ error: 'Cannot assign a department from another college.' });
      }
    }

    const newCategory = parsed.data.category ?? issue.category;
    const newPriority = parsed.data.priority ?? issue.priority;
    const newDeptId =
      parsed.data.assignedDepartmentId !== undefined
        ? parsed.data.assignedDepartmentId
        : issue.assigned_department_id;

    const collegeRow = db.prepare('SELECT priority_config_json FROM colleges WHERE college_id = ?').get(collegeId) as any;
    const priorityCfg = parsePriorityConfig(collegeRow?.priority_config_json);
    const newSlaDue =
      newPriority !== issue.priority
        ? calculateSlaDueIso(issue.created_at, newPriority, priorityCfg)
        : issue.sla_due_at;

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE issues
        SET category = ?, priority = ?, assigned_department_id = ?, sla_due_at = ?, updated_at = ?
        WHERE issue_id = ? AND college_id = ?
      `).run(newCategory, newPriority, newDeptId, newSlaDue, now, issue.issue_id, collegeId);

      if (newCategory !== issue.category) {
        recordHistory({
          collegeId,
          issueId: issue.issue_id,
          actorId: user.userId,
          action: 'CATEGORY_UPDATED',
          oldValue: issue.category,
          newValue: newCategory,
          reason: parsed.data.reason,
        });
      }
      if (newPriority !== issue.priority) {
        recordHistory({
          collegeId,
          issueId: issue.issue_id,
          actorId: user.userId,
          action: 'PRIORITY_UPDATED',
          oldValue: issue.priority,
          newValue: newPriority,
          reason: parsed.data.reason,
        });
      }
      if (newDeptId !== issue.assigned_department_id) {
        recordHistory({
          collegeId,
          issueId: issue.issue_id,
          actorId: user.userId,
          action: 'DEPARTMENT_UPDATED',
          oldValue: issue.assigned_department_id,
          newValue: newDeptId,
          reason: parsed.data.reason,
        });
      }

      if (issue.status === 'REPORTED') {
        db.prepare(`UPDATE issues SET status = 'UNDER_REVIEW', updated_at = ? WHERE issue_id = ?`).run(now, issue.issue_id);
        recordHistory({
          collegeId,
          issueId: issue.issue_id,
          actorId: user.userId,
          action: 'STATUS_CHANGED',
          oldValue: 'REPORTED',
          newValue: 'UNDER_REVIEW',
          reason: 'Reviewed during admin triage',
        });
      }
    });
    tx();

    return res.json({ issue: loadFullIssueDetails(issue.issue_id, collegeId) });
  });

  // College Admin: assign or reassign maintenance staff (strictly same-college)
  app.post('/api/issues/:issueId/assign', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      technicianId: z.string().min(1),
      departmentId: z.string().nullable().optional(),
      reason: z.string().trim().max(400).optional(),
      idempotencyKey: z.string().trim().max(100).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'A valid technicianId is required.' });
    }

    const user = req.user!;
    const collegeId = user.collegeId!;
    const issue = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(req.params.issueId) as any;
    if (!issue || !assertSameCollege(collegeId, issue.college_id)) {
      return res.status(403).json({ error: 'Issue not found in your college.' });
    }

    if (issue.status === 'CONFIRMED_CLOSED' || issue.status === 'CANCELLED' || issue.status === 'REJECTED') {
      return res.status(400).json({ error: `Cannot assign a ${issue.status} issue.` });
    }

    const tech = db
      .prepare('SELECT user_id, name, role, college_id, department_id, status FROM users WHERE user_id = ?')
      .get(parsed.data.technicianId) as any;

    if (!tech || !assertSameCollege(collegeId, tech.college_id)) {
      return res.status(403).json({ error: 'Cannot assign maintenance staff across colleges.' });
    }
    if (tech.role !== 'MAINTENANCE' || tech.status !== 'ACTIVE') {
      return res.status(400).json({ error: 'Selected user is not an active maintenance staff member.' });
    }

    const deptId = parsed.data.departmentId ?? tech.department_id ?? issue.assigned_department_id;
    if (deptId) {
      const dept = db.prepare('SELECT college_id FROM departments WHERE department_id = ?').get(deptId) as any;
      if (!dept || !assertSameCollege(collegeId, dept.college_id)) {
        return res.status(403).json({ error: 'Department does not belong to your college.' });
      }
    }

    // Deduplicate identical reassignment with same idempotencyKey
    if (parsed.data.idempotencyKey) {
      const dup = db
        .prepare('SELECT 1 FROM issue_history WHERE issue_id = ? AND idempotency_key = ?')
        .get(issue.issue_id, parsed.data.idempotencyKey);
      if (dup) {
        return res.json({ issue: loadFullIssueDetails(issue.issue_id, collegeId), deduplicated: true });
      }
    }

    const now = new Date().toISOString();
    const targetStatus: IssueStatus =
      issue.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'ASSIGNED';

    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE issues
        SET assigned_to = ?, assigned_department_id = ?, status = ?, updated_at = ?
        WHERE issue_id = ? AND college_id = ?
      `).run(tech.user_id, deptId, targetStatus, now, issue.issue_id, collegeId);

      db.prepare(`
        INSERT INTO assignments (assignment_id, college_id, issue_id, technician_id, assigned_by, assigned_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(generateId('ASGN'), collegeId, issue.issue_id, tech.user_id, user.userId, now);

      recordHistory({
        collegeId,
        issueId: issue.issue_id,
        actorId: user.userId,
        action: 'ASSIGNED_TECHNICIAN',
        oldValue: issue.assigned_to ? `${issue.status} (${issue.assigned_to})` : issue.status,
        newValue: `${targetStatus} (${tech.name})`,
        reason: parsed.data.reason || `Assigned to ${tech.name}`,
        idempotencyKey: parsed.data.idempotencyKey || null,
      });

      notifyUser(
        collegeId,
        tech.user_id,
        issue.issue_id,
        `You have been assigned ${issue.priority} issue ${issue.issue_id}: "${issue.title}".`,
        'ASSIGNMENT'
      );
      notifyUser(
        collegeId,
        issue.reporter_id,
        issue.issue_id,
        `Your issue ${issue.issue_id} has been assigned to ${tech.name}.`,
        'STATUS_UPDATE'
      );
    });
    tx();

    return res.json({ issue: loadFullIssueDetails(issue.issue_id, collegeId) });
  });

  // Status transition endpoint (with backend FSM validation, idempotency, and notifications)
  app.post('/api/issues/:issueId/status', requireAuth, (req, res) => {
    const schema = z.object({
      targetStatus: z.enum(STATUS_VALUES),
      reason: z.string().trim().max(1000).optional(),
      resolutionNotes: z.string().trim().max(2000).optional(),
      adminUnavailableOverride: z.boolean().optional(),
      idempotencyKey: z.string().trim().max(100).optional(),
      feedbackRating: z.number().int().min(1).max(5).optional(),
      feedbackComment: z.string().trim().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid status transition request.' });
    }

    const user = req.user!;
    const issue = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(req.params.issueId) as any;
    if (!issue) {
      return res.status(404).json({ error: 'Issue not found.' });
    }
    if (!assertSameCollege(user.collegeId, issue.college_id)) {
      return res.status(403).json({ error: 'Cannot modify issues from another college.' });
    }

    // Idempotency check BEFORE transition validation so repeated requests don't error or duplicate history
    if (parsed.data.idempotencyKey) {
      const existing = db
        .prepare('SELECT history_id FROM issue_history WHERE issue_id = ? AND idempotency_key = ?')
        .get(issue.issue_id, parsed.data.idempotencyKey);
      if (existing) {
        return res.json({
          issue: loadFullIssueDetails(issue.issue_id, issue.college_id),
          deduplicated: true,
        });
      }
    }

    const check = validateStatusTransition({
      currentStatus: issue.status,
      targetStatus: parsed.data.targetStatus,
      actorRole: user.role,
      actorId: user.userId,
      actorDepartmentId: user.departmentId,
      issueReporterId: issue.reporter_id,
      issueAssignedTo: issue.assigned_to,
      issueAssignedDepartmentId: issue.assigned_department_id,
      reason: parsed.data.reason,
      adminUnavailableOverride: parsed.data.adminUnavailableOverride,
    });

    if (!check.allowed) {
      return res.status(403).json({ error: check.error || 'Status transition not allowed.' });
    }

    if (parsed.data.targetStatus === 'RESOLVED') {
      const notes = (parsed.data.resolutionNotes || parsed.data.reason || '').trim();
      if (notes.length < 5) {
        return res.status(400).json({
          error: 'Marking an issue as resolved requires resolution notes (at least 5 characters).',
        });
      }
      const collegeRow = db
        .prepare('SELECT details_json FROM colleges WHERE college_id = ?')
        .get(issue.college_id) as { details_json: string | null } | undefined;
      const collegeDetails = parseCollegeDetails(collegeRow?.details_json);
      if (collegeDetails.escalationSettings.requirePhotoForResolution && !issue.resolution_image_filename) {
        return res.status(400).json({
          error: 'College policy requires uploading resolution photo evidence before marking this issue Resolved.',
        });
      }
    }

    const now = new Date().toISOString();
    const collegeId = issue.college_id;
    const assignedToAfter =
      parsed.data.targetStatus === 'IN_PROGRESS' && !issue.assigned_to && user.role === 'MAINTENANCE'
        ? user.userId
        : issue.assigned_to;

    const resolutionNotes =
      parsed.data.targetStatus === 'RESOLVED'
        ? (parsed.data.resolutionNotes || parsed.data.reason || '').trim()
        : issue.resolution_notes;

    const resolvedAt = parsed.data.targetStatus === 'RESOLVED' ? now : issue.resolved_at;
    const closedAt = parsed.data.targetStatus === 'CONFIRMED_CLOSED' ? now : issue.closed_at;
    const inlineRating =
      parsed.data.targetStatus === 'CONFIRMED_CLOSED' &&
      issue.reporter_id === user.userId &&
      typeof parsed.data.feedbackRating === 'number'
        ? parsed.data.feedbackRating
        : issue.feedback_rating;
    const inlineComment =
      parsed.data.targetStatus === 'CONFIRMED_CLOSED' &&
      issue.reporter_id === user.userId &&
      typeof parsed.data.feedbackRating === 'number'
        ? (parsed.data.feedbackComment || '').trim()
        : issue.feedback_comment;

    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE issues
        SET status = ?, assigned_to = ?, resolution_notes = ?, resolved_at = ?, closed_at = ?,
            feedback_rating = ?, feedback_comment = ?, updated_at = ?
        WHERE issue_id = ? AND college_id = ?
      `).run(
        parsed.data.targetStatus,
        assignedToAfter,
        resolutionNotes,
        resolvedAt,
        closedAt,
        inlineRating,
        inlineComment,
        now,
        issue.issue_id,
        collegeId
      );

      recordHistory({
        collegeId,
        issueId: issue.issue_id,
        actorId: user.userId,
        action: parsed.data.adminUnavailableOverride ? 'ADMIN_OVERRIDE_CLOSED' : 'STATUS_CHANGED',
        oldValue: issue.status,
        newValue: parsed.data.targetStatus,
        reason: (parsed.data.reason || parsed.data.resolutionNotes || '').trim() || null,
        idempotencyKey: parsed.data.idempotencyKey || null,
      });

      // Emit meaningful notifications
      const statusLabel = parsed.data.targetStatus.replace(/_/g, ' ');
      if (parsed.data.targetStatus === 'RESOLVED') {
        notifyUser(
          collegeId,
          issue.reporter_id,
          issue.issue_id,
          `Issue ${issue.issue_id} ("${issue.title}") was marked RESOLVED by ${user.name}. Please review and confirm resolution or reopen.`
        );
        notifyCollegeAdmins(
          collegeId,
          issue.issue_id,
          `Issue ${issue.issue_id} was marked RESOLVED by ${user.name}, awaiting reporter confirmation.`,
          user.userId
        );
      } else if (parsed.data.targetStatus === 'REOPENED') {
        if (issue.assigned_to) {
          notifyUser(
            collegeId,
            issue.assigned_to,
            issue.issue_id,
            `Issue ${issue.issue_id} was REOPENED by ${user.name}: ${parsed.data.reason}`
          );
        }
        notifyCollegeAdmins(
          collegeId,
          issue.issue_id,
          `Issue ${issue.issue_id} was REOPENED by ${user.name}: ${parsed.data.reason}`,
          user.userId
        );
      } else if (parsed.data.targetStatus === 'CONFIRMED_CLOSED') {
        if (issue.assigned_to) {
          notifyUser(
            collegeId,
            issue.assigned_to,
            issue.issue_id,
            `Resolution confirmed for issue ${issue.issue_id} ("${issue.title}").`
          );
        }
        notifyCollegeAdmins(
          collegeId,
          issue.issue_id,
          `Issue ${issue.issue_id} is now CONFIRMED CLOSED.`,
          user.userId
        );
      } else {
        if (user.userId !== issue.reporter_id) {
          notifyUser(
            collegeId,
            issue.reporter_id,
            issue.issue_id,
            `Issue ${issue.issue_id} status updated to ${statusLabel} by ${user.name}.`
          );
        }
      }
    });
    tx();

    return res.json({ issue: loadFullIssueDetails(issue.issue_id, collegeId) });
  });

  // Add work note, clarification, or additional info request
  app.post('/api/issues/:issueId/notes', requireAuth, (req, res) => {
    const schema = z.object({
      note: z.string().trim().min(3, 'Note must be at least 3 characters.').max(1500),
      kind: z.enum(['WORK_NOTE', 'CLARIFICATION', 'INFO_REQUESTED']).default('WORK_NOTE'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid note.' });
    }

    const user = req.user!;
    const issue = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(req.params.issueId) as any;
    if (!issue) {
      return res.status(404).json({ error: 'Issue not found.' });
    }

    const canView = canUserViewIssue({
      userRole: user.role,
      userId: user.userId,
      userCollegeId: user.collegeId,
      userDepartmentId: user.departmentId,
      issueCollegeId: issue.college_id,
      issueReporterId: issue.reporter_id,
      issueAssignedTo: issue.assigned_to,
      issueAssignedDepartmentId: issue.assigned_department_id,
    });
    if (!canView) {
      return res.status(403).json({ error: 'You are not authorized to comment on this issue.' });
    }
    if (user.role === 'MAINTENANCE' && issue.assigned_to !== user.userId) {
      return res.status(403).json({ error: 'Only the assigned technician can post work notes on this task.' });
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE issues SET updated_at = ? WHERE issue_id = ?').run(now, issue.issue_id);
    recordHistory({
      collegeId: issue.college_id,
      issueId: issue.issue_id,
      actorId: user.userId,
      action: parsed.data.kind,
      oldValue: null,
      newValue: parsed.data.note,
      reason: parsed.data.kind === 'INFO_REQUESTED' ? 'Additional information requested' : null,
    });

    if (parsed.data.kind === 'INFO_REQUESTED') {
      notifyUser(
        issue.college_id,
        issue.reporter_id,
        issue.issue_id,
        `Additional information requested on ${issue.issue_id} by ${user.name}: ${parsed.data.note}`
      );
    } else if (user.userId === issue.reporter_id && issue.assigned_to) {
      notifyUser(
        issue.college_id,
        issue.assigned_to,
        issue.issue_id,
        `Reporter added clarification on ${issue.issue_id}: ${parsed.data.note}`
      );
    } else if (user.userId !== issue.reporter_id) {
      notifyUser(
        issue.college_id,
        issue.reporter_id,
        issue.issue_id,
        `Work note added to ${issue.issue_id} by ${user.name}.`
      );
    }

    return res.json({ issue: loadFullIssueDetails(issue.issue_id, issue.college_id) });
  });

  // Upload resolution evidence (Maintenance) or additional clarification photo (Reporter/Faculty)
  app.post(
    '/api/issues/:issueId/evidence',
    requireAuth,
    (req, res, next) => {
      upload.single('image')(req, res, (err: any) => {
        if (err) {
          return res.status(400).json({ error: err.message || 'Image upload failed.' });
        }
        next();
      });
    },
    (req, res) => {
      const user = req.user!;
      const issue = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(req.params.issueId) as any;
      if (!issue || !assertSameCollege(user.collegeId, issue.college_id)) {
        return res.status(403).json({ error: 'Access denied to this issue.' });
      }

      const isAssignedTech = user.role === 'MAINTENANCE' && issue.assigned_to === user.userId;
      const isReporter = issue.reporter_id === user.userId;
      const isAdmin = user.role === 'COLLEGE_ADMIN';

      if (!isAssignedTech && !isReporter && !isAdmin) {
        return res.status(403).json({ error: 'Only the assigned technician, reporter, or college admin can attach evidence.' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'An image file is required.' });
      }

      const check = validateImageBuffer(req.file.buffer, req.file.mimetype);
      if (!check.valid || !check.extension) {
        return res.status(400).json({ error: check.error || 'Invalid image file.' });
      }

      const filename = saveValidatedImage(uploadsDir, req.file.buffer, check.extension);
      const now = new Date().toISOString();

      if (isAssignedTech || isAdmin) {
        db.prepare('UPDATE issues SET resolution_image_filename = ?, updated_at = ? WHERE issue_id = ?')
          .run(filename, now, issue.issue_id);
        recordHistory({
          collegeId: issue.college_id,
          issueId: issue.issue_id,
          actorId: user.userId,
          action: 'RESOLUTION_EVIDENCE_UPLOADED',
          oldValue: null,
          newValue: filename,
          reason: 'Resolution photo evidence attached',
        });
      } else {
        db.prepare('UPDATE issues SET image_filename = ?, updated_at = ? WHERE issue_id = ?')
          .run(filename, now, issue.issue_id);
        recordHistory({
          collegeId: issue.college_id,
          issueId: issue.issue_id,
          actorId: user.userId,
          action: 'REPORTER_EVIDENCE_UPLOADED',
          oldValue: null,
          newValue: filename,
          reason: 'Additional reporter photo attached',
        });
      }

      return res.json({ issue: loadFullIssueDetails(issue.issue_id, issue.college_id) });
    }
  );

  // Submit post-resolution feedback (Reporter only, after CONFIRMED_CLOSED)
  app.post('/api/issues/:issueId/feedback', requireAuth, (req, res) => {
    const schema = z.object({
      rating: z.number().int().min(1).max(5),
      comment: z.string().trim().max(1000).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Rating must be between 1 and 5.' });
    }

    const user = req.user!;
    const issue = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(req.params.issueId) as any;
    if (!issue || !assertSameCollege(user.collegeId, issue.college_id)) {
      return res.status(403).json({ error: 'Issue not found in your college.' });
    }
    if (issue.reporter_id !== user.userId) {
      return res.status(403).json({ error: 'Only the original reporter can submit resolution feedback.' });
    }
    if (issue.status !== 'CONFIRMED_CLOSED') {
      return res.status(400).json({ error: 'Feedback can only be submitted after resolution is confirmed closed.' });
    }

    db.prepare('UPDATE issues SET feedback_rating = ?, feedback_comment = ?, updated_at = ? WHERE issue_id = ?')
      .run(parsed.data.rating, parsed.data.comment, new Date().toISOString(), issue.issue_id);

    recordHistory({
      collegeId: issue.college_id,
      issueId: issue.issue_id,
      actorId: user.userId,
      action: 'FEEDBACK_SUBMITTED',
      oldValue: null,
      newValue: `${parsed.data.rating}/5`,
      reason: parsed.data.comment || 'Reporter submitted feedback',
    });

    if (issue.assigned_to) {
      notifyUser(
        issue.college_id,
        issue.assigned_to,
        issue.issue_id,
        `Resolution feedback (${parsed.data.rating}/5) received on ${issue.issue_id}: "${issue.title}".`,
        'FEEDBACK'
      );
    }
    notifyCollegeAdmins(
      issue.college_id,
      issue.issue_id,
      `Resolution feedback (${parsed.data.rating}/5) submitted on ${issue.issue_id}.`,
      user.userId,
      'FEEDBACK'
    );

    return res.json({ issue: loadFullIssueDetails(issue.issue_id, issue.college_id) });
  });

  // Link duplicate issues (preserves both records & audit histories, never deletes)
  app.post('/api/issues/:issueId/duplicates', requireAuth, requireRole('COLLEGE_ADMIN', 'FACULTY', 'STUDENT'), (req, res) => {
    const schema = z.object({ relatedIssueId: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'relatedIssueId is required.' });
    }

    const user = req.user!;
    const collegeId = user.collegeId!;
    const original = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(req.params.issueId) as any;
    const related = db.prepare('SELECT * FROM issues WHERE issue_id = ?').get(parsed.data.relatedIssueId) as any;

    if (!original || !related) {
      return res.status(404).json({ error: 'One or both issues were not found.' });
    }
    if (!assertSameCollege(collegeId, original.college_id) || !assertSameCollege(collegeId, related.college_id)) {
      return res.status(403).json({ error: 'Cannot link issues across different colleges.' });
    }
    if (original.issue_id === related.issue_id) {
      return res.status(400).json({ error: 'Cannot link an issue to itself.' });
    }
    if (user.role !== 'COLLEGE_ADMIN' && original.reporter_id !== user.userId) {
      return res.status(403).json({ error: 'Only a college admin or the reporter can link potential duplicates.' });
    }

    const now = new Date().toISOString();
    try {
      db.prepare(`
        INSERT INTO duplicate_links (link_id, college_id, original_issue_id, related_issue_id, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(generateId('DUP'), collegeId, original.issue_id, related.issue_id, user.userId, now);
    } catch {
      return res.status(409).json({ error: 'These two issues are already linked as potential duplicates.' });
    }

    recordHistory({
      collegeId,
      issueId: original.issue_id,
      actorId: user.userId,
      action: 'DUPLICATE_LINKED',
      oldValue: null,
      newValue: related.issue_id,
      reason: `Linked as potential duplicate of ${related.issue_id} (both records preserved)`,
    });

    return res.status(201).json({ issue: loadFullIssueDetails(original.issue_id, collegeId) });
  });

  // Escalate overdue and critical open issues
  app.post('/api/issues/escalate-overdue', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const user = req.user!;
    const collegeId = user.collegeId!;
    const nowIso = new Date().toISOString();

    const overdueRows = db
      .prepare(`
        SELECT * FROM issues
        WHERE college_id = ?
          AND status NOT IN ('RESOLVED', 'CONFIRMED_CLOSED', 'REJECTED', 'CANCELLED')
          AND (sla_due_at < ? OR priority = 'CRITICAL')
      `)
      .all(collegeId, nowIso) as any[];

    let escalatedCount = 0;
    const tx = db.transaction(() => {
      for (const issue of overdueRows) {
        const nextPriority: IssuePriority =
          issue.priority === 'LOW' ? 'MEDIUM' : issue.priority === 'MEDIUM' ? 'HIGH' : 'CRITICAL';
        if (nextPriority !== issue.priority) {
          db.prepare('UPDATE issues SET priority = ?, updated_at = ? WHERE issue_id = ?')
            .run(nextPriority, nowIso, issue.issue_id);
          recordHistory({
            collegeId,
            issueId: issue.issue_id,
            actorId: user.userId,
            action: 'ESCALATED_OVERDUE',
            oldValue: issue.priority,
            newValue: nextPriority,
            reason: 'Escalated during admin overdue/critical SLA review',
          });
        }
        if (issue.assigned_to) {
          notifyUser(
            collegeId,
            issue.assigned_to,
            issue.issue_id,
            `ESCALATION ALERT: ${issue.issue_id} ("${issue.title}") is critical or past SLA and requires immediate action.`,
            'ESCALATION'
          );
        }
        escalatedCount += 1;
      }
    });
    tx();

    return res.json({ escalatedCount });
  });

  // ==================== ANALYTICS, INFRASTRUCTURE HEALTH & ADVANCED REPORTING ====================

  function buildAnalyticsForCollege(collegeId: string): AnalyticsSummary {
    const cached = tenantCache.get<AnalyticsSummary>(collegeId, 'analytics');
    if (cached) {
      return cached;
    }

    const reopenRows = db
      .prepare(`
        SELECT issue_id, COUNT(*) AS cnt
        FROM issue_history
        WHERE college_id = ? AND new_value = 'REOPENED'
        GROUP BY issue_id
      `)
      .all(collegeId) as { issue_id: string; cnt: number }[];
    const reopenMap = new Map(reopenRows.map((r) => [r.issue_id, r.cnt]));

    const issueRows = (
      db
        .prepare(`
          SELECT i.issue_id, i.college_id, i.title, i.category, i.building_id, b.name AS building_name,
                 b.location_details AS building_location, i.priority, i.status,
                 i.assigned_department_id, d.name AS assigned_department_name,
                 u.name AS assigned_to_name,
                 i.feedback_rating, i.feedback_comment,
                 i.sla_due_at, i.created_at, i.updated_at, i.resolved_at, i.closed_at
          FROM issues i
          JOIN buildings b ON b.building_id = i.building_id
          LEFT JOIN departments d ON d.department_id = i.assigned_department_id
          LEFT JOIN users u ON u.user_id = i.assigned_to
          WHERE i.college_id = ?
        `)
        .all(collegeId) as AnalyticsIssueRow[]
    ).map((r) => ({
      issueId: r.issue_id,
      collegeId: r.college_id,
      title: r.title,
      category: r.category,
      buildingId: r.building_id,
      buildingName: r.building_name,
      buildingLocation: r.building_location,
      priority: r.priority,
      status: r.status,
      assignedDepartmentId: r.assigned_department_id,
      assignedDepartmentName: r.assigned_department_name,
      assignedToName: r.assigned_to_name ?? null,
      feedbackRating: r.feedback_rating ?? null,
      feedbackComment: r.feedback_comment ?? null,
      reopenCount: reopenMap.get(r.issue_id) ?? (r.status === 'REOPENED' ? 1 : 0),
      slaDueAt: r.sla_due_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      resolvedAt: r.resolved_at,
      closedAt: r.closed_at,
    }));

    const buildings = (
      db
        .prepare('SELECT building_id, name, location_details FROM buildings WHERE college_id = ?')
        .all(collegeId) as Array<{ building_id: string; name: string; location_details: string }>
    ).map((b) => ({
      buildingId: b.building_id,
      name: b.name,
      locationDetails: b.location_details,
    }));

    const departments = (
      db
        .prepare('SELECT department_id, name FROM departments WHERE college_id = ?')
        .all(collegeId) as Array<{ department_id: string; name: string }>
    ).map((d) => ({
      departmentId: d.department_id,
      name: d.name,
    }));

    const summary = calculateCollegeAnalytics({
      collegeId,
      issues: issueRows,
      buildings,
      departments,
    });
    tenantCache.set(collegeId, 'analytics', summary, 30_000);
    return summary;
  }

  function queryFilteredIssuesForReport(collegeId: string, rawQuery: any): {
    filters: ReportFilterParams;
    issues: IssueRecord[];
    buildingName?: string;
    departmentName?: string;
  } {
    const startDate = typeof rawQuery.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawQuery.startDate.trim())
      ? rawQuery.startDate.trim()
      : undefined;
    const endDate = typeof rawQuery.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawQuery.endDate.trim())
      ? rawQuery.endDate.trim()
      : undefined;
    const departmentId =
      typeof rawQuery.departmentId === 'string' && rawQuery.departmentId.trim() && rawQuery.departmentId !== 'ALL'
        ? rawQuery.departmentId.trim()
        : undefined;
    const buildingId =
      typeof rawQuery.buildingId === 'string' && rawQuery.buildingId.trim() && rawQuery.buildingId !== 'ALL'
        ? rawQuery.buildingId.trim()
        : undefined;
    const status =
      typeof rawQuery.status === 'string' && (STATUS_VALUES as readonly string[]).includes(rawQuery.status)
        ? rawQuery.status
        : undefined;
    const category =
      typeof rawQuery.category === 'string' && (CATEGORY_VALUES as readonly string[]).includes(rawQuery.category)
        ? rawQuery.category
        : undefined;
    const priority =
      typeof rawQuery.priority === 'string' && (PRIORITY_VALUES as readonly string[]).includes(rawQuery.priority)
        ? rawQuery.priority
        : undefined;

    const clauses: string[] = ['i.college_id = ?'];
    const params: unknown[] = [collegeId];

    if (startDate) {
      clauses.push('i.created_at >= ?');
      params.push(`${startDate}T00:00:00.000Z`);
    }
    if (endDate) {
      clauses.push('i.created_at <= ?');
      params.push(`${endDate}T23:59:59.999Z`);
    }
    if (departmentId) {
      clauses.push('i.assigned_department_id = ?');
      params.push(departmentId);
    }
    if (buildingId) {
      clauses.push('i.building_id = ?');
      params.push(buildingId);
    }
    if (status) {
      clauses.push('i.status = ?');
      params.push(status);
    }
    if (category) {
      clauses.push('i.category = ?');
      params.push(category);
    }
    if (priority) {
      clauses.push('i.priority = ?');
      params.push(priority);
    }

    const rows = queryIssueBase(`WHERE ${clauses.join(' AND ')} ORDER BY i.created_at DESC`, params);
    const nowMs = Date.now();
    const issues = rows.map((r) => mapIssueRow(r, nowMs));

    const bRow = buildingId
      ? (db.prepare('SELECT name FROM buildings WHERE building_id = ? AND college_id = ?').get(buildingId, collegeId) as any)
      : null;
    const dRow = departmentId
      ? (db.prepare('SELECT name FROM departments WHERE department_id = ? AND college_id = ?').get(departmentId, collegeId) as any)
      : null;

    return {
      filters: { startDate, endDate, departmentId, buildingId, status, category, priority },
      issues,
      buildingName: bRow?.name,
      departmentName: dRow?.name,
    };
  }

  app.get('/api/analytics/overview', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const analytics = buildAnalyticsForCollege(req.user!.collegeId!);
    return res.json({ analytics });
  });

  app.post('/api/analytics/ai-insights', requireAuth, requireRole('COLLEGE_ADMIN'), aiRateLimit, async (req, res) => {
    const collegeId = req.user!.collegeId!;
    const college = db.prepare('SELECT name FROM colleges WHERE college_id = ?').get(collegeId) as any;
    const analytics = buildAnalyticsForCollege(collegeId);

    const insights = await generateAdminInsightsWithGemini({
      collegeName: college?.name || 'College',
      analytics,
      clientOverride: geminiClientOverride,
    });

    return res.json({ insights });
  });

  app.get('/api/analytics/report-preview', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const { filters, issues } = queryFilteredIssuesForReport(collegeId, req.query);
    const closedSet = new Set(['RESOLVED', 'CONFIRMED_CLOSED', 'REJECTED', 'CANCELLED']);
    const openCount = issues.filter((i) => !closedSet.has(i.status)).length;
    const overdueCount = issues.filter((i) => i.isOverdue).length;
    const resolvedCount = issues.filter((i) => i.status === 'RESOLVED' || i.status === 'CONFIRMED_CLOSED').length;
    return res.json({
      filters,
      totalMatches: issues.length,
      openCount,
      overdueCount,
      resolvedCount,
    });
  });

  app.get('/api/analytics/export.csv', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const { issues } = queryFilteredIssuesForReport(collegeId, req.query);

    const headers = [
      'Issue ID',
      'Title',
      'Category',
      'Building',
      'Location',
      'Priority',
      'Priority Score',
      'Status',
      'Overdue',
      'Affects Teaching',
      'Safety Escalation',
      'Assigned Department',
      'Assigned Technician',
      'Feedback Rating',
      'Created At',
      'SLA Due At',
      'Resolved At',
      'Closed At',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of issues) {
      lines.push(
        [
          r.issueId,
          r.title,
          r.category,
          r.buildingName,
          r.locationDetails,
          r.priority,
          r.priorityScore,
          r.status,
          r.isOverdue ? 'Yes' : 'No',
          r.affectsTeaching ? 'Yes' : 'No',
          r.safetyEscalationRequired ? 'Yes' : 'No',
          r.assignedDepartmentName || '',
          r.assignedToName || '',
          r.feedbackRating ?? '',
          r.createdAt,
          r.slaDueAt,
          r.resolvedAt || '',
          r.closedAt || '',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="campuspulse-report-${collegeId}.csv"`);
    return res.send(lines.join('\n'));
  });

  app.get('/api/analytics/export.pdf', requireAuth, requireRole('COLLEGE_ADMIN'), async (req, res) => {
    try {
      const collegeId = req.user!.collegeId!;
      const college = db
        .prepare('SELECT name, institution_code FROM colleges WHERE college_id = ?')
        .get(collegeId) as { name: string; institution_code: string } | undefined;
      const { filters, issues, buildingName, departmentName } = queryFilteredIssuesForReport(
        collegeId,
        req.query
      );

      const pdfBuffer = await generateOperationsReportPdf({
        collegeName: college?.name || 'College',
        institutionCode: college?.institution_code || collegeId,
        generatedBy: req.user!.name,
        generatedAt: new Date().toISOString(),
        filters,
        issues,
        filterLabels: { buildingName, departmentName },
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="campuspulse-report-${collegeId}-${new Date().toISOString().slice(0, 10)}.pdf"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(pdfBuffer);
    } catch (err) {
      console.error('[CampusPulse PDF Export Error]', err);
      return res.status(500).json({ error: 'Unable to generate PDF operations report.' });
    }
  });

  // ==================== CAMPUS AI ASSISTANT (ROLE- & COLLEGE-SCOPED) ====================

  app.get('/api/assistant/messages', requireAuth, (req, res) => {
    const rows = db
      .prepare(`
        SELECT message_id, sender, content, model_used, created_at
        FROM assistant_messages
        WHERE user_id = ?
        ORDER BY created_at ASC
        LIMIT 40
      `)
      .all(req.user!.userId) as any[];

    return res.json({
      messages: rows.map((r) => ({
        messageId: r.message_id,
        sender: r.sender,
        content: r.content,
        modelUsed: r.model_used ?? null,
        createdAt: r.created_at,
      })),
    });
  });

  app.delete('/api/assistant/messages', requireAuth, (req, res) => {
    db.prepare('DELETE FROM assistant_messages WHERE user_id = ?').run(req.user!.userId);
    return res.json({ ok: true });
  });

  app.post('/api/assistant/chat', requireAuth, aiRateLimit, async (req, res) => {
    const schema = z.object({
      message: z.string().trim().min(2).max(1200),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a message between 2 and 1200 characters.' });
    }

    const user = req.user!;
    const firstName = user.name.trim().split(/\s+/)[0] || user.name;

    // Build strictly authorized, PII-free context scoped to user role and college
    let authorizedContext: Record<string, unknown> = {
      role: user.role,
      collegeName: user.collegeName || null,
    };

    if (user.role === 'SUPER_ADMIN') {
      const colleges = db
        .prepare(
          user.isDemoAccount
            ? 'SELECT name, institution_code, status FROM colleges WHERE is_demo = 1 ORDER BY name ASC'
            : 'SELECT name, institution_code, status FROM colleges WHERE is_demo = 0 ORDER BY name ASC'
        )
        .all() as any[];
      authorizedContext = {
        role: 'SUPER_ADMIN',
        scope: user.isDemoAccount ? 'Demo Sandbox Colleges Only' : 'Production Colleges',
        collegeCount: colleges.length,
        colleges: colleges.map((c) => ({
          name: c.name,
          institutionCode: c.institution_code,
          status: c.status,
        })),
        note: 'Super admins govern institutions and platform health and do not access private student/faculty complaint records.',
      };
    } else if (user.collegeId) {
      const collegeRow = db
        .prepare('SELECT name, institution_code, priority_config_json, details_json FROM colleges WHERE college_id = ?')
        .get(user.collegeId) as any;
      const priorityCfg = parsePriorityConfig(collegeRow?.priority_config_json);
      const details = parseCollegeDetails(collegeRow?.details_json);
      const buildings = db
        .prepare('SELECT name, location_details FROM buildings WHERE college_id = ? ORDER BY name ASC')
        .all(user.collegeId) as any[];
      const departments = db
        .prepare('SELECT name, description FROM departments WHERE college_id = ? ORDER BY name ASC')
        .all(user.collegeId) as any[];

      const baseCollegeInfo = {
        collegeName: collegeRow?.name || user.collegeName,
        tagline: details.tagline || undefined,
        supportEmail: details.supportEmail || undefined,
        buildings: buildings.map((b) => ({ name: b.name, location: b.location_details })),
        departments: departments.map((d) => ({ name: d.name, scope: d.description })),
        enabledCategories: details.categories.filter((c) => c.enabled).map((c) => c.label),
        slaTargetsHours: {
          critical: priorityCfg.criticalSlaHours,
          high: priorityCfg.highSlaHours,
          medium: priorityCfg.mediumSlaHours,
          low: priorityCfg.lowSlaHours,
        },
        requirePhotoForResolution: details.escalationSettings.requirePhotoForResolution,
      };

      if (user.role === 'STUDENT' || user.role === 'FACULTY') {
        // Strictly ONLY this user's own reported issues (never any other user's complaints)
        const ownIssues = db
          .prepare(`
            SELECT i.issue_id, i.title, i.category, i.status, i.priority, i.sla_due_at,
                   i.updated_at, b.name AS building_name, d.name AS department_name
            FROM issues i
            JOIN buildings b ON b.building_id = i.building_id
            LEFT JOIN departments d ON d.department_id = i.assigned_department_id
            WHERE i.college_id = ? AND i.reporter_id = ?
            ORDER BY i.updated_at DESC
            LIMIT 15
          `)
          .all(user.collegeId, user.userId) as any[];

        authorizedContext = {
          ...baseCollegeInfo,
          role: user.role,
          ownSubmittedIssuesCount: ownIssues.length,
          ownSubmittedIssues: ownIssues.map((i) => ({
            issueId: i.issue_id,
            title: i.title,
            category: i.category,
            status: i.status,
            priority: i.priority,
            building: i.building_name,
            department: i.department_name || 'Pending assignment',
            slaDueAt: i.sla_due_at,
            updatedAt: i.updated_at,
          })),
        };
      } else if (user.role === 'MAINTENANCE') {
        const assignedIssues = db
          .prepare(`
            SELECT i.issue_id, i.title, i.category, i.status, i.priority, i.sla_due_at,
                   b.name AS building_name, i.location_details
            FROM issues i
            JOIN buildings b ON b.building_id = i.building_id
            WHERE i.college_id = ?
              AND (i.assigned_to = ? OR (i.assigned_to IS NULL AND i.assigned_department_id = ?))
              AND i.status NOT IN ('CONFIRMED_CLOSED', 'REJECTED', 'CANCELLED')
            ORDER BY i.updated_at DESC
            LIMIT 15
          `)
          .all(user.collegeId, user.userId, user.departmentId || '__NONE__') as any[];

        const upcomingPm = db
          .prepare(`
            SELECT ps.schedule_id, ps.title, ps.due_date, ps.frequency, ps.status, b.name AS building_name
            FROM preventive_schedules ps
            JOIN buildings b ON b.building_id = ps.building_id
            WHERE ps.college_id = ? AND ps.assigned_to = ? AND ps.status != 'COMPLETED'
            ORDER BY ps.due_date ASC
            LIMIT 10
          `)
          .all(user.collegeId, user.userId) as any[];

        authorizedContext = {
          ...baseCollegeInfo,
          role: 'MAINTENANCE',
          department: user.departmentName || 'General Maintenance',
          activeAssignedTasks: assignedIssues.map((i) => ({
            issueId: i.issue_id,
            title: i.title,
            category: i.category,
            status: i.status,
            priority: i.priority,
            building: i.building_name,
            location: i.location_details,
            slaDueAt: i.sla_due_at,
          })),
          preventiveSchedulesAssigned: upcomingPm.map((p) => ({
            scheduleId: p.schedule_id,
            title: p.title,
            building: p.building_name,
            dueDate: p.due_date,
            frequency: p.frequency,
            status: p.status,
          })),
        };
      } else if (user.role === 'COLLEGE_ADMIN') {
        // Strictly aggregated operational metrics — no reporter emails or private personal info
        const summary = buildAnalyticsForCollege(user.collegeId);
        const pmCount = db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM preventive_schedules WHERE college_id = ? AND status != 'COMPLETED'"
          )
          .get(user.collegeId) as { cnt: number };

        authorizedContext = {
          ...baseCollegeInfo,
          role: 'COLLEGE_ADMIN',
          operationalMetrics: {
            totalIssues: summary.totalIssues,
            openIssues: summary.openIssues,
            overdueIssues: summary.overdueIssues,
            criticalOpenIssues: summary.criticalOpenIssues,
            resolvedOrClosedIssues: summary.resolvedOrClosedIssues,
            avgResolutionHours: summary.avgResolutionHours,
            avgFeedbackRating: summary.resolutionQuality.averageRating,
            reopenedIssueCount: summary.resolutionQuality.reopenedIssueCount,
            activePreventiveSchedules: pmCount.cnt,
          },
          topHotspots: summary.buildingHotspots.slice(0, 5).map((b) => ({
            building: b.buildingName,
            openIssues: b.openIssues,
            overdueIssues: b.overdueIssues,
            healthStatus: b.healthStatus,
            topCategory: b.topCategory,
          })),
          recurringPatterns: summary.recurringPatterns.slice(0, 5).map((r) => ({
            building: r.buildingName,
            category: r.category,
            count: r.count,
            openCount: r.openCount,
          })),
        };
      }
    }

    const recentHistory = db
      .prepare(`
        SELECT sender, content
        FROM assistant_messages
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 8
      `)
      .all(user.userId)
      .reverse() as Array<{ sender: 'USER' | 'ASSISTANT'; content: string }>;

    const outcome = await chatWithCampusAssistant({
      userRole: user.role,
      userFirstName: firstName,
      collegeName: user.collegeName || null,
      authorizedContext,
      history: recentHistory,
      userMessage: parsed.data.message,
      clientOverride: geminiClientOverride,
    });

    if (outcome.status === 'UNAVAILABLE') {
      return res.status(503).json({ error: outcome.errorMessage });
    }
    if (outcome.status === 'FAILED') {
      return res.status(502).json({ error: outcome.errorMessage });
    }

    const nowUser = new Date().toISOString();
    const nowReply = new Date(Date.now() + 1).toISOString();
    const userMsgId = generateId('AMSG');
    const botMsgId = generateId('AMSG');

    const insertMsg = db.prepare(`
      INSERT INTO assistant_messages (message_id, user_id, college_id, sender, content, model_used, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const tx = db.transaction(() => {
      insertMsg.run(userMsgId, user.userId, user.collegeId, 'USER', parsed.data.message, null, nowUser);
      insertMsg.run(botMsgId, user.userId, user.collegeId, 'ASSISTANT', outcome.reply, outcome.modelUsed, nowReply);
    });
    tx();

    return res.json({
      userMessage: {
        messageId: userMsgId,
        sender: 'USER',
        content: parsed.data.message,
        modelUsed: null,
        createdAt: nowUser,
      },
      assistantMessage: {
        messageId: botMsgId,
        sender: 'ASSISTANT',
        content: outcome.reply,
        modelUsed: outcome.modelUsed,
        createdAt: nowReply,
      },
    });
  });

  // ==================== PREVENTIVE MAINTENANCE SCHEDULER ====================

  function advanceDueDate(isoDate: string, frequency: PreventiveFrequency): string {
    const base = new Date(`${isoDate.slice(0, 10)}T12:00:00.000Z`);
    if (Number.isNaN(base.getTime())) {
      return new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    }
    if (frequency === 'WEEKLY') {
      base.setUTCDate(base.getUTCDate() + 7);
    } else if (frequency === 'MONTHLY') {
      base.setUTCMonth(base.getUTCMonth() + 1);
    } else if (frequency === 'QUARTERLY') {
      base.setUTCMonth(base.getUTCMonth() + 3);
    }
    return base.toISOString().slice(0, 10);
  }

  function mapPreventiveRow(r: any, todayDate: string): PreventiveSchedule {
    const isOverdue = r.status !== 'COMPLETED' && String(r.due_date).slice(0, 10) < todayDate;
    return {
      scheduleId: r.schedule_id,
      collegeId: r.college_id,
      title: r.title,
      description: r.description,
      buildingId: r.building_id,
      buildingName: r.building_name,
      departmentId: r.department_id ?? null,
      departmentName: r.department_name ?? null,
      category: r.category,
      assignedTo: r.assigned_to ?? null,
      assignedToName: r.assigned_to_name ?? null,
      frequency: r.frequency,
      dueDate: r.due_date,
      status: isOverdue ? 'OVERDUE' : r.status,
      isOverdue,
      lastCompletedAt: r.last_completed_at ?? null,
      completionNotes: r.completion_notes ?? null,
      completionCount: Number(r.completion_count || 0),
      reminderSentAt: r.reminder_sent_at ?? null,
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  function loadPreventiveSchedules(collegeId: string, user: AuthenticatedUser): PreventiveSchedule[] {
    const todayDate = new Date().toISOString().slice(0, 10);
    const baseSql = `
      SELECT ps.*,
             b.name AS building_name,
             d.name AS department_name,
             tech.name AS assigned_to_name,
             creator.name AS created_by_name,
             (SELECT COUNT(*) FROM preventive_completions pc WHERE pc.schedule_id = ps.schedule_id) AS completion_count
      FROM preventive_schedules ps
      JOIN buildings b ON b.building_id = ps.building_id
      LEFT JOIN departments d ON d.department_id = ps.department_id
      LEFT JOIN users tech ON tech.user_id = ps.assigned_to
      JOIN users creator ON creator.user_id = ps.created_by
    `;
    let rows: any[];
    if (user.role === 'COLLEGE_ADMIN') {
      rows = db
        .prepare(`${baseSql} WHERE ps.college_id = ? ORDER BY ps.due_date ASC, ps.created_at DESC`)
        .all(collegeId) as any[];
    } else {
      rows = db
        .prepare(`
          ${baseSql}
          WHERE ps.college_id = ?
            AND (ps.assigned_to = ? OR (ps.assigned_to IS NULL AND ps.department_id = ?))
          ORDER BY ps.due_date ASC, ps.created_at DESC
        `)
        .all(collegeId, user.userId, user.departmentId || '__NONE__') as any[];
    }
    return rows.map((r) => mapPreventiveRow(r, todayDate));
  }

  app.get('/api/maintenance/schedules', requireAuth, requireRole('COLLEGE_ADMIN', 'MAINTENANCE'), (req, res) => {
    const user = req.user!;
    const collegeId = user.collegeId!;
    const schedules = loadPreventiveSchedules(collegeId, user);

    // Derive recurring problem recommendations from real college issue clusters (2+ issues in building+category)
    const activeKeys = new Set(
      schedules.filter((s) => s.status !== 'COMPLETED').map((s) => `${s.buildingId}::${s.category}`)
    );
    const analytics = buildAnalyticsForCollege(collegeId);
    const recommendations: PreventiveRecommendation[] = analytics.recurringPatterns.map((p) => ({
      buildingId: p.buildingId,
      buildingName: p.buildingName,
      category: p.category,
      issueCount: p.count,
      openCount: p.openCount,
      latestReportedAt: p.latestReportedAt,
      hasActiveSchedule: activeKeys.has(`${p.buildingId}::${p.category}`),
    }));

    return res.json({ schedules, recommendations });
  });

  app.post('/api/maintenance/schedules', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      title: z.string().trim().min(4).max(160),
      description: z.string().trim().max(1200).default(''),
      buildingId: z.string().min(1),
      departmentId: z.string().nullable().optional(),
      category: z.enum(CATEGORY_VALUES),
      assignedTo: z.string().nullable().optional(),
      frequency: z.enum(['ONCE', 'WEEKLY', 'MONTHLY', 'QUARTERLY']),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date must be YYYY-MM-DD'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid inspection title, building, category, frequency, and due date (YYYY-MM-DD).' });
    }

    const user = req.user!;
    const collegeId = user.collegeId!;

    const bldg = db
      .prepare('SELECT building_id, name FROM buildings WHERE building_id = ? AND college_id = ?')
      .get(parsed.data.buildingId, collegeId) as { building_id: string; name: string } | undefined;
    if (!bldg) {
      return res.status(400).json({ error: 'Selected building does not belong to your college.' });
    }

    let deptId: string | null = parsed.data.departmentId || null;
    if (deptId) {
      const dept = db
        .prepare('SELECT department_id FROM departments WHERE department_id = ? AND college_id = ?')
        .get(deptId, collegeId);
      if (!dept) {
        return res.status(400).json({ error: 'Selected department does not belong to your college.' });
      }
    }

    let techId: string | null = parsed.data.assignedTo || null;
    if (techId) {
      const tech = db
        .prepare(
          "SELECT user_id, department_id FROM users WHERE user_id = ? AND college_id = ? AND role = 'MAINTENANCE' AND status = 'ACTIVE'"
        )
        .get(techId, collegeId) as { user_id: string; department_id: string | null } | undefined;
      if (!tech) {
        return res.status(400).json({ error: 'Assigned technician must be an active maintenance staff member in your college.' });
      }
      if (!deptId && tech.department_id) {
        deptId = tech.department_id;
      }
    }

    const scheduleId = generateId('PM');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO preventive_schedules (
        schedule_id, college_id, title, description, building_id, department_id, category,
        assigned_to, frequency, due_date, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?)
    `).run(
      scheduleId,
      collegeId,
      parsed.data.title,
      parsed.data.description,
      bldg.building_id,
      deptId,
      parsed.data.category,
      techId,
      parsed.data.frequency,
      parsed.data.dueDate,
      user.userId,
      now,
      now
    );

    if (techId) {
      notifyUser(
        collegeId,
        techId,
        null,
        `New preventive maintenance schedule assigned: "${parsed.data.title}" (${bldg.name}, due ${parsed.data.dueDate}).`,
        'MAINTENANCE'
      );
    }

    const created = loadPreventiveSchedules(collegeId, user).find((s) => s.scheduleId === scheduleId);
    return res.status(201).json({ schedule: created });
  });

  app.patch('/api/maintenance/schedules/:scheduleId', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const schema = z.object({
      title: z.string().trim().min(4).max(160).optional(),
      description: z.string().trim().max(1200).optional(),
      assignedTo: z.string().nullable().optional(),
      departmentId: z.string().nullable().optional(),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      frequency: z.enum(['ONCE', 'WEEKLY', 'MONTHLY', 'QUARTERLY']).optional(),
      status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid schedule update fields.' });
    }

    const user = req.user!;
    const collegeId = user.collegeId!;
    const existing = db
      .prepare('SELECT * FROM preventive_schedules WHERE schedule_id = ? AND college_id = ?')
      .get(req.params.scheduleId, collegeId) as any;
    if (!existing) {
      return res.status(404).json({ error: 'Preventive schedule not found in your college.' });
    }

    const nextAssignedTo =
      parsed.data.assignedTo !== undefined ? parsed.data.assignedTo : existing.assigned_to;
    if (nextAssignedTo) {
      const tech = db
        .prepare(
          "SELECT user_id FROM users WHERE user_id = ? AND college_id = ? AND role = 'MAINTENANCE' AND status = 'ACTIVE'"
        )
        .get(nextAssignedTo, collegeId);
      if (!tech) {
        return res.status(400).json({ error: 'Assigned technician must be an active maintenance staff member in your college.' });
      }
    }

    const nextDeptId =
      parsed.data.departmentId !== undefined ? parsed.data.departmentId : existing.department_id;
    if (nextDeptId) {
      const dept = db
        .prepare('SELECT department_id FROM departments WHERE department_id = ? AND college_id = ?')
        .get(nextDeptId, collegeId);
      if (!dept) {
        return res.status(400).json({ error: 'Selected department does not belong to your college.' });
      }
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE preventive_schedules
      SET title = ?, description = ?, assigned_to = ?, department_id = ?, due_date = ?,
          frequency = ?, status = ?, updated_at = ?
      WHERE schedule_id = ? AND college_id = ?
    `).run(
      parsed.data.title ?? existing.title,
      parsed.data.description ?? existing.description,
      nextAssignedTo,
      nextDeptId,
      parsed.data.dueDate ?? existing.due_date,
      parsed.data.frequency ?? existing.frequency,
      parsed.data.status ?? existing.status,
      now,
      existing.schedule_id,
      collegeId
    );

    const updated = loadPreventiveSchedules(collegeId, user).find((s) => s.scheduleId === existing.schedule_id);
    return res.json({ schedule: updated });
  });

  app.post(
    '/api/maintenance/schedules/:scheduleId/complete',
    requireAuth,
    requireRole('COLLEGE_ADMIN', 'MAINTENANCE'),
    (req, res) => {
      const schema = z.object({
        notes: z.string().trim().min(3).max(1000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Provide inspection completion notes (at least 3 characters).' });
      }

      const user = req.user!;
      const collegeId = user.collegeId!;
      const existing = db
        .prepare('SELECT * FROM preventive_schedules WHERE schedule_id = ? AND college_id = ?')
        .get(req.params.scheduleId, collegeId) as any;
      if (!existing) {
        return res.status(404).json({ error: 'Preventive schedule not found in your college.' });
      }
      if (
        user.role === 'MAINTENANCE' &&
        existing.assigned_to &&
        existing.assigned_to !== user.userId
      ) {
        return res.status(403).json({ error: 'You can only complete preventive schedules assigned to you.' });
      }

      const now = new Date().toISOString();
      const isRecurring = existing.frequency !== 'ONCE';
      const nextDueDate = isRecurring ? advanceDueDate(existing.due_date, existing.frequency) : existing.due_date;
      const nextStatus = isRecurring ? 'SCHEDULED' : 'COMPLETED';

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO preventive_completions (completion_id, schedule_id, college_id, completed_by, notes, completed_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(generateId('PMC'), existing.schedule_id, collegeId, user.userId, parsed.data.notes, now);

        db.prepare(`
          UPDATE preventive_schedules
          SET status = ?, due_date = ?, last_completed_at = ?, completion_notes = ?, reminder_sent_at = NULL, updated_at = ?
          WHERE schedule_id = ? AND college_id = ?
        `).run(nextStatus, nextDueDate, now, parsed.data.notes, now, existing.schedule_id, collegeId);

        notifyCollegeAdmins(
          collegeId,
          null,
          `Preventive inspection "${existing.title}" completed by ${user.name}.${isRecurring ? ` Next due date advanced to ${nextDueDate}.` : ''}`,
          user.userId,
          'MAINTENANCE'
        );
      });
      tx();

      const updated = loadPreventiveSchedules(collegeId, user).find((s) => s.scheduleId === existing.schedule_id);
      return res.json({ schedule: updated, nextCycleScheduled: isRecurring });
    }
  );

  app.delete('/api/maintenance/schedules/:scheduleId', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const existing = db
      .prepare('SELECT schedule_id FROM preventive_schedules WHERE schedule_id = ? AND college_id = ?')
      .get(req.params.scheduleId, collegeId);
    if (!existing) {
      return res.status(404).json({ error: 'Preventive schedule not found in your college.' });
    }
    db.prepare('DELETE FROM preventive_schedules WHERE schedule_id = ? AND college_id = ?')
      .run(req.params.scheduleId, collegeId);
    return res.json({ ok: true });
  });

  app.post('/api/maintenance/schedules/send-reminders', requireAuth, requireRole('COLLEGE_ADMIN'), (req, res) => {
    const collegeId = req.user!.collegeId!;
    const now = new Date();
    const nowIso = now.toISOString();
    const horizonDate = new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();

    const dueSoon = db
      .prepare(`
        SELECT ps.*, b.name AS building_name
        FROM preventive_schedules ps
        JOIN buildings b ON b.building_id = ps.building_id
        WHERE ps.college_id = ?
          AND ps.status != 'COMPLETED'
          AND ps.due_date <= ?
          AND (ps.reminder_sent_at IS NULL OR ps.reminder_sent_at < ?)
      `)
      .all(collegeId, horizonDate, twentyFourHoursAgo) as any[];

    let remindersSent = 0;
    const todayDate = nowIso.slice(0, 10);

    const tx = db.transaction(() => {
      for (const sched of dueSoon) {
        const overdue = String(sched.due_date).slice(0, 10) < todayDate;
        const msg = overdue
          ? `OVERDUE PREVENTIVE INSPECTION: "${sched.title}" (${sched.building_name}) was due on ${sched.due_date}.`
          : `PREVENTIVE MAINTENANCE REMINDER: "${sched.title}" (${sched.building_name}) is due on ${sched.due_date}.`;

        if (sched.assigned_to) {
          notifyUser(collegeId, sched.assigned_to, null, msg, 'MAINTENANCE');
        } else {
          notifyCollegeAdmins(collegeId, null, `${msg} (Unassigned — please assign a technician.)`, undefined, 'MAINTENANCE');
        }
        db.prepare('UPDATE preventive_schedules SET reminder_sent_at = ?, updated_at = ? WHERE schedule_id = ?')
          .run(nowIso, nowIso, sched.schedule_id);
        remindersSent += 1;
      }
    });
    tx();

    return res.json({ remindersSent });
  });

  // ==================== SMART NOTIFICATION CENTER ====================

  app.get('/api/notifications', requireAuth, (req, res) => {
    const unreadOnly = req.query.unreadOnly === 'true';
    const category = typeof req.query.category === 'string' && req.query.category !== 'ALL'
      ? req.query.category.trim().toUpperCase()
      : null;

    const clauses: string[] = ['user_id = ?'];
    const params: unknown[] = [req.user!.userId];
    if (unreadOnly) {
      clauses.push('read = 0');
    }
    if (category) {
      clauses.push('category = ?');
      params.push(category);
    }

    const rows = db
      .prepare(`
        SELECT * FROM notifications
        WHERE ${clauses.join(' AND ')}
        ORDER BY created_at DESC LIMIT 80
      `)
      .all(...params) as any[];

    const unreadCount =
      !unreadOnly && !category && rows.length < 80
        ? rows.reduce((acc, r) => acc + (r.read ? 0 : 1), 0)
        : (
            db
              .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND read = 0')
              .get(req.user!.userId) as { cnt: number }
          ).cnt;

    return res.json({
      notifications: rows.map((r) => ({
        notificationId: r.notification_id,
        collegeId: r.college_id,
        userId: r.user_id,
        issueId: r.issue_id,
        category: (r.category || 'STATUS_UPDATE') as NotificationCategory,
        message: r.message,
        read: Boolean(r.read),
        createdAt: r.created_at,
      })),
      unreadCount,
      preferences: getUserNotificationPreferences(req.user!.userId),
    });
  });

  app.get('/api/notifications/preferences', requireAuth, (req, res) => {
    return res.json({ preferences: getUserNotificationPreferences(req.user!.userId) });
  });

  app.patch('/api/notifications/preferences', requireAuth, (req, res) => {
    const schema = z.object({
      statusUpdates: z.boolean(),
      assignments: z.boolean(),
      escalations: z.boolean(),
      maintenanceReminders: z.boolean(),
      feedbackUpdates: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid notification preferences.' });
    }
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO notification_preferences (
        user_id, status_updates, assignments, escalations, maintenance_reminders, feedback_updates, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        status_updates = excluded.status_updates,
        assignments = excluded.assignments,
        escalations = excluded.escalations,
        maintenance_reminders = excluded.maintenance_reminders,
        feedback_updates = excluded.feedback_updates,
        updated_at = excluded.updated_at
    `).run(
      req.user!.userId,
      parsed.data.statusUpdates ? 1 : 0,
      parsed.data.assignments ? 1 : 0,
      parsed.data.escalations ? 1 : 0,
      parsed.data.maintenanceReminders ? 1 : 0,
      parsed.data.feedbackUpdates ? 1 : 0,
      now
    );

    return res.json({ preferences: parsed.data });
  });

  app.post('/api/notifications/:notificationId/read', requireAuth, (req, res) => {
    db.prepare('UPDATE notifications SET read = 1 WHERE notification_id = ? AND user_id = ?')
      .run(req.params.notificationId, req.user!.userId);
    return res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req, res) => {
    db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user!.userId);
    return res.json({ ok: true });
  });

  // ==================== PROTECTED TENANT-AUTHORIZED IMAGE SERVING ====================

  app.get('/api/uploads/:filename', requireAuth, (req, res) => {
    const filename = String(req.params.filename || '');
    const safePath = resolveSafeUploadPath(uploadsDir, filename);
    if (!safePath) {
      return res.status(400).json({ error: 'Invalid filename.' });
    }

    // Check if filename is an authorized college logo belonging to the caller's college
    const logoCollege = db
      .prepare('SELECT college_id FROM colleges WHERE logo_filename = ?')
      .get(filename) as { college_id: string } | undefined;

    if (logoCollege) {
      if (
        req.user!.role !== 'SUPER_ADMIN' &&
        !assertSameCollege(req.user!.collegeId, logoCollege.college_id)
      ) {
        return res.status(403).json({ error: 'Access denied to this institution logo.' });
      }
    } else {
      const issue = db
        .prepare('SELECT * FROM issues WHERE image_filename = ? OR resolution_image_filename = ?')
        .get(filename, filename) as RawIssueRow | undefined;

      if (!issue) {
        return res.status(404).json({ error: 'Attachment not found.' });
      }

      const allowed = canUserViewIssue({
        userRole: req.user!.role,
        userId: req.user!.userId,
        userCollegeId: req.user!.collegeId,
        userDepartmentId: req.user!.departmentId,
        issueCollegeId: issue.college_id,
        issueReporterId: issue.reporter_id,
        issueAssignedTo: issue.assigned_to,
        issueAssignedDepartmentId: issue.assigned_department_id,
      });

      if (!allowed) {
        return res.status(403).json({ error: 'Access denied to this attachment.' });
      }
    }

    if (!fs.existsSync(safePath)) {
      return res.status(404).json({ error: 'Attachment file is missing on storage.' });
    }

    const ext = path.extname(safePath).toLowerCase();
    const mime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';

    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(safePath);
  });

  // Safe error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[CampusPulse API Error]', message);
    if (res.headersSent) return;
    res.status(500).json({ error: 'An unexpected server error occurred.' });
  });

  return app;
}
