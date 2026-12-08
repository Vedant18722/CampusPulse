import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { createDatabase, type AppDatabase } from '../server/db.ts';
import { seedDemoEnvironment } from '../server/seed.ts';
import type { GeminiClientLike } from '../server/services/geminiService.ts';

// Valid minimal 1x1 PNG buffer
const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

const MOCK_GEMINI_SUCCESS: GeminiClientLike = {
  async generateJson() {
    return JSON.stringify({
      suggestedCategory: 'IT_AV',
      suggestedDepartment: 'IT & Classroom AV',
      suggestedSeverity: 'HIGH',
      suggestedAction: 'Test projector power rail and HDMI input board.',
      explanation: 'Lecture room projector outage impacts scheduled classes.',
      confidence: 0.92,
      safetyConcern: false,
    });
  },
};

const MOCK_GEMINI_TIMEOUT: GeminiClientLike = {
  async generateJson() {
    throw new Error('Gemini request timed out.');
  },
};

describe('CampusPulse AI — Integration & End-to-End Workflows', () => {
  let db: AppDatabase;
  let uploadsDir: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    seedDemoEnvironment(db);
    uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campuspulse-test-uploads-'));
  });

  afterEach(() => {
    db.close();
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  });

  async function loginDemo(app: ReturnType<typeof createApp>, userId: string): Promise<string> {
    const res = await request(app).post('/api/demo/switch').send({ userId });
    expect(res.status).toBe(200);
    return res.body.token;
  }

  it('executes the complete 10-step E2E broken projector workflow with image upload, notifications, and analytics update', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_SUCCESS,
      disableRateLimit: true,
    });

    // 1. Student logs in (Demo College Alpha)
    const studentToken = await loginDemo(app, 'usr-alpha-student');
    const adminToken = await loginDemo(app, 'usr-alpha-admin');
    const techToken = await loginDemo(app, 'usr-alpha-tech-it');

    // Baseline admin analytics
    const beforeAnalytics = await request(app)
      .get('/api/analytics/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(beforeAnalytics.status).toBe(200);
    const initialTotal = beforeAnalytics.body.analytics.totalIssues;
    const initialResolved = beforeAnalytics.body.analytics.resolvedOrClosedIssues;

    // 2. Student submits broken projector report with validated PNG attachment
    const createRes = await request(app)
      .post('/api/issues')
      .set('Authorization', `Bearer ${studentToken}`)
      .field('title', 'Broken ceiling projector in Science Hall 305')
      .field('description', 'Projector lamp flashes red and displays no signal during CS lecture.')
      .field('category', 'IT_AV')
      .field('buildingId', 'bldg-alpha-sci')
      .field('locationDetails', 'Floor 3, Room 305')
      .field('affectedPeople', '45')
      .field('affectsTeaching', 'true')
      .field('safetyFlag', 'false')
      .field('reportedSeverity', 'HIGH')
      .attach('image', VALID_PNG, { filename: 'projector.png', contentType: 'image/png' });

    expect(createRes.status).toBe(201);
    const issueId: string = createRes.body.issue.issueId;
    const imageFilename: string = createRes.body.issue.imageFilename;
    expect(issueId).toMatch(/^ISS-/);
    expect(imageFilename).toMatch(/\.png$/);

    // 3 & 4. Issue persists on fresh GET and includes AI multimodal analysis
    const persisted = await request(app)
      .get(`/api/issues/${issueId}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(persisted.status).toBe(200);
    expect(persisted.body.issue.aiAnalysis.status).toBe('COMPLETED');
    expect(persisted.body.issue.aiAnalysis.imageAnalyzed).toBe(true);
    expect(persisted.body.issue.aiAnalysis.suggestedCategory).toBe('IT_AV');

    // Authorized student can fetch their own uploaded image
    const imgOk = await request(app)
      .get(`/api/uploads/${imageFilename}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(imgOk.status).toBe(200);
    expect(imgOk.headers['content-type']).toBe('image/png');

    // 5. College Admin reviews and assigns IT maintenance technician
    const assignRes = await request(app)
      .post(`/api/issues/${issueId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        technicianId: 'usr-alpha-tech-it',
        departmentId: 'dept-alpha-it',
        reason: 'Assigning classroom AV technician',
        idempotencyKey: 'e2e-assign-1',
      });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.issue.status).toBe('ASSIGNED');
    expect(assignRes.body.issue.assignedTo).toBe('usr-alpha-tech-it');

    // 6. Maintenance staff opens the assigned task
    const techView = await request(app)
      .get(`/api/issues/${issueId}`)
      .set('Authorization', `Bearer ${techToken}`);
    expect(techView.status).toBe(200);

    // 7. Maintenance staff starts work (IN_PROGRESS) and posts work note
    const startRes = await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        targetStatus: 'IN_PROGRESS',
        reason: 'Inspecting projector lamp assembly and HDMI matrix',
        idempotencyKey: 'e2e-start-1',
      });
    expect(startRes.status).toBe(200);
    expect(startRes.body.issue.status).toBe('IN_PROGRESS');

    // Repeated request with same idempotencyKey must NOT create duplicate history entries
    const historyLenBeforeDup = startRes.body.issue.history.length;
    const dupStartRes = await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        targetStatus: 'IN_PROGRESS',
        reason: 'Inspecting projector lamp assembly and HDMI matrix',
        idempotencyKey: 'e2e-start-1',
      });
    expect(dupStartRes.status).toBe(200);
    expect(dupStartRes.body.deduplicated).toBe(true);
    expect(dupStartRes.body.issue.history.length).toBe(historyLenBeforeDup);

    // 8. Maintenance staff uploads resolution evidence and marks RESOLVED with notes
    const evidenceRes = await request(app)
      .post(`/api/issues/${issueId}/evidence`)
      .set('Authorization', `Bearer ${techToken}`)
      .attach('image', VALID_PNG, { filename: 'fixed.png', contentType: 'image/png' });
    expect(evidenceRes.status).toBe(200);
    expect(evidenceRes.body.issue.resolutionImageFilename).toMatch(/\.png$/);

    const resolveRes = await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        targetStatus: 'RESOLVED',
        resolutionNotes: 'Replaced lamp module and tested HDMI output on 2 laptops.',
        idempotencyKey: 'e2e-resolve-1',
      });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.issue.status).toBe('RESOLVED');

    // Student received resolution notification
    const studentNotifs = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(
      studentNotifs.body.notifications.some((n: any) => n.issueId === issueId && n.message.includes('RESOLVED'))
    ).toBe(true);

    // 9. Student confirms resolution and submits feedback
    const confirmRes = await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        targetStatus: 'CONFIRMED_CLOSED',
        reason: 'Verified projector displays clearly now.',
        idempotencyKey: 'e2e-confirm-1',
      });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.issue.status).toBe('CONFIRMED_CLOSED');

    const feedbackRes = await request(app)
      .post(`/api/issues/${issueId}/feedback`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ rating: 5, comment: 'Fast same-day turnaround.' });
    expect(feedbackRes.status).toBe(200);
    expect(feedbackRes.body.issue.feedbackRating).toBe(5);

    // 10. Admin dashboard analytics update accurately
    const afterAnalytics = await request(app)
      .get('/api/analytics/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterAnalytics.status).toBe(200);
    expect(afterAnalytics.body.analytics.totalIssues).toBe(initialTotal + 1);
    expect(afterAnalytics.body.analytics.resolvedOrClosedIssues).toBe(initialResolved + 1);
  });

  it('enforces multi-college tenant isolation, role authorization, and secure image access', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_SUCCESS,
      disableRateLimit: true,
    });

    const alphaAdminToken = await loginDemo(app, 'usr-alpha-admin');
    const alphaStudentToken = await loginDemo(app, 'usr-alpha-student');
    const alphaTechFacToken = await loginDemo(app, 'usr-alpha-tech-fac');
    const betaAdminToken = await loginDemo(app, 'usr-beta-admin');
    const betaStudentToken = await loginDemo(app, 'usr-beta-student');

    // Upload image to a Beta issue
    const betaCreate = await request(app)
      .post('/api/issues')
      .set('Authorization', `Bearer ${betaStudentToken}`)
      .field('title', 'Lab fume hood sensor warning in Innovation Center')
      .field('description', 'Airflow alarm sounding intermittently in Robotics Lab 201.')
      .field('category', 'LAB_EQUIPMENT')
      .field('buildingId', 'bldg-beta-tech')
      .field('locationDetails', 'Floor 2, Room 201')
      .field('affectedPeople', '18')
      .field('affectsTeaching', 'true')
      .field('safetyFlag', 'false')
      .field('reportedSeverity', 'HIGH')
      .attach('image', VALID_PNG, { filename: 'hood.png', contentType: 'image/png' });
    expect(betaCreate.status).toBe(201);
    const betaIssueId = betaCreate.body.issue.issueId;
    const betaImage = betaCreate.body.issue.imageFilename;

    // College Alpha admin denied reading College Beta issue
    const crossRead = await request(app)
      .get(`/api/issues/${betaIssueId}`)
      .set('Authorization', `Bearer ${alphaAdminToken}`);
    expect(crossRead.status).toBe(403);

    // College Alpha admin denied accessing College Beta uploaded image
    const crossImg = await request(app)
      .get(`/api/uploads/${betaImage}`)
      .set('Authorization', `Bearer ${alphaAdminToken}`);
    expect(crossImg.status).toBe(403);

    // College Alpha admin denied assigning a Beta technician to an Alpha issue
    const crossAssign = await request(app)
      .post('/api/issues/ISS-ALPHA-108/assign')
      .set('Authorization', `Bearer ${alphaAdminToken}`)
      .send({ technicianId: 'usr-beta-tech' });
    expect(crossAssign.status).toBe(403);

    // Student denied opening College Admin analytics & Super Admin routes
    const studentAdminRoute = await request(app)
      .get('/api/analytics/overview')
      .set('Authorization', `Bearer ${alphaStudentToken}`);
    expect(studentAdminRoute.status).toBe(403);

    const studentSuperRoute = await request(app)
      .get('/api/super-admin/overview')
      .set('Authorization', `Bearer ${alphaStudentToken}`);
    expect(studentSuperRoute.status).toBe(403);

    // Maintenance technician denied modifying an unassigned issue (ISS-ALPHA-103 is assigned to tech-it, not tech-fac)
    const unassignedTechEdit = await request(app)
      .post('/api/issues/ISS-ALPHA-103/status')
      .set('Authorization', `Bearer ${alphaTechFacToken}`)
      .send({ targetStatus: 'RESOLVED', resolutionNotes: 'Unauthorized update attempt' });
    expect(unassignedTechEdit.status).toBe(403);

    // Beta admin can access Beta's own image
    const betaImgOk = await request(app)
      .get(`/api/uploads/${betaImage}`)
      .set('Authorization', `Bearer ${betaAdminToken}`);
    expect(betaImgOk.status).toBe(200);
  });

  it('continues reporting seamlessly when Gemini times out, rejects invalid forms, and isolates real vs demo tenants', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_TIMEOUT,
      disableRateLimit: true,
    });

    const facultyToken = await loginDemo(app, 'usr-alpha-faculty');

    // Invalid form rejected
    const badForm = await request(app)
      .post('/api/issues')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        title: 'Hi',
        description: 'Short',
        category: 'HVAC',
        buildingId: 'bldg-alpha-sci',
        locationDetails: '',
      });
    expect(badForm.status).toBe(400);

    // Valid faculty submission continues when Gemini times out
    const okRes = await request(app)
      .post('/api/issues')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        title: 'Lab fume hood exhaust blower offline in Room 206',
        description: 'Chemical fume hood airflow indicator dropped to zero prior to organic chemistry lab.',
        category: 'LAB_EQUIPMENT',
        buildingId: 'bldg-alpha-sci',
        locationDetails: 'Floor 2, Room 206',
        affectedPeople: 32,
        affectsTeaching: true,
        safetyFlag: true,
        reportedSeverity: 'CRITICAL',
      });
    expect(okRes.status).toBe(201);
    expect(okRes.body.issue.priority).toBe('CRITICAL');
    expect(okRes.body.issue.safetyEscalationRequired).toBe(true);
    expect(okRes.body.issue.aiAnalysis.status).toBe('FAILED');
    expect(okRes.body.issue.aiAnalysis.imageAnalyzed).toBe(false);

    // Real Super Admin bootstrap + real college creation -> Demo Super Admin must NOT see real college
    const bootRes = await request(app).post('/api/auth/bootstrap-super-admin').send({
      name: 'Production Owner',
      email: 'owner@campuspulse.org',
      password: 'StrongPassword123!',
    });
    expect(bootRes.status).toBe(201);
    const realSuperToken = bootRes.body.token;

    const realColRes = await request(app)
      .post('/api/super-admin/colleges')
      .set('Authorization', `Bearer ${realSuperToken}`)
      .send({ name: 'Northbridge University', institutionCode: 'NBU-2026' });
    expect(realColRes.status).toBe(201);
    const realCollegeId = realColRes.body.college.collegeId;

    // Demo Super Admin cannot view or suspend Northbridge University
    const demoSuperToken = await loginDemo(app, 'usr-demo-super');
    const demoOverview = await request(app)
      .get('/api/super-admin/overview')
      .set('Authorization', `Bearer ${demoSuperToken}`);
    expect(demoOverview.status).toBe(200);
    expect(
      demoOverview.body.colleges.some((c: any) => c.collegeId === realCollegeId)
    ).toBe(false);

    const demoModifyReal = await request(app)
      .patch(`/api/super-admin/colleges/${realCollegeId}/status`)
      .set('Authorization', `Bearer ${demoSuperToken}`)
      .send({ status: 'SUSPENDED' });
    expect(demoModifyReal.status).toBe(403);
  });

  it('supports student issue reopening with mandatory reason, duplicate linking preservation, and real student registration/login', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_SUCCESS,
      disableRateLimit: true,
    });

    const studentToken = await loginDemo(app, 'usr-alpha-student');
    const techToken = await loginDemo(app, 'usr-alpha-tech-it');
    const adminToken = await loginDemo(app, 'usr-alpha-admin');

    // Reopening ISS-ALPHA-104 (currently RESOLVED) without a reason must be denied
    const badReopen = await request(app)
      .post('/api/issues/ISS-ALPHA-104/status')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ targetStatus: 'REOPENED', reason: '' });
    expect(badReopen.status).toBe(403);

    // Reopening with mandatory reason succeeds and notifies assigned technician
    const goodReopen = await request(app)
      .post('/api/issues/ISS-ALPHA-104/status')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        targetStatus: 'REOPENED',
        reason: 'Wi-Fi access point dropped offline again during evening study hours.',
        idempotencyKey: 'reopen-104-1',
      });
    expect(goodReopen.status).toBe(200);
    expect(goodReopen.body.issue.status).toBe('REOPENED');

    const techNotifs = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${techToken}`);
    expect(
      techNotifs.body.notifications.some((n: any) => n.issueId === 'ISS-ALPHA-104' && n.message.includes('REOPENED'))
    ).toBe(true);

    // Linking duplicates preserves both records and histories
    const linkRes = await request(app)
      .post('/api/issues/ISS-ALPHA-103/duplicates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ relatedIssueId: 'ISS-ALPHA-104' });
    expect(linkRes.status).toBe(201);
    expect(linkRes.body.issue.duplicateLinks.length).toBeGreaterThanOrEqual(1);

    const checkRelatedStillExists = await request(app)
      .get('/api/issues/ISS-ALPHA-104')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(checkRelatedStillExists.status).toBe(200);

    // Real institutional registration & login flow
    const bootRes = await request(app).post('/api/auth/bootstrap-super-admin').send({
      name: 'Platform Admin',
      email: 'root@campuspulse.edu',
      password: 'SecurePassword123!',
    });
    expect(bootRes.status).toBe(201);

    const colRes = await request(app)
      .post('/api/super-admin/colleges')
      .set('Authorization', `Bearer ${bootRes.body.token}`)
      .send({ name: 'Westview Polytechnic', institutionCode: 'WVP-01' });
    expect(colRes.status).toBe(201);

    const regRes = await request(app).post('/api/auth/register').send({
      name: 'Samira Rao',
      email: 'samira@wvp.edu',
      password: 'StudentPassword99!',
      institutionCode: 'WVP-01',
      role: 'STUDENT',
    });
    expect(regRes.status).toBe(201);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'samira@wvp.edu',
      password: 'StudentPassword99!',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.role).toBe('STUDENT');
    expect(loginRes.body.user.collegeId).toBe(colRes.body.college.collegeId);
  });

  it('persists sessions via HttpOnly cookie across requests, enforces CSRF on cookie mutations, and revokes on logout', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_SUCCESS,
      disableRateLimit: true,
    });

    // Switch demo persona and capture Set-Cookie header
    const switchRes = await request(app)
      .post('/api/demo/switch')
      .send({ userId: 'usr-alpha-student' });
    expect(switchRes.status).toBe(200);
    const setCookies = switchRes.headers['set-cookie'] as unknown as string[];
    expect(Array.isArray(setCookies)).toBe(true);
    const sessionCookieHeader = setCookies.find((c) => c.startsWith('campuspulse_sid='));
    expect(sessionCookieHeader).toBeTruthy();
    expect(sessionCookieHeader).toContain('HttpOnly');
    const cookiePair = sessionCookieHeader!.split(';')[0];

    // Simulated page refresh: call /api/auth/me using ONLY the HttpOnly cookie (no Bearer token)
    const meRes = await request(app).get('/api/auth/me').set('Cookie', cookiePair);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.userId).toBe('usr-alpha-student');

    // Cookie-authenticated mutation WITHOUT X-Requested-With / matching Origin must be blocked (CSRF defense)
    const csrfBlocked = await request(app)
      .post('/api/notifications/read-all')
      .set('Cookie', cookiePair);
    expect(csrfBlocked.status).toBe(403);

    // Cookie-authenticated mutation WITH X-Requested-With succeeds
    const csrfAllowed = await request(app)
      .post('/api/notifications/read-all')
      .set('Cookie', cookiePair)
      .set('X-Requested-With', 'CampusPulse');
    expect(csrfAllowed.status).toBe(200);

    // Logout revokes session server-side and clears cookie
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookiePair)
      .set('X-Requested-With', 'CampusPulse');
    expect(logoutRes.status).toBe(200);

    const afterLogoutMe = await request(app).get('/api/auth/me').set('Cookie', cookiePair);
    expect(afterLogoutMe.status).toBe(401);
  });

  it('supports college search, code validation, admin-approved join requests, and super-admin institution onboarding', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_SUCCESS,
      disableRateLimit: true,
    });

    // 1. Bootstrap production Super Admin
    const bootRes = await request(app).post('/api/auth/bootstrap-super-admin').send({
      name: 'Platform Owner',
      email: 'platform@campuspulse.org',
      password: 'PlatformPassword1!',
    });
    expect(bootRes.status).toBe(201);
    const superToken = bootRes.body.token;

    // 2. Submit New Institution Onboarding Request (must NOT auto-create college or admin)
    const onbRes = await request(app).post('/api/public/institution-requests').send({
      collegeName: 'Cascade State College',
      institutionCode: 'CASCADE-01',
      adminName: 'Dr. Nina Patel',
      adminEmail: 'nina@cascade.edu',
      adminPassword: 'CascadeAdmin2026!',
      notes: 'Main engineering and residential campus',
    });
    expect(onbRes.status).toBe(201);
    const onboardingId = onbRes.body.request.onboardingId;

    // Before approval, Cascade admin cannot log in and code is not yet registered
    const earlyLogin = await request(app).post('/api/auth/login').send({
      email: 'nina@cascade.edu',
      password: 'CascadeAdmin2026!',
    });
    expect(earlyLogin.status).toBe(401);

    const earlyValidate = await request(app)
      .post('/api/public/colleges/validate-code')
      .send({ institutionCode: 'CASCADE-01' });
    expect(earlyValidate.status).toBe(404);

    // 3. Super Admin approves onboarding -> atomically creates active college + verified College Admin
    const approveOnb = await request(app)
      .post(`/api/super-admin/onboarding-requests/${onboardingId}/review`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ decision: 'APPROVED', reviewNote: 'Verified domain and institutional charter.' });
    expect(approveOnb.status).toBe(200);
    const cascadeCollegeId = approveOnb.body.college.collegeId;
    expect(approveOnb.body.admin.role).toBe('COLLEGE_ADMIN');

    // Now Cascade College Admin logs in cleanly
    const cascadeAdminLogin = await request(app).post('/api/auth/login').send({
      email: 'nina@cascade.edu',
      password: 'CascadeAdmin2026!',
    });
    expect(cascadeAdminLogin.status).toBe(200);
    const cascadeAdminToken = cascadeAdminLogin.body.token;

    // 4. Public directory search & institution code validation
    const searchRes = await request(app).get('/api/public/colleges?q=Cascade');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.colleges.some((c: any) => c.institutionCode === 'CASCADE-01')).toBe(true);

    const validCode = await request(app)
      .post('/api/public/colleges/validate-code')
      .send({ institutionCode: 'cascade-01' });
    expect(validCode.status).toBe(200);
    expect(validCode.body.valid).toBe(true);
    expect(validCode.body.college.collegeId).toBe(cascadeCollegeId);

    const demoCode = await request(app)
      .post('/api/public/colleges/validate-code')
      .send({ institutionCode: 'DEMO-ALPHA' });
    expect(demoCode.status).toBe(400);

    // Self-registration cannot grant COLLEGE_ADMIN or SUPER_ADMIN
    const privEsc = await request(app).post('/api/auth/register').send({
      name: 'Rogue User',
      email: 'rogue@cascade.edu',
      password: 'Password123!',
      institutionCode: 'CASCADE-01',
      role: 'COLLEGE_ADMIN',
    });
    expect(privEsc.status).toBe(403);

    // 5. Maintenance applicant submits a College Join Request (requires admin approval)
    const joinRes = await request(app).post('/api/auth/join-requests').send({
      collegeId: cascadeCollegeId,
      name: 'Owen Brooks',
      email: 'owen.tech@cascade.edu',
      password: 'TechPassword2026!',
      requestedRole: 'MAINTENANCE',
      notes: 'Facilities electrician badge #88',
    });
    expect(joinRes.status).toBe(201);
    const requestId = joinRes.body.request.requestId;

    // Status check shows PENDING
    const statusBefore = await request(app).get('/api/auth/join-requests/status?email=owen.tech@cascade.edu');
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body.requests[0].status).toBe('PENDING');

    // Cross-college admin (Demo Alpha Admin) cannot approve Cascade's join request
    const alphaAdminToken = await loginDemo(app, 'usr-alpha-admin');
    const crossReview = await request(app)
      .post(`/api/college/join-requests/${requestId}/review`)
      .set('Authorization', `Bearer ${alphaAdminToken}`)
      .send({ decision: 'APPROVED' });
    expect(crossReview.status).toBe(404);

    // Cascade College Admin approves join request
    const approveJoin = await request(app)
      .post(`/api/college/join-requests/${requestId}/review`)
      .set('Authorization', `Bearer ${cascadeAdminToken}`)
      .send({ decision: 'APPROVED', reviewNote: 'Badge verified.' });
    expect(approveJoin.status).toBe(200);
    expect(approveJoin.body.user.role).toBe('MAINTENANCE');

    // Newly approved Maintenance user logs in cleanly
    const techLogin = await request(app).post('/api/auth/login').send({
      email: 'owen.tech@cascade.edu',
      password: 'TechPassword2026!',
    });
    expect(techLogin.status).toBe(200);
    expect(techLogin.body.user.collegeId).toBe(cascadeCollegeId);

    // 6. Contact inquiry persists to SQLite
    const contactRes = await request(app).post('/api/public/contact').send({
      name: 'Jordan Dean',
      email: 'dean@riverview.edu',
      institution: 'Riverview College',
      message: 'We want to onboard 14 campus buildings onto CampusPulse this semester.',
    });
    expect(contactRes.status).toBe(201);
    expect(contactRes.body.inquiryId).toMatch(/^INQ-/);
  });

  it('enforces Campus AI Assistant role/college privacy isolation and persists conversation history', async () => {
    let capturedPrompt = '';
    const app = createApp({
      db,
      uploadsDir,
      disableRateLimit: true,
      geminiClientOverride: {
        async generateJson() {
          return JSON.stringify({
            suggestedCategory: 'ELECTRICAL',
            suggestedDepartment: 'Facilities',
            suggestedSeverity: 'MEDIUM',
            suggestedAction: 'Inspect circuit.',
            explanation: 'Advisory.',
            confidence: 0.8,
            safetyConcern: false,
          });
        },
        async generateText(params) {
          capturedPrompt = `${params.systemInstruction}\n${params.contents.map((c) => c.text).join('\n')}`;
          return 'You can submit a complaint from the Report Issue menu and track every status change in My Issues.';
        },
      },
    });

    const studentToken = await loginDemo(app, 'usr-alpha-student');
    const facultyToken = await loginDemo(app, 'usr-alpha-faculty');

    // Faculty creates a private complaint that Student must NEVER see in assistant context
    const facultyIssue = await request(app)
      .post('/api/issues')
      .set('Authorization', `Bearer ${facultyToken}`)
      .field('title', 'CONFIDENTIAL-FACULTY-SECRET-LAB-FAULT')
      .field('description', 'Private faculty equipment issue only visible to faculty and admin.')
      .field('category', 'LAB_EQUIPMENT')
      .field('buildingId', 'bldg-alpha-sci')
      .field('locationDetails', 'Lab 404')
      .field('reportedSeverity', 'HIGH')
      .field('affectedPeople', '10')
      .field('affectsTeaching', 'true')
      .field('safetyFlag', 'false');
    expect(facultyIssue.status).toBe(201);

    // Student asks Campus AI Assistant
    const chatRes = await request(app)
      .post('/api/assistant/chat')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ message: 'What is the status of my issues and any other lab complaints?' });
    expect(chatRes.status).toBe(200);
    expect(chatRes.body.assistantMessage.content).toContain('Report Issue');
    // Crucial privacy check: Faculty's issue MUST NOT appear in Student's authorizedContext prompt!
    expect(capturedPrompt).not.toContain('CONFIDENTIAL-FACULTY-SECRET-LAB-FAULT');
    expect(capturedPrompt).toContain('Demo College Alpha');

    // History persists and can be cleared
    const historyRes = await request(app)
      .get('/api/assistant/messages')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.messages.length).toBe(2);

    const clearRes = await request(app)
      .delete('/api/assistant/messages')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(clearRes.status).toBe(200);

    const afterClear = await request(app)
      .get('/api/assistant/messages')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(afterClear.body.messages.length).toBe(0);
  });

  it('enforces Smart Notification preferences, category filtering, and unread counts', async () => {
    const app = createApp({ db, uploadsDir, disableRateLimit: true, geminiClientOverride: MOCK_GEMINI_SUCCESS });
    const adminToken = await loginDemo(app, 'usr-alpha-admin');
    const techToken = await loginDemo(app, 'usr-alpha-tech-it');

    // Disable maintenance reminders for tech
    const prefRes = await request(app)
      .patch('/api/notifications/preferences')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        statusUpdates: true,
        assignments: true,
        escalations: true,
        maintenanceReminders: false,
        feedbackUpdates: true,
      });
    expect(prefRes.status).toBe(200);
    expect(prefRes.body.preferences.maintenanceReminders).toBe(false);

    // Count tech's current MAINTENANCE notifications
    const beforeNotifs = await request(app)
      .get('/api/notifications?category=MAINTENANCE')
      .set('Authorization', `Bearer ${techToken}`);
    const beforeMaintCount = beforeNotifs.body.notifications.length;

    // Admin creates a preventive schedule assigned to tech -> MAINTENANCE notification suppressed by pref
    const createPm = await request(app)
      .post('/api/maintenance/schedules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Weekly AV Switch Verification',
        description: 'Inspect AV rack switches.',
        buildingId: 'bldg-alpha-sci',
        category: 'IT_AV',
        assignedTo: 'usr-alpha-tech-it',
        frequency: 'WEEKLY',
        dueDate: '2026-12-20',
      });
    expect(createPm.status).toBe(201);

    const afterNotifs = await request(app)
      .get('/api/notifications?category=MAINTENANCE')
      .set('Authorization', `Bearer ${techToken}`);
    expect(afterNotifs.body.notifications.length).toBe(beforeMaintCount);
  });

  it('generates filtered CSV and binary PDF reports for college admins only and blocks non-admins', async () => {
    const app = createApp({ db, uploadsDir, disableRateLimit: true, geminiClientOverride: MOCK_GEMINI_SUCCESS });
    const adminToken = await loginDemo(app, 'usr-alpha-admin');
    const studentToken = await loginDemo(app, 'usr-alpha-student');

    // Student blocked from CSV, PDF, and report preview
    const forbiddenPdf = await request(app)
      .get('/api/analytics/export.pdf')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(forbiddenPdf.status).toBe(403);

    const forbiddenPreview = await request(app)
      .get('/api/analytics/report-preview')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(forbiddenPreview.status).toBe(403);

    // Admin previews filtered report
    const previewRes = await request(app)
      .get('/api/analytics/report-preview?buildingId=bldg-alpha-sci')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(previewRes.status).toBe(200);
    expect(typeof previewRes.body.totalMatches).toBe('number');

    // Admin downloads filtered CSV
    const csvRes = await request(app)
      .get('/api/analytics/export.csv?buildingId=bldg-alpha-sci')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('Issue ID');

    // Admin downloads real binary PDF report
    const pdfRes = await request(app)
      .get('/api/analytics/export.pdf?buildingId=bldg-alpha-sci')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('runs full Preventive Maintenance lifecycle: recurring completion advances due date, reminders deduplicate, and cross-college access is blocked', async () => {
    const app = createApp({ db, uploadsDir, disableRateLimit: true, geminiClientOverride: MOCK_GEMINI_SUCCESS });
    const alphaAdmin = await loginDemo(app, 'usr-alpha-admin');
    const alphaTech = await loginDemo(app, 'usr-alpha-tech-fac');
    const betaAdmin = await loginDemo(app, 'usr-beta-admin');

    // List seeded schedules & recommendations
    const listRes = await request(app)
      .get('/api/maintenance/schedules')
      .set('Authorization', `Bearer ${alphaAdmin}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.schedules.length).toBeGreaterThanOrEqual(2);

    // Create a monthly recurring inspection due tomorrow
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
    const created = await request(app)
      .post('/api/maintenance/schedules')
      .set('Authorization', `Bearer ${alphaAdmin}`)
      .send({
        title: 'Monthly Chiller Pressure Inspection',
        description: 'Check condenser lines and refrigerant levels.',
        buildingId: 'bldg-alpha-sci',
        category: 'HVAC',
        assignedTo: 'usr-alpha-tech-fac',
        frequency: 'MONTHLY',
        dueDate: tomorrow,
      });
    expect(created.status).toBe(201);
    const scheduleId = created.body.schedule.scheduleId;

    // Send reminders once -> sends reminders; second immediate run -> deduplicated (0)
    const rem1 = await request(app)
      .post('/api/maintenance/schedules/send-reminders')
      .set('Authorization', `Bearer ${alphaAdmin}`);
    expect(rem1.status).toBe(200);
    expect(rem1.body.remindersSent).toBeGreaterThanOrEqual(1);

    const rem2 = await request(app)
      .post('/api/maintenance/schedules/send-reminders')
      .set('Authorization', `Bearer ${alphaAdmin}`);
    expect(rem2.status).toBe(200);
    expect(rem2.body.remindersSent).toBe(0);

    // Cross-college Beta Admin cannot modify or delete Alpha's schedule
    const crossDelete = await request(app)
      .delete(`/api/maintenance/schedules/${scheduleId}`)
      .set('Authorization', `Bearer ${betaAdmin}`);
    expect(crossDelete.status).toBe(404);

    // Assigned tech logs completion -> recurring schedule auto-advances due date and stays SCHEDULED
    const completeRes = await request(app)
      .post(`/api/maintenance/schedules/${scheduleId}/complete`)
      .set('Authorization', `Bearer ${alphaTech}`)
      .send({ notes: 'Filters replaced and pressure readings within nominal spec.' });
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.nextCycleScheduled).toBe(true);
    expect(completeRes.body.schedule.completionCount).toBe(1);
    expect(completeRes.body.schedule.dueDate).not.toBe(tomorrow);
  });

  it('supports College Customization (profile, logo isolation, categories, building edit/delete) and enforces requirePhotoForResolution policy + inline resolution feedback', async () => {
    const app = createApp({ db, uploadsDir, disableRateLimit: true, geminiClientOverride: MOCK_GEMINI_SUCCESS });
    const alphaAdmin = await loginDemo(app, 'usr-alpha-admin');
    const alphaTech = await loginDemo(app, 'usr-alpha-tech-it');
    const alphaStudent = await loginDemo(app, 'usr-alpha-student');
    const betaAdmin = await loginDemo(app, 'usr-beta-admin');

    // 1. Update college profile
    const profRes = await request(app)
      .patch('/api/college/profile')
      .set('Authorization', `Bearer ${alphaAdmin}`)
      .send({
        name: 'Demo College Alpha Institute',
        tagline: 'Smart Campus Facilities Hub',
        website: 'https://alpha.demo.edu',
        supportEmail: 'helpdesk@alpha.demo.edu',
        campusAddress: '101 Innovation Way',
      });
    expect(profRes.status).toBe(200);
    expect(profRes.body.college.name).toBe('Demo College Alpha Institute');
    expect(profRes.body.college.details.tagline).toBe('Smart Campus Facilities Hub');

    // 2. Upload college logo -> Alpha can fetch it, Beta is blocked (403)
    const logoUp = await request(app)
      .post('/api/college/logo')
      .set('Authorization', `Bearer ${alphaAdmin}`)
      .attach('logo', VALID_PNG, { filename: 'crest.png', contentType: 'image/png' });
    expect(logoUp.status).toBe(200);
    const logoFile = logoUp.body.college.logoFilename;
    expect(logoFile).toBeTruthy();

    const alphaLogoGet = await request(app)
      .get(`/api/uploads/${logoFile}`)
      .set('Authorization', `Bearer ${alphaStudent}`);
    expect(alphaLogoGet.status).toBe(200);

    const betaLogoGet = await request(app)
      .get(`/api/uploads/${logoFile}`)
      .set('Authorization', `Bearer ${betaAdmin}`);
    expect(betaLogoGet.status).toBe(403);

    // 3. Add, edit, and delete a standalone building
    const bldgAdd = await request(app)
      .post('/api/college/buildings')
      .set('Authorization', `Bearer ${alphaAdmin}`)
      .send({ name: 'Temporary Annex', locationDetails: 'West Lawn' });
    expect(bldgAdd.status).toBe(201);
    const bldgId = bldgAdd.body.building.buildingId;

    const bldgEdit = await request(app)
      .patch(`/api/college/buildings/${bldgId}`)
      .set('Authorization', `Bearer ${alphaAdmin}`)
      .send({ name: 'West Annex Pavilion', locationDetails: 'West Lawn Zone 2' });
    expect(bldgEdit.status).toBe(200);
    expect(bldgEdit.body.building.name).toBe('West Annex Pavilion');

    const bldgDel = await request(app)
      .delete(`/api/college/buildings/${bldgId}`)
      .set('Authorization', `Bearer ${alphaAdmin}`);
    expect(bldgDel.status).toBe(200);

    // 4. Enable requirePhotoForResolution policy & verify server enforcement
    const policyRes = await request(app)
      .patch('/api/college/escalation-settings')
      .set('Authorization', `Bearer ${alphaAdmin}`)
      .send({
        autoEscalateHoursOverdue: 12,
        notifyAdminOnCritical: true,
        requirePhotoForResolution: true,
        allowStudentSelfRegister: true,
      });
    expect(policyRes.status).toBe(200);

    // Create, assign, start an issue
    const createdIssue = await request(app)
      .post('/api/issues')
      .set('Authorization', `Bearer ${alphaStudent}`)
      .field('title', 'Lab Monitor HDMI Port Loose')
      .field('description', 'Monitor port disconnects whenever touched during lab.')
      .field('category', 'IT_AV')
      .field('buildingId', 'bldg-alpha-sci')
      .field('locationDetails', 'Room 201')
      .field('reportedSeverity', 'MEDIUM')
      .field('affectedPeople', '5')
      .field('affectsTeaching', 'false')
      .field('safetyFlag', 'false');
    const issueId = createdIssue.body.issue.issueId;

    await request(app)
      .post(`/api/issues/${issueId}/assign`)
      .set('Authorization', `Bearer ${alphaAdmin}`)
      .send({ technicianId: 'usr-alpha-tech-it' });
    await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${alphaTech}`)
      .send({ targetStatus: 'IN_PROGRESS', reason: 'On site' });

    // Attempting to mark RESOLVED without resolution photo must be blocked (400)
    const blockedResolve = await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${alphaTech}`)
      .send({ targetStatus: 'RESOLVED', resolutionNotes: 'Replaced HDMI cable.' });
    expect(blockedResolve.status).toBe(400);
    expect(blockedResolve.body.error).toContain('resolution photo');

    // Upload resolution photo -> now RESOLVED succeeds
    const evUp = await request(app)
      .post(`/api/issues/${issueId}/evidence`)
      .set('Authorization', `Bearer ${alphaTech}`)
      .attach('image', VALID_PNG, { filename: 'fixed.png', contentType: 'image/png' });
    expect(evUp.status).toBe(200);

    const resolvedOk = await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${alphaTech}`)
      .send({ targetStatus: 'RESOLVED', resolutionNotes: 'Replaced HDMI port and verified video.' });
    expect(resolvedOk.status).toBe(200);

    // 5. Reporter confirms closure with inline satisfaction feedback -> reflects in Analytics
    const confirmWithFb = await request(app)
      .post(`/api/issues/${issueId}/status`)
      .set('Authorization', `Bearer ${alphaStudent}`)
      .send({
        targetStatus: 'CONFIRMED_CLOSED',
        reason: 'Verified working cleanly.',
        feedbackRating: 5,
        feedbackComment: 'Prompt and courteous IT technician!',
      });
    expect(confirmWithFb.status).toBe(200);
    expect(confirmWithFb.body.issue.feedbackRating).toBe(5);
    expect(confirmWithFb.body.issue.feedbackComment).toBe('Prompt and courteous IT technician!');

    const analyticsAfter = await request(app)
      .get('/api/analytics/overview')
      .set('Authorization', `Bearer ${alphaAdmin}`);
    expect(analyticsAfter.status).toBe(200);
    expect(analyticsAfter.body.analytics.resolutionQuality.totalRated).toBeGreaterThanOrEqual(1);
    expect(
      analyticsAfter.body.analytics.resolutionQuality.recentFeedback.some(
        (f: any) => f.issueId === issueId && f.rating === 5
      )
    ).toBe(true);
  });

  it('passes complete Authentication Verification Suite (TEST 1 through TEST 11): out-of-box registration, DB persistence, login, refresh cookie persistence, logout block, invalid/duplicate/admin-escalation denials, and network error handling', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_SUCCESS,
      disableRateLimit: true,
    });

    // Verify default active non-demo starter institution is available out of the box
    const dirRes = await request(app).get('/api/public/colleges');
    expect(dirRes.status).toBe(200);
    const starterCollege = dirRes.body.colleges.find((c: any) => c.institutionCode === 'CPU-2026');
    expect(starterCollege).toBeTruthy();
    expect(starterCollege.status).toBe('ACTIVE');
    expect(starterCollege.departments.length).toBeGreaterThanOrEqual(1);

    // TEST 1: Register a new valid student account out of the box
    const regEmail = 'alex.rivera@cpu.edu';
    const regPassword = 'CampusUser2026!';
    const chosenDeptId = starterCollege.departments[0].departmentId;

    const regRes = await request(app).post('/api/auth/register').send({
      name: 'Alex Rivera',
      email: regEmail,
      password: regPassword,
      institutionCode: 'CPU-2026',
      role: 'STUDENT',
      departmentId: chosenDeptId,
    });
    expect(regRes.status).toBe(201);
    expect(regRes.headers['cache-control']).toBe('no-store');
    expect(regRes.body.token).toBeTruthy();
    expect(regRes.body.user.role).toBe('STUDENT');
    expect(regRes.body.user.collegeId).toBe(starterCollege.collegeId);
    expect(regRes.body.user.departmentId).toBe(chosenDeptId);
    const createdUserId = regRes.body.user.userId;

    // TEST 2 & TEST 3: Verify account in auth provider (SQLite users + sessions) and complete user profile
    const dbUser = db
      .prepare('SELECT user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account FROM users WHERE user_id = ?')
      .get(createdUserId) as any;
    expect(dbUser).toBeTruthy();
    expect(dbUser.email).toBe(regEmail);
    expect(dbUser.name).toBe('Alex Rivera');
    expect(dbUser.college_id).toBe(starterCollege.collegeId);
    expect(dbUser.department_id).toBe(chosenDeptId);
    expect(dbUser.role).toBe('STUDENT');
    expect(dbUser.status).toBe('ACTIVE');
    expect(dbUser.is_demo_account).toBe(0);
    expect(dbUser.password_hash).toContain(':'); // salted scrypt hash
    expect(dbUser.password_hash).not.toContain(regPassword);

    const regSessionCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = ?').get(createdUserId) as any
    ).cnt;
    expect(regSessionCount).toBeGreaterThanOrEqual(1);

    // TEST 4: Log in using newly registered credentials (also simulate HTTPS reverse proxy header)
    const loginRes = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({ email: '  ALEX.RIVERA@CPU.EDU  ', password: regPassword });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers['cache-control']).toBe('no-store');
    expect(loginRes.body.user.userId).toBe(createdUserId);
    expect(loginRes.body.user.role).toBe('STUDENT');
    const loginToken = loginRes.body.token as string;
    const setCookies = loginRes.headers['set-cookie'] as unknown as string[];
    const sidCookie = setCookies.find((c) => c.startsWith('campuspulse_sid='));
    expect(sidCookie).toBeTruthy();
    expect(sidCookie).toContain('HttpOnly');
    expect(sidCookie).toContain('SameSite=None');
    expect(sidCookie).toContain('Secure');
    expect(sidCookie).toContain('Partitioned');
    const cookiePair = sidCookie!.split(';')[0];

    // TEST 5: Verify student dashboard endpoints succeed while admin endpoints are strictly blocked
    const metaRes = await request(app)
      .get('/api/college/metadata')
      .set('Authorization', `Bearer ${loginToken}`);
    expect(metaRes.status).toBe(200);
    expect(metaRes.body.college.institutionCode).toBe('CPU-2026');
    expect(metaRes.body.buildings.length).toBeGreaterThanOrEqual(1);

    const issuesRes = await request(app)
      .get('/api/issues')
      .set('Authorization', `Bearer ${loginToken}`);
    expect(issuesRes.status).toBe(200);
    expect(Array.isArray(issuesRes.body.issues)).toBe(true);

    const adminBlocked = await request(app)
      .get('/api/analytics/overview')
      .set('Authorization', `Bearer ${loginToken}`);
    expect(adminBlocked.status).toBe(403);

    const superBlocked = await request(app)
      .get('/api/super-admin/overview')
      .set('Authorization', `Bearer ${loginToken}`);
    expect(superBlocked.status).toBe(403);

    // TEST 6: Page refresh persistence — GET /api/auth/me using ONLY the HttpOnly cookie (no Bearer header)
    const refreshMe = await request(app).get('/api/auth/me').set('Cookie', cookiePair);
    expect(refreshMe.status).toBe(200);
    expect(refreshMe.headers['cache-control']).toBe('no-store');
    expect(refreshMe.body.user.userId).toBe(createdUserId);
    expect(refreshMe.body.user.role).toBe('STUDENT');

    // TEST 7: Logout revokes session and blocks protected routes for both Bearer token and cookie
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${loginToken}`)
      .set('Cookie', cookiePair)
      .set('X-Requested-With', 'CampusPulse');
    expect(logoutRes.status).toBe(200);

    const postLogoutCookieMe = await request(app).get('/api/auth/me').set('Cookie', cookiePair);
    expect(postLogoutCookieMe.status).toBe(401);

    const postLogoutBearerIssues = await request(app)
      .get('/api/issues')
      .set('Authorization', `Bearer ${loginToken}`);
    expect(postLogoutBearerIssues.status).toBe(401);

    // TEST 8: Invalid credentials & demo email rejection produce clear 401 errors
    const wrongPwd = await request(app).post('/api/auth/login').send({
      email: regEmail,
      password: 'WrongPassword999!',
    });
    expect(wrongPwd.status).toBe(401);
    expect(wrongPwd.body.error).toContain('Invalid email or password');

    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: 'nobody@cpu.edu',
      password: regPassword,
    });
    expect(unknownEmail.status).toBe(401);

    const demoLoginAttempt = await request(app).post('/api/auth/login').send({
      email: 'student@alpha.demo.local',
      password: 'anypassword123',
    });
    expect(demoLoginAttempt.status).toBe(401);
    expect(demoLoginAttempt.body.error).toContain('Demo Sandbox');

    // TEST 9: Duplicate email registration rejected with 409
    const dupReg = await request(app).post('/api/auth/register').send({
      name: 'Duplicate User',
      email: regEmail,
      password: 'AnotherPassword2026!',
      institutionCode: 'CPU-2026',
      role: 'STUDENT',
    });
    expect(dupReg.status).toBe(409);
    expect(dupReg.body.error).toContain('already registered');

    // TEST 10: Unauthorized administrator & maintenance self-registration denied
    const superAdminEsc = await request(app).post('/api/auth/register').send({
      name: 'Rogue Super',
      email: 'rogue.super@cpu.edu',
      password: 'Password2026!',
      institutionCode: 'CPU-2026',
      role: 'SUPER_ADMIN',
    });
    expect(superAdminEsc.status).toBe(403);

    const collegeAdminEsc = await request(app).post('/api/auth/register').send({
      name: 'Rogue Admin',
      email: 'rogue.admin@cpu.edu',
      password: 'Password2026!',
      institutionCode: 'CPU-2026',
      role: 'COLLEGE_ADMIN',
    });
    expect(collegeAdminEsc.status).toBe(403);

    const maintSelfReg = await request(app).post('/api/auth/register').send({
      name: 'Unapproved Tech',
      email: 'tech.unapproved@cpu.edu',
      password: 'Password2026!',
      institutionCode: 'CPU-2026',
      role: 'MAINTENANCE',
    });
    expect(maintSelfReg.status).toBe(400);

    // TEST 11: Client network / auth service failure handling
    const { api: clientApi, ApiError } = await import('../src/lib/api.ts');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    try {
      let caughtError: unknown = null;
      try {
        await clientApi.login({ email: regEmail, password: regPassword });
      } catch (err) {
        caughtError = err;
      }
      expect(caughtError).toBeInstanceOf(ApiError);
      expect((caughtError as InstanceType<typeof ApiError>).status).toBe(0);
      expect((caughtError as InstanceType<typeof ApiError>).message).toContain(
        'Unable to connect to the server'
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('supports real Profile Settings persistence (PATCH /api/auth/profile) and secure Password Change (POST /api/auth/change-password) with cross-college isolation & session revocation', async () => {
    const app = createApp({
      db,
      uploadsDir,
      geminiClientOverride: MOCK_GEMINI_SUCCESS,
      disableRateLimit: true,
    });

    const dirRes = await request(app).get('/api/public/colleges');
    const starterCollege = dirRes.body.colleges.find((c: any) => c.institutionCode === 'CPU-2026');
    expect(starterCollege).toBeTruthy();

    // Register a real student account
    const email = 'profile.tester@cpu.edu';
    const initialPassword = 'ProfilePass2026!';
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Taylor Brooks',
      email,
      password: initialPassword,
      institutionCode: 'CPU-2026',
      role: 'STUDENT',
    });
    expect(reg.status).toBe(201);
    const session1Token = reg.body.token;

    // Create a second session for the same user to verify password change revokes other sessions
    const secondLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: initialPassword });
    expect(secondLogin.status).toBe(200);
    const session2Token = secondLogin.body.token;

    // 1. Update display name and department within same college
    const deptId = starterCollege.departments[0].departmentId;
    const profRes = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${session1Token}`)
      .send({ name: 'Taylor M. Brooks', departmentId: deptId });
    expect(profRes.status).toBe(200);
    expect(profRes.body.user.name).toBe('Taylor M. Brooks');
    expect(profRes.body.user.departmentId).toBe(deptId);

    // Verify persistence via /api/auth/me
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${session1Token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.name).toBe('Taylor M. Brooks');
    expect(meRes.body.user.departmentId).toBe(deptId);

    // 2. Reject cross-college department assignment
    const crossDept = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${session1Token}`)
      .send({ name: 'Taylor M. Brooks', departmentId: 'dept-alpha-fac' });
    expect(crossDept.status).toBe(400);

    // 3. Change password rejects wrong current password, weak password, and unchanged password
    const wrongCurrent = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${session1Token}`)
      .send({ currentPassword: 'WrongPassword99!', newPassword: 'NewStrongPass2026!' });
    expect(wrongCurrent.status).toBe(401);

    const weakNew = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${session1Token}`)
      .send({ currentPassword: initialPassword, newPassword: 'weak' });
    expect(weakNew.status).toBe(400);

    const samePass = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${session1Token}`)
      .send({ currentPassword: initialPassword, newPassword: initialPassword });
    expect(samePass.status).toBe(400);

    // 4. Valid password change succeeds, keeps current session valid, and revokes other sessions
    const newPassword = 'UpdatedCampus2027!';
    const changeOk = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${session1Token}`)
      .send({ currentPassword: initialPassword, newPassword });
    expect(changeOk.status).toBe(200);
    expect(changeOk.body.ok).toBe(true);

    const session1StillValid = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${session1Token}`);
    expect(session1StillValid.status).toBe(200);

    const session2Revoked = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${session2Token}`);
    expect(session2Revoked.status).toBe(401);

    // Old password rejected, new password accepted
    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: initialPassword });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: newPassword });
    expect(newLogin.status).toBe(200);

    // 5. Demo sandbox account password change is blocked (403)
    const demoToken = await loginDemo(app, 'usr-alpha-student');
    const demoPassChange = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${demoToken}`)
      .send({ currentPassword: 'anything', newPassword: 'NewStrongPass2026!' });
    expect(demoPassChange.status).toBe(403);
  });
});




