import crypto from 'node:crypto';
import type { AppDatabase } from './db.ts';
import {
  DEFAULT_PRIORITY_CONFIG,
  type IssueCategory,
  type IssuePriority,
  type IssueStatus,
} from '../src/shared/types.ts';
import { calculateSlaDueIso, evaluateDeterministicPriority } from './rules/priorityEngine.ts';
import { hashPassword } from './services/security.ts';

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

export function seedDemoPreventiveSchedules(db: AppDatabase): void {
  const existingAlpha = db
    .prepare('SELECT college_id FROM colleges WHERE college_id = ?')
    .get('col-demo-alpha');
  if (!existingAlpha) return;

  const existingSched = db
    .prepare('SELECT schedule_id FROM preventive_schedules WHERE schedule_id = ?')
    .get('pm-alpha-01');
  if (existingSched) return;

  const now = new Date();
  const inThreeDays = new Date(now.getTime() + 3 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const inTwelveDays = new Date(now.getTime() + 12 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const insertSched = db.prepare(`
    INSERT INTO preventive_schedules (
      schedule_id, college_id, title, description, building_id, department_id, category,
      assigned_to, frequency, due_date, status, last_completed_at, completion_notes,
      reminder_sent_at, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    insertSched.run(
      'pm-alpha-01',
      'col-demo-alpha',
      'Monthly HVAC Filter & Chiller Inspection — Science Hall',
      'Inspect fan coil dampers, flush condensate lines, and verify lecture hall supply air temperature across Floors 1-4.',
      'bldg-alpha-sci',
      'dept-alpha-fac',
      'HVAC',
      'usr-alpha-tech-fac',
      'MONTHLY',
      inThreeDays,
      'SCHEDULED',
      isoHoursAgo(650),
      'Previous monthly filter swap completed cleanly.',
      null,
      'usr-alpha-admin',
      isoHoursAgo(700),
      isoHoursAgo(120)
    );
    insertSched.run(
      'pm-alpha-02',
      'col-demo-alpha',
      'Quarterly Lecture Room HDMI & Projector Lamp Audit',
      'Verify wall-plate HDMI couplers, lamp hours, and wireless microphone battery bays across Science Hall and Central Library.',
      'bldg-alpha-sci',
      'dept-alpha-it',
      'IT_AV',
      'usr-alpha-tech-it',
      'QUARTERLY',
      twoDaysAgo,
      'SCHEDULED',
      null,
      null,
      null,
      'usr-alpha-admin',
      isoHoursAgo(480),
      isoHoursAgo(480)
    );
    insertSched.run(
      'pm-beta-01',
      'col-demo-beta',
      'Monthly Robotics Lab Exhaust Ventilation Check',
      'Inspect fume extraction ducts, seals, and airflow pressure sensors behind 3D printer benches.',
      'bldg-beta-tech',
      'dept-beta-fac',
      'LAB_EQUIPMENT',
      'usr-beta-tech',
      'MONTHLY',
      inTwelveDays,
      'SCHEDULED',
      null,
      null,
      null,
      'usr-beta-admin',
      isoHoursAgo(240),
      isoHoursAgo(240)
    );
  });
  tx();
}

export function seedStarterInstitution(db: AppDatabase): void {
  const existingRealCollege = db
    .prepare('SELECT college_id FROM colleges WHERE is_demo = 0 LIMIT 1')
    .get();
  if (existingRealCollege) return;

  const cfgJson = JSON.stringify(DEFAULT_PRIORITY_CONFIG);
  const createdAt = isoHoursAgo(24);

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO colleges (college_id, name, institution_code, status, is_demo, priority_config_json, created_at)
      VALUES (?, ?, ?, 'ACTIVE', 0, ?, ?)
    `).run(
      'col-campuspulse-main',
      'CampusPulse Open University',
      'CPU-2026',
      cfgJson,
      createdAt
    );

    const insertDept = db.prepare(`
      INSERT INTO departments (department_id, college_id, name, description)
      VALUES (?, ?, ?, ?)
    `);
    insertDept.run(
      'dept-cpu-fac',
      'col-campuspulse-main',
      'General Facilities',
      'Campus maintenance, HVAC, plumbing, electrical, and building operations'
    );
    insertDept.run(
      'dept-cpu-it',
      'col-campuspulse-main',
      'IT & Campus Network',
      'Wi-Fi, classroom AV projectors, labs, and network infrastructure'
    );
    insertDept.run(
      'dept-cpu-acad',
      'col-campuspulse-main',
      'Academic Operations',
      'Lecture halls, laboratories, and academic space support'
    );

    const insertBuilding = db.prepare(`
      INSERT INTO buildings (building_id, college_id, name, location_details)
      VALUES (?, ?, ?, ?)
    `);
    insertBuilding.run(
      'bldg-cpu-main',
      'col-campuspulse-main',
      'Main Academic Hall',
      'Central Quad · Floors 1–3 · Lecture Halls & Labs'
    );
    insertBuilding.run(
      'bldg-cpu-lib',
      'col-campuspulse-main',
      'University Library',
      'North Plaza · Floors 1–3 · Study Commons & Media Center'
    );
    insertBuilding.run(
      'bldg-cpu-union',
      'col-campuspulse-main',
      'Student Union',
      'South Lawn · Dining, Student Services & Meeting Rooms'
    );
  });

  tx();
}

export function seedDemoEnvironment(db: AppDatabase): void {
  seedStarterInstitution(db);

  const existingAlpha = db
    .prepare('SELECT college_id FROM colleges WHERE college_id = ?')
    .get('col-demo-alpha');

  if (existingAlpha) {
    seedDemoPreventiveSchedules(db);
    return;
  }

  // Random unguessable password hash for demo personas — demo accounts are entered only
  // through the isolated /api/demo/switch sandbox endpoint, never via static production secrets.
  const lockedDemoHash = hashPassword(crypto.randomBytes(24).toString('hex'));
  const cfgJson = JSON.stringify(DEFAULT_PRIORITY_CONFIG);

  const tx = db.transaction(() => {
    // 1. Demo Colleges (strictly flagged is_demo = 1)
    const insertCollege = db.prepare(`
      INSERT INTO colleges (college_id, name, institution_code, status, is_demo, priority_config_json, created_at)
      VALUES (?, ?, ?, 'ACTIVE', 1, ?, ?)
    `);
    insertCollege.run('col-demo-alpha', 'Demo College Alpha', 'DEMO-ALPHA', cfgJson, isoHoursAgo(720));
    insertCollege.run('col-demo-beta', 'Demo College Beta', 'DEMO-BETA', cfgJson, isoHoursAgo(680));

    // 2. Departments per college
    const insertDept = db.prepare(`
      INSERT INTO departments (department_id, college_id, name, description)
      VALUES (?, ?, ?, ?)
    `);
    insertDept.run('dept-alpha-it', 'col-demo-alpha', 'IT & Classroom AV', 'Projectors, campus Wi-Fi, lecture capture, and computer labs');
    insertDept.run('dept-alpha-elec', 'col-demo-alpha', 'Electrical & Safety', 'Power circuits, lighting, generators, and fire safety systems');
    insertDept.run('dept-alpha-fac', 'col-demo-alpha', 'Facilities & Plumbing', 'HVAC, plumbing, structural repairs, and custodial maintenance');

    insertDept.run('dept-beta-it', 'col-demo-beta', 'Academic Technology', 'Smart boards, networking, and media systems');
    insertDept.run('dept-beta-fac', 'col-demo-beta', 'Campus Engineering', 'Electrical, water, HVAC, and civil maintenance');

    // 3. Buildings per college
    const insertBuilding = db.prepare(`
      INSERT INTO buildings (building_id, college_id, name, location_details)
      VALUES (?, ?, ?, ?)
    `);
    insertBuilding.run('bldg-alpha-sci', 'col-demo-alpha', 'Science & Engineering Hall', 'North Quad · 4 Floors · Labs & Lecture Theatres');
    insertBuilding.run('bldg-alpha-lib', 'col-demo-alpha', 'Central Library', 'Main Plaza · 3 Floors · Study Commons & Archives');
    insertBuilding.run('bldg-alpha-res', 'col-demo-alpha', 'Maple Residence Hall', 'West Campus · 5 Floors · Student Housing');
    insertBuilding.run('bldg-alpha-aud', 'col-demo-alpha', 'Founders Auditorium', 'South Gate · Main Hall & Seminar Rooms');

    insertBuilding.run('bldg-beta-tech', 'col-demo-beta', 'Innovation Center', 'East Courtyard · 3 Floors · Robotics & AI Labs');
    insertBuilding.run('bldg-beta-hum', 'col-demo-beta', 'Humanities Wing', 'Central Lawn · 2 Floors · Lecture Classrooms');

    // 4. Demo Personas across all 5 roles (isolated is_demo_account = 1)
    const insertUser = db.prepare(`
      INSERT INTO users (user_id, college_id, name, email, password_hash, role, department_id, status, is_demo_account, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, ?)
    `);

    // Demo Super Admin (scoped strictly to demo colleges by backend authorization!)
    insertUser.run('usr-demo-super', null, 'Maya Lin (Demo Super Admin)', 'superadmin@demo.campuspulse.local', lockedDemoHash, 'SUPER_ADMIN', null, isoHoursAgo(720));

    // Demo College Alpha personas
    insertUser.run('usr-alpha-admin', 'col-demo-alpha', 'Dr. Rajesh Nair (Demo Admin)', 'admin@alpha.demo.local', lockedDemoHash, 'COLLEGE_ADMIN', null, isoHoursAgo(700));
    insertUser.run('usr-alpha-student', 'col-demo-alpha', 'Aisha Patel (Demo Student)', 'student@alpha.demo.local', lockedDemoHash, 'STUDENT', null, isoHoursAgo(500));
    insertUser.run('usr-alpha-student2', 'col-demo-alpha', 'Daniel Kim (Demo Student)', 'student2@alpha.demo.local', lockedDemoHash, 'STUDENT', null, isoHoursAgo(480));
    insertUser.run('usr-alpha-faculty', 'col-demo-alpha', 'Prof. Elena Vance (Demo Faculty)', 'faculty@alpha.demo.local', lockedDemoHash, 'FACULTY', null, isoHoursAgo(600));
    insertUser.run('usr-alpha-tech-it', 'col-demo-alpha', 'Marcus Reed (Demo IT Tech)', 'tech.it@alpha.demo.local', lockedDemoHash, 'MAINTENANCE', 'dept-alpha-it', isoHoursAgo(600));
    insertUser.run('usr-alpha-tech-fac', 'col-demo-alpha', 'Priya Sharma (Demo Facilities Tech)', 'tech.fac@alpha.demo.local', lockedDemoHash, 'MAINTENANCE', 'dept-alpha-fac', isoHoursAgo(600));

    // Demo College Beta personas
    insertUser.run('usr-beta-admin', 'col-demo-beta', 'Hannah Brooks (Demo Beta Admin)', 'admin@beta.demo.local', lockedDemoHash, 'COLLEGE_ADMIN', null, isoHoursAgo(650));
    insertUser.run('usr-beta-student', 'col-demo-beta', 'Omar Hassan (Demo Beta Student)', 'student@beta.demo.local', lockedDemoHash, 'STUDENT', null, isoHoursAgo(400));
    insertUser.run('usr-beta-faculty', 'col-demo-beta', 'Prof. Samuel Ortiz (Demo Beta Faculty)', 'faculty@beta.demo.local', lockedDemoHash, 'FACULTY', null, isoHoursAgo(420));
    insertUser.run('usr-beta-tech', 'col-demo-beta', 'Chloe Park (Demo Beta Tech)', 'tech@beta.demo.local', lockedDemoHash, 'MAINTENANCE', 'dept-beta-fac', isoHoursAgo(450));

    // 5. Helper to insert realistic demo issues
    const insertIssue = db.prepare(`
      INSERT INTO issues (
        issue_id, college_id, reporter_id, title, description, category, building_id,
        location_details, affected_people, affects_teaching, safety_flag, reported_severity,
        priority, priority_score, priority_explanation, safety_escalation_required, status,
        assigned_department_id, assigned_to, resolution_notes, feedback_rating, feedback_comment,
        sla_due_at, created_at, updated_at, resolved_at, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertHistory = db.prepare(`
      INSERT INTO issue_history (history_id, college_id, issue_id, actor_id, action, old_value, new_value, reason, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertAssignment = db.prepare(`
      INSERT INTO assignments (assignment_id, college_id, issue_id, technician_id, assigned_by, assigned_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const insertNotification = db.prepare(`
      INSERT INTO notifications (notification_id, college_id, user_id, issue_id, message, read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const createSampleIssue = (opts: {
      issueId: string;
      collegeId: string;
      reporterId: string;
      title: string;
      description: string;
      category: IssueCategory;
      buildingId: string;
      locationDetails: string;
      affectedPeople: number;
      affectsTeaching: boolean;
      safetyFlag: boolean;
      reportedSeverity: IssuePriority;
      status: IssueStatus;
      assignedDepartmentId?: string | null;
      assignedTo?: string | null;
      resolutionNotes?: string | null;
      feedbackRating?: number | null;
      feedbackComment?: string | null;
      createdHoursAgo: number;
      resolvedHoursAgo?: number | null;
      closedHoursAgo?: number | null;
      recurringCount?: number;
      forceOverdue?: boolean;
    }) => {
      const createdAt = isoHoursAgo(opts.createdHoursAgo);
      const evalRes = evaluateDeterministicPriority({
        title: opts.title,
        description: opts.description,
        category: opts.category,
        reportedSeverity: opts.reportedSeverity,
        safetyFlag: opts.safetyFlag,
        affectedPeople: opts.affectedPeople,
        affectsTeaching: opts.affectsTeaching,
        hoursSinceReported: opts.createdHoursAgo,
        recentRecurringCount: opts.recurringCount ?? 0,
        isOverdue: Boolean(opts.forceOverdue),
      });
      const slaDueAt = opts.forceOverdue
        ? isoHoursAgo(12)
        : calculateSlaDueIso(createdAt, evalRes.priority, DEFAULT_PRIORITY_CONFIG);
      const resolvedAt = opts.resolvedHoursAgo != null ? isoHoursAgo(opts.resolvedHoursAgo) : null;
      const closedAt = opts.closedHoursAgo != null ? isoHoursAgo(opts.closedHoursAgo) : null;
      const updatedAt = closedAt || resolvedAt || isoHoursAgo(Math.max(1, opts.createdHoursAgo - 2));

      insertIssue.run(
        opts.issueId,
        opts.collegeId,
        opts.reporterId,
        opts.title,
        opts.description,
        opts.category,
        opts.buildingId,
        opts.locationDetails,
        opts.affectedPeople,
        opts.affectsTeaching ? 1 : 0,
        opts.safetyFlag ? 1 : 0,
        opts.reportedSeverity,
        evalRes.priority,
        evalRes.score,
        evalRes.explanation,
        evalRes.safetyEscalationRequired ? 1 : 0,
        opts.status,
        opts.assignedDepartmentId ?? null,
        opts.assignedTo ?? null,
        opts.resolutionNotes ?? null,
        opts.feedbackRating ?? null,
        opts.feedbackComment ?? null,
        slaDueAt,
        createdAt,
        updatedAt,
        resolvedAt,
        closedAt
      );

      insertHistory.run(
        `hist-${opts.issueId}-1`,
        opts.collegeId,
        opts.issueId,
        opts.reporterId,
        'ISSUE_REPORTED',
        null,
        'REPORTED',
        'Demo sample issue submitted',
        createdAt
      );
    };

    // === DEMO COLLEGE ALPHA ISSUES ===

    // 1. Critical safety hazard (needs immediate review)
    createSampleIssue({
      issueId: 'ISS-ALPHA-101',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-faculty',
      title: 'Sparking wall outlet with burning smell in Chemistry Lab 204',
      description: 'DEMO DATA: During morning lab setup, the bench-side 20A outlet emitted sparks and a noticeable electrical burning smell. Breaker panel needs immediate isolation before afternoon lab sessions.',
      category: 'SAFETY_HAZARD',
      buildingId: 'bldg-alpha-sci',
      locationDetails: 'Floor 2, Room 204 (Chemistry Lab)',
      affectedPeople: 42,
      affectsTeaching: true,
      safetyFlag: true,
      reportedSeverity: 'CRITICAL',
      status: 'UNDER_REVIEW',
      assignedDepartmentId: 'dept-alpha-elec',
      createdHoursAgo: 2,
    });
    insertHistory.run('hist-ISS-ALPHA-101-2', 'col-demo-alpha', 'ISS-ALPHA-101', 'usr-alpha-admin', 'STATUS_CHANGED', 'REPORTED', 'UNDER_REVIEW', 'Escalated for urgent electrical inspection', isoHoursAgo(1.5));
    insertNotification.run('notif-alpha-1', 'col-demo-alpha', 'usr-alpha-admin', 'ISS-ALPHA-101', 'CRITICAL safety hazard flagged in Science & Engineering Hall (ISS-ALPHA-101). Immediate human review required.', 0, isoHoursAgo(2));

    // 2. Overdue recurring HVAC issue in Science & Engineering Hall
    createSampleIssue({
      issueId: 'ISS-ALPHA-102',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-faculty',
      title: 'Lecture Theatre 101 HVAC blowing warm air during afternoon classes',
      description: 'DEMO DATA: Room temperature climbs above 29C during back-to-back lectures. Third HVAC complaint in Science & Engineering Hall this month.',
      category: 'HVAC',
      buildingId: 'bldg-alpha-sci',
      locationDetails: 'Floor 1, Lecture Theatre 101',
      affectedPeople: 120,
      affectsTeaching: true,
      safetyFlag: false,
      reportedSeverity: 'HIGH',
      status: 'ASSIGNED',
      assignedDepartmentId: 'dept-alpha-fac',
      assignedTo: 'usr-alpha-tech-fac',
      createdHoursAgo: 96,
      recurringCount: 2,
      forceOverdue: true,
    });
    insertAssignment.run('asgn-alpha-102', 'col-demo-alpha', 'ISS-ALPHA-102', 'usr-alpha-tech-fac', 'usr-alpha-admin', isoHoursAgo(72));
    insertHistory.run('hist-ISS-ALPHA-102-2', 'col-demo-alpha', 'ISS-ALPHA-102', 'usr-alpha-admin', 'ASSIGNED_TECHNICIAN', 'REPORTED', 'ASSIGNED', 'Assigned to Facilities & Plumbing team', isoHoursAgo(72));

    // 3. Assigned maintenance task currently IN_PROGRESS (IT/AV recurring)
    createSampleIssue({
      issueId: 'ISS-ALPHA-103',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-student',
      title: 'Overhead projector HDMI input flickering in Seminar Room 302',
      description: 'DEMO DATA: Projector drops signal every 3 minutes when connected to faculty laptops via HDMI wall plate.',
      category: 'IT_AV',
      buildingId: 'bldg-alpha-sci',
      locationDetails: 'Floor 3, Room 302',
      affectedPeople: 35,
      affectsTeaching: true,
      safetyFlag: false,
      reportedSeverity: 'MEDIUM',
      status: 'IN_PROGRESS',
      assignedDepartmentId: 'dept-alpha-it',
      assignedTo: 'usr-alpha-tech-it',
      createdHoursAgo: 18,
      recurringCount: 1,
    });
    insertAssignment.run('asgn-alpha-103', 'col-demo-alpha', 'ISS-ALPHA-103', 'usr-alpha-tech-it', 'usr-alpha-admin', isoHoursAgo(14));
    insertHistory.run('hist-ISS-ALPHA-103-2', 'col-demo-alpha', 'ISS-ALPHA-103', 'usr-alpha-admin', 'ASSIGNED_TECHNICIAN', 'REPORTED', 'ASSIGNED', 'Routed to IT & Classroom AV', isoHoursAgo(14));
    insertHistory.run('hist-ISS-ALPHA-103-3', 'col-demo-alpha', 'ISS-ALPHA-103', 'usr-alpha-tech-it', 'STATUS_CHANGED', 'ASSIGNED', 'IN_PROGRESS', 'Replacing HDMI wall-plate coupler and testing signal stability', isoHoursAgo(6));

    // 4. Resolved issue awaiting Student confirmation
    createSampleIssue({
      issueId: 'ISS-ALPHA-104',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-student',
      title: 'Study commons Wi-Fi access point offline on 2nd floor east wing',
      description: 'DEMO DATA: Students cannot connect to campus Wi-Fi across the east study tables; access point status LED is off.',
      category: 'IT_AV',
      buildingId: 'bldg-alpha-lib',
      locationDetails: 'Floor 2, East Reading Wing',
      affectedPeople: 60,
      affectsTeaching: false,
      safetyFlag: false,
      reportedSeverity: 'HIGH',
      status: 'RESOLVED',
      assignedDepartmentId: 'dept-alpha-it',
      assignedTo: 'usr-alpha-tech-it',
      resolutionNotes: 'Replaced failed PoE injector on switch port 14 and verified 5 GHz coverage across east study wing.',
      createdHoursAgo: 32,
      resolvedHoursAgo: 4,
    });
    insertAssignment.run('asgn-alpha-104', 'col-demo-alpha', 'ISS-ALPHA-104', 'usr-alpha-tech-it', 'usr-alpha-admin', isoHoursAgo(26));
    insertHistory.run('hist-ISS-ALPHA-104-2', 'col-demo-alpha', 'ISS-ALPHA-104', 'usr-alpha-tech-it', 'STATUS_CHANGED', 'IN_PROGRESS', 'RESOLVED', 'Replaced PoE injector and verified signal', isoHoursAgo(4));
    insertNotification.run('notif-alpha-2', 'col-demo-alpha', 'usr-alpha-student', 'ISS-ALPHA-104', 'Issue ISS-ALPHA-104 was marked Resolved by Marcus Reed. Please confirm resolution or reopen if the problem persists.', 0, isoHoursAgo(4));

    // 5. Reopened plumbing issue
    createSampleIssue({
      issueId: 'ISS-ALPHA-105',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-student',
      title: 'Persistent sink pipe leak in Maple Residence Hall 3rd floor washroom',
      description: 'DEMO DATA: Water pooling under the second washbasin trap causing slippery floor near doorway.',
      category: 'PLUMBING',
      buildingId: 'bldg-alpha-res',
      locationDetails: 'Floor 3, Common Washroom B',
      affectedPeople: 28,
      affectsTeaching: false,
      safetyFlag: false,
      reportedSeverity: 'MEDIUM',
      status: 'REOPENED',
      assignedDepartmentId: 'dept-alpha-fac',
      assignedTo: 'usr-alpha-tech-fac',
      resolutionNotes: 'Initial gasket tightened; awaiting full P-trap replacement.',
      createdHoursAgo: 120,
    });
    insertAssignment.run('asgn-alpha-105', 'col-demo-alpha', 'ISS-ALPHA-105', 'usr-alpha-tech-fac', 'usr-alpha-admin', isoHoursAgo(110));
    insertHistory.run('hist-ISS-ALPHA-105-2', 'col-demo-alpha', 'ISS-ALPHA-105', 'usr-alpha-tech-fac', 'STATUS_CHANGED', 'IN_PROGRESS', 'RESOLVED', 'Tightened slip-joint nut and dried floor', isoHoursAgo(48));
    insertHistory.run('hist-ISS-ALPHA-105-3', 'col-demo-alpha', 'ISS-ALPHA-105', 'usr-alpha-student', 'STATUS_CHANGED', 'RESOLVED', 'REOPENED', 'Pipe started dripping again this morning when tap runs at full flow.', isoHoursAgo(20));

    // 6. Confirmed Closed historical HVAC issue in Science & Engineering Hall (builds recurring pattern & resolution metrics)
    createSampleIssue({
      issueId: 'ISS-ALPHA-106',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-faculty',
      title: 'HVAC damper stuck closed in Physics Lab 210',
      description: 'DEMO DATA: No airflow from supply vents in Physics Lab 210.',
      category: 'HVAC',
      buildingId: 'bldg-alpha-sci',
      locationDetails: 'Floor 2, Room 210',
      affectedPeople: 30,
      affectsTeaching: true,
      safetyFlag: false,
      reportedSeverity: 'MEDIUM',
      status: 'CONFIRMED_CLOSED',
      assignedDepartmentId: 'dept-alpha-fac',
      assignedTo: 'usr-alpha-tech-fac',
      resolutionNotes: 'Actuator motor replaced and airflow balanced.',
      feedbackRating: 5,
      feedbackComment: 'Prompt repair before lab practicals.',
      createdHoursAgo: 310,
      resolvedHoursAgo: 292,
      closedHoursAgo: 288,
    });

    // 7. Confirmed Closed HVAC issue #2 in Science & Engineering Hall
    createSampleIssue({
      issueId: 'ISS-ALPHA-107',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-student2',
      title: 'Air conditioning unit rattling loudly in Science Hall Room 105',
      description: 'DEMO DATA: Ceiling fan coil rattling loudly during seminars.',
      category: 'HVAC',
      buildingId: 'bldg-alpha-sci',
      locationDetails: 'Floor 1, Room 105',
      affectedPeople: 45,
      affectsTeaching: true,
      safetyFlag: false,
      reportedSeverity: 'LOW',
      status: 'CONFIRMED_CLOSED',
      assignedDepartmentId: 'dept-alpha-fac',
      assignedTo: 'usr-alpha-tech-fac',
      resolutionNotes: 'Secured loose fan shroud mounting bolt and cleaned intake filter.',
      feedbackRating: 4,
      feedbackComment: 'Much quieter now.',
      createdHoursAgo: 520,
      resolvedHoursAgo: 496,
      closedHoursAgo: 490,
    });

    // 8. Normal newly reported issue
    createSampleIssue({
      issueId: 'ISS-ALPHA-108',
      collegeId: 'col-demo-alpha',
      reporterId: 'usr-alpha-student2',
      title: 'Broken desk hinge in Founders Auditorium Row C',
      description: 'DEMO DATA: Folding writing tablet on seat C-14 is detached on one side.',
      category: 'FURNITURE',
      buildingId: 'bldg-alpha-aud',
      locationDetails: 'Main Hall, Row C Seat 14',
      affectedPeople: 2,
      affectsTeaching: false,
      safetyFlag: false,
      reportedSeverity: 'LOW',
      status: 'REPORTED',
      createdHoursAgo: 5,
    });

    // === DEMO COLLEGE BETA ISSUES (completely isolated tenant) ===
    createSampleIssue({
      issueId: 'ISS-BETA-201',
      collegeId: 'col-demo-beta',
      reporterId: 'usr-beta-student',
      title: '3D printer ventilation duct detached in Robotics Lab',
      description: 'DEMO DATA: Exhaust duct behind resin printer bench has come loose and needs resealing.',
      category: 'LAB_EQUIPMENT',
      buildingId: 'bldg-beta-tech',
      locationDetails: 'Floor 2, Robotics Lab 201',
      affectedPeople: 24,
      affectsTeaching: true,
      safetyFlag: false,
      reportedSeverity: 'HIGH',
      status: 'ASSIGNED',
      assignedDepartmentId: 'dept-beta-fac',
      assignedTo: 'usr-beta-tech',
      createdHoursAgo: 15,
    });
    insertAssignment.run('asgn-beta-201', 'col-demo-beta', 'ISS-BETA-201', 'usr-beta-tech', 'usr-beta-admin', isoHoursAgo(10));

    createSampleIssue({
      issueId: 'ISS-BETA-202',
      collegeId: 'col-demo-beta',
      reporterId: 'usr-beta-faculty',
      title: 'Smartboard touch calibration drifting in Humanities 108',
      description: 'DEMO DATA: Stylus input offsets by 6 inches on the right half of the interactive board.',
      category: 'IT_AV',
      buildingId: 'bldg-beta-hum',
      locationDetails: 'Floor 1, Room 108',
      affectedPeople: 40,
      affectsTeaching: true,
      safetyFlag: false,
      reportedSeverity: 'MEDIUM',
      status: 'CONFIRMED_CLOSED',
      assignedDepartmentId: 'dept-beta-it',
      assignedTo: 'usr-beta-tech',
      resolutionNotes: 'Updated firmware and recalibrated optical frame sensors.',
      feedbackRating: 5,
      feedbackComment: 'Works smoothly now.',
      createdHoursAgo: 140,
      resolvedHoursAgo: 124,
      closedHoursAgo: 120,
    });

    db.prepare(`
      INSERT INTO platform_audit_logs (audit_id, actor_id, target_college_id, action, details, timestamp)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      'audit-demo-init',
      'usr-demo-super',
      'col-demo-alpha',
      'DEMO_SANDBOX_INITIALIZED',
      'Initialized isolated Demo College Alpha and Demo College Beta sample environments.',
      isoHoursAgo(720)
    );
  });

  tx();
  seedDemoPreventiveSchedules(db);
}
