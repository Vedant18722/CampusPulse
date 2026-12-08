import { describe, expect, it } from 'vitest';
import { calculateCollegeAnalytics } from '../server/rules/analyticsEngine.ts';
import { findPotentialDuplicates } from '../server/rules/duplicateEngine.ts';
import {
  evaluateDeterministicPriority,
  resolvePriorityWithSafetyGuard,
} from '../server/rules/priorityEngine.ts';
import {
  assertSameCollege,
  canUserViewIssue,
  validateStatusTransition,
} from '../server/rules/workflowEngine.ts';
import {
  analyzeIssueWithGemini,
  chatWithCampusAssistant,
  clearGeminiCaches,
  parseAndValidateAiAnalysisJson,
  sanitizeTextForAi,
} from '../server/services/geminiService.ts';
import {
  escapeCsvCell,
  resolveSafeUploadPath,
  validateImageBuffer,
} from '../server/services/security.ts';
import { TenantCache } from '../server/services/tenantCache.ts';
import fs from 'node:fs';
import path from 'node:path';
import { getErrorMessage, isAbortError } from '../src/lib/errors.ts';
import { DEFAULT_PRIORITY_CONFIG } from '../src/shared/types.ts';
import {
  isValidEmail,
  validateInstitutionCodeFormat,
  validatePasswordStrength,
  validatePriorityThresholds,
} from '../src/shared/validation.ts';
import {
  buildPathForAuthRoute,
  canAccessRoute,
  getDefaultRouteForRole,
  parseAuthRoute,
  parsePublicRoute,
  resolveAuthorizedRoute,
} from '../src/lib/router.ts';

describe('Deterministic Priority Engine', () => {
  it('scores a routine low-impact single-person report as LOW', () => {
    const res = evaluateDeterministicPriority({
      title: 'Loose chair armrest in study carrel',
      description: 'Minor wobble on chair armrest near window.',
      category: 'FURNITURE',
      reportedSeverity: 'LOW',
      safetyFlag: false,
      affectedPeople: 1,
      affectsTeaching: false,
      hoursSinceReported: 0,
      recentRecurringCount: 0,
      isOverdue: false,
    });
    expect(res.priority).toBe('LOW');
    expect(res.safetyEscalationRequired).toBe(false);
    expect(res.score).toBeLessThan(30);
  });

  it('escalates teaching-impacting recurring issues to HIGH or CRITICAL', () => {
    const res = evaluateDeterministicPriority({
      title: 'Lecture hall HVAC failing repeatedly',
      description: 'Cooling off during 110-student lecture.',
      category: 'HVAC',
      reportedSeverity: 'HIGH',
      safetyFlag: false,
      affectedPeople: 110,
      affectsTeaching: true,
      hoursSinceReported: 30,
      recentRecurringCount: 2,
      isOverdue: true,
    });
    expect(res.priority).toBe('CRITICAL');
    expect(res.score).toBe(100);
  });

  it('flags critical safety keywords even when reporter selects LOW severity and prevents AI downgrade', () => {
    const res = evaluateDeterministicPriority({
      title: 'Minor outlet issue',
      description: 'There is a sparking live wire with a burning smell under desk 4.',
      category: 'ELECTRICAL',
      reportedSeverity: 'LOW',
      safetyFlag: false,
      affectedPeople: 2,
      affectsTeaching: false,
      hoursSinceReported: 0,
      recentRecurringCount: 0,
      isOverdue: false,
    });
    expect(res.priority).toBe('CRITICAL');
    expect(res.safetyEscalationRequired).toBe(true);

    // AI recommendation of LOW must never downgrade a safety escalation
    const effective = resolvePriorityWithSafetyGuard(res, 'LOW');
    expect(effective).toBe('CRITICAL');
  });

  it('respects custom college threshold overrides', () => {
    const res = evaluateDeterministicPriority({
      title: 'Classroom microphone battery pack broken',
      description: 'Wireless mic clips are cracked in room 12.',
      category: 'IT_AV',
      reportedSeverity: 'MEDIUM',
      safetyFlag: false,
      affectedPeople: 20,
      affectsTeaching: true,
      hoursSinceReported: 0,
      recentRecurringCount: 0,
      isOverdue: false,
      config: { highThreshold: 40, criticalThreshold: 70 },
    });
    expect(res.score).toBeGreaterThanOrEqual(40);
    expect(res.priority).toBe('HIGH');
  });
});

describe('Workflow State Machine, RBAC & Tenant Isolation', () => {
  it('blocks maintenance staff from marking CONFIRMED_CLOSED directly', () => {
    const res = validateStatusTransition({
      currentStatus: 'RESOLVED',
      targetStatus: 'CONFIRMED_CLOSED',
      actorRole: 'MAINTENANCE',
      actorId: 'tech-1',
      actorDepartmentId: 'dept-1',
      issueReporterId: 'stu-1',
      issueAssignedTo: 'tech-1',
      issueAssignedDepartmentId: 'dept-1',
    });
    expect(res.allowed).toBe(false);
  });

  it('requires mandatory reason when reopening or rejecting an issue', () => {
    const reopenNoReason = validateStatusTransition({
      currentStatus: 'RESOLVED',
      targetStatus: 'REOPENED',
      actorRole: 'STUDENT',
      actorId: 'stu-1',
      actorDepartmentId: null,
      issueReporterId: 'stu-1',
      issueAssignedTo: 'tech-1',
      issueAssignedDepartmentId: 'dept-1',
      reason: 'no',
    });
    expect(reopenNoReason.allowed).toBe(false);

    const reopenValid = validateStatusTransition({
      currentStatus: 'RESOLVED',
      targetStatus: 'REOPENED',
      actorRole: 'STUDENT',
      actorId: 'stu-1',
      actorDepartmentId: null,
      issueReporterId: 'stu-1',
      issueAssignedTo: 'tech-1',
      issueAssignedDepartmentId: 'dept-1',
      reason: 'Projector still flickers after 5 minutes of use.',
    });
    expect(reopenValid.allowed).toBe(true);
  });

  it('allows college admin unavailable-reporter closure override only with detailed reason', () => {
    const denied = validateStatusTransition({
      currentStatus: 'RESOLVED',
      targetStatus: 'CONFIRMED_CLOSED',
      actorRole: 'COLLEGE_ADMIN',
      actorId: 'adm-1',
      actorDepartmentId: null,
      issueReporterId: 'stu-1',
      issueAssignedTo: 'tech-1',
      issueAssignedDepartmentId: 'dept-1',
      adminUnavailableOverride: true,
      reason: 'short',
    });
    expect(denied.allowed).toBe(false);

    const allowed = validateStatusTransition({
      currentStatus: 'RESOLVED',
      targetStatus: 'CONFIRMED_CLOSED',
      actorRole: 'COLLEGE_ADMIN',
      actorId: 'adm-1',
      actorDepartmentId: null,
      issueReporterId: 'stu-1',
      issueAssignedTo: 'tech-1',
      issueAssignedDepartmentId: 'dept-1',
      adminUnavailableOverride: true,
      reason: 'Reporter graduated; facility supervisor inspected and verified repair.',
    });
    expect(allowed.allowed).toBe(true);
  });

  it('enforces college isolation and role privacy in canUserViewIssue', () => {
    expect(assertSameCollege('col-a', 'col-b')).toBe(false);
    expect(assertSameCollege('col-a', 'col-a')).toBe(true);

    // Student cannot view another student's private report
    expect(
      canUserViewIssue({
        userRole: 'STUDENT',
        userId: 'stu-2',
        userCollegeId: 'col-a',
        userDepartmentId: null,
        issueCollegeId: 'col-a',
        issueReporterId: 'stu-1',
        issueAssignedTo: null,
        issueAssignedDepartmentId: null,
      })
    ).toBe(false);

    // Super admin cannot read private complaint records
    expect(
      canUserViewIssue({
        userRole: 'SUPER_ADMIN',
        userId: 'super-1',
        userCollegeId: null,
        userDepartmentId: null,
        issueCollegeId: 'col-a',
        issueReporterId: 'stu-1',
        issueAssignedTo: null,
        issueAssignedDepartmentId: null,
      })
    ).toBe(false);

    // Cross-college admin cannot view another college's issue
    expect(
      canUserViewIssue({
        userRole: 'COLLEGE_ADMIN',
        userId: 'adm-b',
        userCollegeId: 'col-b',
        userDepartmentId: null,
        issueCollegeId: 'col-a',
        issueReporterId: 'stu-1',
        issueAssignedTo: null,
        issueAssignedDepartmentId: null,
      })
    ).toBe(false);
  });
});

describe('Duplicate Detection Engine', () => {
  it('detects similar open issues in the same college and excludes cross-college or closed issues', () => {
    const now = new Date().toISOString();
    const matches = findPotentialDuplicates(
      {
        collegeId: 'col-a',
        buildingId: 'bldg-1',
        locationDetails: 'Floor 3, Room 302',
        category: 'IT_AV',
        title: 'Projector HDMI flickering in Room 302',
        description: 'Ceiling projector keeps dropping laptop HDMI video input.',
        createdAt: now,
      },
      [
        {
          issueId: 'ISS-1',
          collegeId: 'col-a',
          buildingId: 'bldg-1',
          buildingName: 'Science Hall',
          locationDetails: 'Floor 3, Room 302',
          category: 'IT_AV',
          title: 'Overhead projector HDMI flickering in Room 302',
          description: 'Signal drops when laptop connects to HDMI plate.',
          status: 'IN_PROGRESS',
          createdAt: now,
        },
        {
          issueId: 'ISS-OTHER-COLLEGE',
          collegeId: 'col-b',
          buildingId: 'bldg-1',
          buildingName: 'Science Hall',
          locationDetails: 'Floor 3, Room 302',
          category: 'IT_AV',
          title: 'Projector HDMI flickering in Room 302',
          description: 'Ceiling projector drops HDMI input.',
          status: 'REPORTED',
          createdAt: now,
        },
        {
          issueId: 'ISS-CLOSED',
          collegeId: 'col-a',
          buildingId: 'bldg-1',
          buildingName: 'Science Hall',
          locationDetails: 'Floor 3, Room 302',
          category: 'IT_AV',
          title: 'Projector HDMI flickering in Room 302',
          description: 'Fixed last week.',
          status: 'CONFIRMED_CLOSED',
          createdAt: now,
        },
      ]
    );

    expect(matches.length).toBe(1);
    expect(matches[0].issueId).toBe('ISS-1');
    expect(matches[0].similarityScore).toBeGreaterThanOrEqual(0.6);
  });
});

describe('Analytics Engine', () => {
  it('computes accurate overdue percentages, median resolution time, and recurring patterns', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const summary = calculateCollegeAnalytics({
      collegeId: 'col-a',
      now,
      buildings: [{ buildingId: 'b1', name: 'Science Hall', locationDetails: 'North Quad' }],
      departments: [{ departmentId: 'd1', name: 'Facilities' }],
      issues: [
        {
          issueId: '1',
          collegeId: 'col-a',
          category: 'HVAC',
          buildingId: 'b1',
          buildingName: 'Science Hall',
          buildingLocation: 'North Quad',
          priority: 'HIGH',
          status: 'ASSIGNED',
          assignedDepartmentId: 'd1',
          assignedDepartmentName: 'Facilities',
          slaDueAt: '2026-12-06T12:00:00.000Z', // overdue
          createdAt: '2026-12-05T12:00:00.000Z',
          resolvedAt: null,
          closedAt: null,
        },
        {
          issueId: '2',
          collegeId: 'col-a',
          category: 'HVAC',
          buildingId: 'b1',
          buildingName: 'Science Hall',
          buildingLocation: 'North Quad',
          priority: 'MEDIUM',
          status: 'CONFIRMED_CLOSED',
          assignedDepartmentId: 'd1',
          assignedDepartmentName: 'Facilities',
          slaDueAt: '2026-12-06T12:00:00.000Z',
          createdAt: '2026-12-01T00:00:00.000Z',
          resolvedAt: '2026-12-01T10:00:00.000Z', // 10h
          closedAt: '2026-12-01T12:00:00.000Z',
        },
        {
          issueId: '3',
          collegeId: 'col-a',
          category: 'PLUMBING',
          buildingId: 'b1',
          buildingName: 'Science Hall',
          buildingLocation: 'North Quad',
          priority: 'LOW',
          status: 'CONFIRMED_CLOSED',
          assignedDepartmentId: 'd1',
          assignedDepartmentName: 'Facilities',
          slaDueAt: '2026-12-09T12:00:00.000Z',
          createdAt: '2026-12-02T00:00:00.000Z',
          resolvedAt: '2026-12-02T20:00:00.000Z', // 20h
          closedAt: '2026-12-02T21:00:00.000Z',
        },
      ],
    });

    expect(summary.hasEnoughData).toBe(true);
    expect(summary.openIssues).toBe(1);
    expect(summary.overdueIssues).toBe(1);
    expect(summary.overduePercentage).toBe(100);
    expect(summary.avgResolutionHours).toBe(15);
    expect(summary.medianResolutionHours).toBe(15);
    expect(summary.recurringPatterns.length).toBe(1);
    expect(summary.recurringPatterns[0].category).toBe('HVAC');
    expect(summary.recurringPatterns[0].count).toBe(2);
  });
});

describe('Security Validation & Gemini Fallback', () => {
  it('validates image magic bytes and rejects forged content or path traversal', () => {
    const fakePng = Buffer.from('not-actually-a-png-file');
    expect(validateImageBuffer(fakePng, 'image/png').valid).toBe(false);

    const realPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    expect(validateImageBuffer(realPng, 'image/png').valid).toBe(true);

    expect(resolveSafeUploadPath('/tmp/uploads', '../etc/passwd')).toBeNull();
    expect(resolveSafeUploadPath('/tmp/uploads', 'valid-uuid_123.png')).toContain('valid-uuid_123.png');

    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
  });

  it('redacts PII before AI prompts and validates/handles malformed or failing Gemini outputs', async () => {
    const clean = sanitizeTextForAi('Contact jane.doe@college.edu or 555-123-4567 for key.');
    expect(clean).not.toContain('jane.doe@college.edu');
    expect(clean).not.toContain('555-123-4567');

    expect(parseAndValidateAiAnalysisJson('{ bad json')).toBeNull();
    expect(
      parseAndValidateAiAnalysisJson(
        JSON.stringify({
          suggestedCategory: 'IT_AV',
          suggestedDepartment: 'IT & Classroom AV',
          suggestedSeverity: 'HIGH',
          suggestedAction: 'Inspect ceiling projector power adapter and HDMI matrix.',
          explanation: 'Reported projector failure disrupts classroom instruction.',
          confidence: 0.91,
          safetyConcern: false,
        })
      )
    ).not.toBeNull();

    // Unavailable key fallback
    const unavailable = await analyzeIssueWithGemini({
      title: 'Broken projector',
      description: 'Projector will not power on in lecture room.',
      reportedCategory: 'IT_AV',
      buildingName: 'Science Hall',
      locationDetails: 'Room 101',
      availableDepartments: ['IT & Classroom AV'],
      apiKey: '',
    });
    expect(unavailable.status).toBe('UNAVAILABLE');
    expect(unavailable.imageAnalyzed).toBe(false);

    // Timeout / failure fallback
    const failed = await analyzeIssueWithGemini({
      title: 'Broken projector',
      description: 'Projector will not power on in lecture room.',
      reportedCategory: 'IT_AV',
      buildingName: 'Science Hall',
      locationDetails: 'Room 101',
      availableDepartments: ['IT & Classroom AV'],
      clientOverride: {
        async generateJson() {
          throw new Error('Gemini request timed out.');
        },
      },
    });
    expect(failed.status).toBe('FAILED');
    expect(failed.imageAnalyzed).toBe(false);
    expect(failed.suggestedCategory).toBeNull();
  });
});

describe('Shared Auth, Code & Config Validation Helpers', () => {
  it('validates email formats accurately', () => {
    expect(isValidEmail('student@college.edu')).toBe(true);
    expect(isValidEmail('  dean.ops+campus@north-tech.ac.uk  ')).toBe(true);
    expect(isValidEmail('')).toBe(false);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('missing@tld')).toBe(false);
  });

  it('enforces password strength rules requiring 8+ chars with letters and numbers', () => {
    expect(validatePasswordStrength('short1').valid).toBe(false);
    expect(validatePasswordStrength('onlyletters').valid).toBe(false);
    expect(validatePasswordStrength('123456789').valid).toBe(false);
    expect(validatePasswordStrength('campus2026').valid).toBe(true);
    expect(validatePasswordStrength('Campus2026!').strength).toBe('strong');
  });

  it('validates institution code formats and priority threshold ordering', () => {
    expect(validateInstitutionCodeFormat('NORTH-01')).toBe(true);
    expect(validateInstitutionCodeFormat('WVP_2026')).toBe(true);
    expect(validateInstitutionCodeFormat('A')).toBe(false);
    expect(validateInstitutionCodeFormat('BAD CODE!')).toBe(false);

    expect(validatePriorityThresholds(DEFAULT_PRIORITY_CONFIG)).toBeNull();
    expect(
      validatePriorityThresholds({
        ...DEFAULT_PRIORITY_CONFIG,
        criticalThreshold: 50,
        highThreshold: 60,
      })
    ).toContain('Critical threshold');
    expect(
      validatePriorityThresholds({
        ...DEFAULT_PRIORITY_CONFIG,
        highThreshold: 30,
        mediumThreshold: 35,
      })
    ).toContain('High threshold');
  });
});

describe('Advanced Analytics & Campus AI Assistant Units', () => {
  it('computes resolution feedback averages, star distribution, reopen rate, and overdue issue list', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const summary = calculateCollegeAnalytics({
      collegeId: 'col-a',
      now,
      buildings: [{ buildingId: 'b1', name: 'Engineering Wing', locationDetails: 'East Campus' }],
      departments: [{ departmentId: 'd1', name: 'Electrical' }],
      issues: [
        {
          issueId: 'ISS-OVR',
          title: 'Panel breaker tripping',
          collegeId: 'col-a',
          category: 'ELECTRICAL',
          buildingId: 'b1',
          buildingName: 'Engineering Wing',
          buildingLocation: 'East Campus',
          priority: 'CRITICAL',
          status: 'REOPENED',
          assignedDepartmentId: 'd1',
          assignedDepartmentName: 'Electrical',
          assignedToName: 'Tech One',
          slaDueAt: '2026-12-06T12:00:00.000Z',
          createdAt: '2026-12-05T12:00:00.000Z',
          updatedAt: '2026-12-07T10:00:00.000Z',
          resolvedAt: null,
          closedAt: null,
          reopenCount: 2,
        },
        {
          issueId: 'ISS-FB1',
          title: 'Hallway lights fixed',
          collegeId: 'col-a',
          category: 'ELECTRICAL',
          buildingId: 'b1',
          buildingName: 'Engineering Wing',
          buildingLocation: 'East Campus',
          priority: 'LOW',
          status: 'CONFIRMED_CLOSED',
          assignedDepartmentId: 'd1',
          assignedDepartmentName: 'Electrical',
          slaDueAt: '2026-12-09T12:00:00.000Z',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
          resolvedAt: '2026-12-01T08:00:00.000Z',
          closedAt: '2026-12-01T09:00:00.000Z',
          feedbackRating: 5,
          feedbackComment: 'Fast turnaround!',
          reopenCount: 0,
        },
        {
          issueId: 'ISS-FB2',
          title: 'Lab outlet replaced',
          collegeId: 'col-a',
          category: 'ELECTRICAL',
          buildingId: 'b1',
          buildingName: 'Engineering Wing',
          buildingLocation: 'East Campus',
          priority: 'MEDIUM',
          status: 'CONFIRMED_CLOSED',
          assignedDepartmentId: 'd1',
          assignedDepartmentName: 'Electrical',
          slaDueAt: '2026-12-09T12:00:00.000Z',
          createdAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-03T00:00:00.000Z',
          resolvedAt: '2026-12-02T04:00:00.000Z',
          closedAt: '2026-12-02T05:00:00.000Z',
          feedbackRating: 3,
          feedbackComment: 'Works now after second visit.',
          reopenCount: 1,
        },
      ],
    });

    expect(summary.overdueIssueList.length).toBe(1);
    expect(summary.overdueIssueList[0].issueId).toBe('ISS-OVR');
    expect(summary.overdueIssueList[0].hoursOverdue).toBe(24);
    expect(summary.buildingHotspots[0].healthStatus).toBe('CRITICAL');
    expect(summary.resolutionQuality.totalRated).toBe(2);
    expect(summary.resolutionQuality.averageRating).toBe(4);
    expect(summary.resolutionQuality.reopenedIssueCount).toBe(2);
    expect(summary.resolutionQuality.totalReopenEvents).toBe(3);
    expect(summary.resolutionQuality.recentFeedback.length).toBe(2);
  });

  it('returns truthful UNAVAILABLE and FAILED responses from Campus AI Assistant without fabricating answers', async () => {
    const unavailable = await chatWithCampusAssistant({
      userRole: 'STUDENT',
      userFirstName: 'Maya',
      collegeName: 'Demo College Alpha',
      authorizedContext: { role: 'STUDENT', ownSubmittedIssuesCount: 0 },
      history: [],
      userMessage: 'How do I report an issue?',
      apiKey: '',
    });
    expect(unavailable.status).toBe('UNAVAILABLE');
    expect(unavailable.errorMessage).toContain('not configured');

    const failed = await chatWithCampusAssistant({
      userRole: 'STUDENT',
      userFirstName: 'Maya',
      collegeName: 'Demo College Alpha',
      authorizedContext: { role: 'STUDENT', ownSubmittedIssuesCount: 0 },
      history: [],
      userMessage: 'How do I report an issue?',
      clientOverride: {
        async generateJson() {
          return '{}';
        },
        async generateText() {
          throw new Error('Upstream Gemini timeout');
        },
      },
    });
    expect(failed.status).toBe('FAILED');
    expect(failed.errorMessage).toContain('could not complete');
  });
});

describe('Nested Routing, Refresh Restoration & Role-Based Route Guards', () => {
  it('parses public routes and flags protected paths as requiring authentication when logged out', () => {
    expect(parsePublicRoute('/')).toEqual({ route: { view: 'landing' }, requiresAuth: false });
    expect(parsePublicRoute('/login')).toEqual({
      route: { view: 'auth', tab: 'login' },
      requiresAuth: false,
    });
    expect(parsePublicRoute('/register')).toEqual({
      route: { view: 'auth', tab: 'register' },
      requiresAuth: false,
    });
    expect(parsePublicRoute('/demo')).toEqual({
      route: { view: 'auth', tab: 'demo' },
      requiresAuth: false,
    });

    // Protected nested routes redirect unauthenticated users to login
    expect(parsePublicRoute('/analytics')).toEqual({
      route: { view: 'auth', tab: 'login' },
      requiresAuth: true,
    });
    expect(parsePublicRoute('/issues/ISS-ALPHA-101')).toEqual({
      route: { view: 'auth', tab: 'login' },
      requiresAuth: true,
    });
    expect(parsePublicRoute('/profile')).toEqual({
      route: { view: 'auth', tab: 'login' },
      requiresAuth: true,
    });
  });

  it('parses and builds canonical paths for every authenticated route including nested issue IDs', () => {
    expect(parseAuthRoute('/dashboard')).toEqual({ view: 'dashboard' });
    expect(parseAuthRoute('/report')).toEqual({ view: 'report' });
    expect(parseAuthRoute('/preventive')).toEqual({ view: 'preventive' });
    expect(parseAuthRoute('/analytics')).toEqual({ view: 'analytics' });
    expect(parseAuthRoute('/college-settings')).toEqual({ view: 'college_settings' });
    expect(parseAuthRoute('/super-admin')).toEqual({ view: 'super_admin' });
    expect(parseAuthRoute('/profile')).toEqual({ view: 'profile' });
    expect(parseAuthRoute('/issues/ISS-ALPHA-101')).toEqual({
      view: 'issue_detail',
      issueId: 'ISS-ALPHA-101',
    });

    expect(buildPathForAuthRoute({ view: 'issue_detail', issueId: 'ISS-ALPHA-101' })).toBe(
      '/issues/ISS-ALPHA-101'
    );
    expect(buildPathForAuthRoute({ view: 'profile' })).toBe('/profile');
  });

  it('enforces strict role-based route protection on refresh and browser Back/Forward navigation', () => {
    // Student: allowed on dashboard, report, profile, issue_detail; blocked on admin/maintenance routes
    expect(canAccessRoute('STUDENT', { view: 'dashboard' })).toBe(true);
    expect(canAccessRoute('STUDENT', { view: 'report' })).toBe(true);
    expect(canAccessRoute('STUDENT', { view: 'profile' })).toBe(true);
    expect(canAccessRoute('STUDENT', { view: 'analytics' })).toBe(false);
    expect(canAccessRoute('STUDENT', { view: 'college_settings' })).toBe(false);
    expect(canAccessRoute('STUDENT', { view: 'preventive' })).toBe(false);
    expect(canAccessRoute('STUDENT', { view: 'super_admin' })).toBe(false);

    const studentOnAnalytics = resolveAuthorizedRoute('/analytics', 'STUDENT');
    expect(studentOnAnalytics.route).toEqual({ view: 'dashboard' });
    expect(studentOnAnalytics.canonicalPath).toBe('/dashboard');
    expect(studentOnAnalytics.redirectedReason).toBe('unauthorized');

    // Maintenance: allowed on dashboard, preventive, profile, issue_detail; blocked on report/analytics/settings
    expect(canAccessRoute('MAINTENANCE', { view: 'preventive' })).toBe(true);
    expect(canAccessRoute('MAINTENANCE', { view: 'report' })).toBe(false);
    expect(canAccessRoute('MAINTENANCE', { view: 'analytics' })).toBe(false);

    // College Admin: allowed on all college views, blocked on super_admin
    expect(canAccessRoute('COLLEGE_ADMIN', { view: 'analytics' })).toBe(true);
    expect(canAccessRoute('COLLEGE_ADMIN', { view: 'college_settings' })).toBe(true);
    expect(canAccessRoute('COLLEGE_ADMIN', { view: 'preventive' })).toBe(true);
    expect(canAccessRoute('COLLEGE_ADMIN', { view: 'super_admin' })).toBe(false);

    // Super Admin: allowed on super_admin and profile; blocked on private college issue views
    expect(getDefaultRouteForRole('SUPER_ADMIN')).toEqual({ view: 'super_admin' });
    expect(canAccessRoute('SUPER_ADMIN', { view: 'super_admin' })).toBe(true);
    expect(canAccessRoute('SUPER_ADMIN', { view: 'profile' })).toBe(true);
    expect(canAccessRoute('SUPER_ADMIN', { view: 'issue_detail', issueId: 'ISS-ALPHA-101' })).toBe(
      false
    );

    const superOnIssue = resolveAuthorizedRoute('/issues/ISS-ALPHA-101', 'SUPER_ADMIN');
    expect(superOnIssue.route).toEqual({ view: 'super_admin' });
    expect(superOnIssue.redirectedReason).toBe('unauthorized');

    // Authorized nested route refresh preserves exact route
    const adminOnIssue = resolveAuthorizedRoute('/issues/ISS-ALPHA-101', 'COLLEGE_ADMIN');
    expect(adminOnIssue.route).toEqual({ view: 'issue_detail', issueId: 'ISS-ALPHA-101' });
    expect(adminOnIssue.redirectedReason).toBeNull();
  });
});

describe('Frontend Interactive Controls Static Audit', () => {
  function collectTsxFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...collectTsxFiles(full));
      } else if (entry.name.endsWith('.tsx')) {
        out.push(full);
      }
    }
    return out;
  }

  function extractOpeningTags(content: string, tagName: string): string[] {
    const tags: string[] = [];
    const matcher = new RegExp(`<${tagName}(?=[\\s/>])`, 'g');
    let match: RegExpExecArray | null;
    while ((match = matcher.exec(content)) !== null) {
      const start = match.index;
      let i = start + tagName.length + 1;
      let braceDepth = 0;
      let quote: '"' | "'" | '`' | null = null;
      while (i < content.length) {
        const ch = content[i];
        const prev = content[i - 1];
        if (quote) {
          if (ch === quote && prev !== '\\') quote = null;
        } else {
          if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
          } else if (ch === '{') {
            braceDepth += 1;
          } else if (ch === '}') {
            if (braceDepth > 0) braceDepth -= 1;
          } else if (ch === '>' && braceDepth === 0) {
            tags.push(content.slice(start, i + 1));
            break;
          }
        }
        i += 1;
      }
    }
    return tags;
  }

  it('verifies every button, form, select, and anchor across src/ has an active handler, submit binding, or real href', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files = collectTsxFiles(srcRoot);
    expect(files.length).toBeGreaterThan(10);

    const deadControls: string[] = [];
    let totalButtons = 0;
    let totalForms = 0;
    let totalSelects = 0;
    let totalLinks = 0;

    for (const file of files) {
      const rel = path.relative(srcRoot, file);
      const content = fs.readFileSync(file, 'utf8');

      for (const tag of extractOpeningTags(content, 'button')) {
        totalButtons += 1;
        const isSubmit = /type\s*=\s*["']submit["']/.test(tag);
        const hasClick = /\bonClick\s*=/.test(tag);
        if (!isSubmit && !hasClick) {
          deadControls.push(`${rel}: <button> missing onClick or type="submit" -> ${tag.slice(0, 120)}`);
        }
        if (/onClick=\{\s*\(\)\s*=>\s*\{\s*\}\s*\}/.test(tag)) {
          deadControls.push(`${rel}: <button> has no-op onClick -> ${tag.slice(0, 120)}`);
        }
      }

      for (const tag of extractOpeningTags(content, 'form')) {
        totalForms += 1;
        if (!/\bonSubmit\s*=/.test(tag)) {
          deadControls.push(`${rel}: <form> missing onSubmit -> ${tag.slice(0, 120)}`);
        }
      }

      for (const tag of extractOpeningTags(content, 'select')) {
        totalSelects += 1;
        if (!/\bonChange\s*=/.test(tag)) {
          deadControls.push(`${rel}: <select> missing onChange -> ${tag.slice(0, 120)}`);
        }
      }

      for (const tag of extractOpeningTags(content, 'a')) {
        totalLinks += 1;
        const hasHref = /\bhref\s*=\s*["'][^"']+["']/.test(tag) || /\bhref\s*=\s*\{/.test(tag);
        const isPlaceholderHref = /\bhref\s*=\s*["']#["']/.test(tag);
        if (!hasHref || isPlaceholderHref) {
          deadControls.push(`${rel}: <a> missing valid href -> ${tag.slice(0, 120)}`);
        }
      }
    }

    expect(totalButtons).toBeGreaterThan(50);
    expect(totalForms).toBeGreaterThan(10);
    expect(totalSelects).toBeGreaterThan(10);
    expect(deadControls).toEqual([]);
  });
});

describe('TenantCache Multi-College Isolation & Invalidation', () => {
  it('strictly isolates cached values by collegeId and invalidates only target tenant', () => {
    const cache = new TenantCache({ maxEntries: 10, defaultTtlMs: 30_000 });
    cache.set('col-alpha', 'metadata', { collegeName: 'Alpha' });
    cache.set('col-beta', 'metadata', { collegeName: 'Beta' });

    expect(cache.get<{ collegeName: string }>('col-alpha', 'metadata')?.collegeName).toBe('Alpha');
    expect(cache.get<{ collegeName: string }>('col-beta', 'metadata')?.collegeName).toBe('Beta');

    cache.invalidateCollege('col-alpha');
    expect(cache.get('col-alpha', 'metadata')).toBeUndefined();
    expect(cache.get<{ collegeName: string }>('col-beta', 'metadata')?.collegeName).toBe('Beta');
  });

  it('evicts oldest entry when bounded capacity is exceeded', () => {
    const cache = new TenantCache({ maxEntries: 2, defaultTtlMs: 30_000 });
    cache.set('c1', 'analytics', { v: 1 });
    cache.set('c2', 'analytics', { v: 2 });
    cache.set('c3', 'analytics', { v: 3 });

    expect(cache.size).toBe(2);
    expect(cache.get('c1', 'analytics')).toBeUndefined();
    expect(cache.get<{ v: number }>('c2', 'analytics')?.v).toBe(2);
    expect(cache.get<{ v: number }>('c3', 'analytics')?.v).toBe(3);
  });
});

describe('Type-Safe Error Extraction Helpers', () => {
  it('extracts messages cleanly from unknown errors without any casts', () => {
    expect(getErrorMessage(new Error('Database busy'), 'fallback')).toBe('Database busy');
    expect(getErrorMessage('Direct failure string', 'fallback')).toBe('Direct failure string');
    expect(getErrorMessage({ message: 'Structured API error' }, 'fallback')).toBe('Structured API error');
    expect(getErrorMessage(null, 'fallback')).toBe('fallback');
    expect(getErrorMessage(42, 'fallback')).toBe('fallback');
  });

  it('detects AbortError cleanly for request cancellation', () => {
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    expect(isAbortError(abortErr)).toBe(true);
    expect(isAbortError(new Error('Network down'))).toBe(false);
  });
});

describe('Gemini AI Caching & In-Flight Request Deduplication', () => {
  it('deduplicates concurrent and repeated identical text triage calls without caching image uploads', async () => {
    clearGeminiCaches();
    let callCount = 0;
    const mockClient = {
      async generateJson() {
        callCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return JSON.stringify({
          suggestedCategory: 'HVAC',
          suggestedDepartment: 'Mechanical Maintenance',
          suggestedSeverity: 'HIGH',
          suggestedAction: 'Inspect thermostat and chilled water valve.',
          explanation: 'Reported classroom overheating indicates HVAC valve issue.',
          confidence: 0.91,
          safetyConcern: false,
        });
      },
    };

    const payload = {
      title: 'Classroom 204 AC blowing warm air',
      description: 'Temperature reached 31C during morning lecture.',
      reportedCategory: 'HVAC' as const,
      buildingName: 'Science Hall',
      locationDetails: 'Floor 2 Room 204',
      availableDepartments: ['Mechanical Maintenance', 'Electrical Maintenance'],
      clientOverride: mockClient,
    };

    // Concurrent identical requests share a single in-flight upstream call
    const [first, second] = await Promise.all([
      analyzeIssueWithGemini(payload),
      analyzeIssueWithGemini(payload),
    ]);
    expect(first.status).toBe('COMPLETED');
    expect(second.status).toBe('COMPLETED');
    expect(callCount).toBe(1);

    // Subsequent identical text request hits bounded TTL cache
    const third = await analyzeIssueWithGemini(payload);
    expect(third.status).toBe('COMPLETED');
    expect(callCount).toBe(1);

    // Image-bearing analysis always bypasses text cache
    const withImage = await analyzeIssueWithGemini({
      ...payload,
      image: { buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]), mimeType: 'image/png' },
    });
    expect(withImage.status).toBe('COMPLETED');
    expect(withImage.imageAnalyzed).toBe(true);
    expect(callCount).toBe(2);
    clearGeminiCaches();
  });
});




