import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type AppDatabase = Database.Database;

export function createDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS colleges (
      college_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      institution_code TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
      is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
      priority_config_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      department_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      UNIQUE(college_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_departments_college ON departments(college_id);

    CREATE TABLE IF NOT EXISTS buildings (
      building_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      location_details TEXT NOT NULL DEFAULT '',
      UNIQUE(college_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_buildings_college ON buildings(college_id);

    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      college_id TEXT REFERENCES colleges(college_id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('STUDENT', 'FACULTY', 'MAINTENANCE', 'COLLEGE_ADMIN', 'SUPER_ADMIN')),
      department_id TEXT REFERENCES departments(department_id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
      is_demo_account INTEGER NOT NULL DEFAULT 0 CHECK (is_demo_account IN (0, 1)),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_college ON users(college_id);
    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS issues (
      issue_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      reporter_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      building_id TEXT NOT NULL REFERENCES buildings(building_id) ON DELETE RESTRICT,
      location_details TEXT NOT NULL,
      affected_people INTEGER NOT NULL DEFAULT 1,
      affects_teaching INTEGER NOT NULL DEFAULT 0 CHECK (affects_teaching IN (0, 1)),
      safety_flag INTEGER NOT NULL DEFAULT 0 CHECK (safety_flag IN (0, 1)),
      reported_severity TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (reported_severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
      priority TEXT NOT NULL CHECK (priority IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
      priority_score INTEGER NOT NULL DEFAULT 0,
      priority_explanation TEXT NOT NULL DEFAULT '',
      safety_escalation_required INTEGER NOT NULL DEFAULT 0 CHECK (safety_escalation_required IN (0, 1)),
      status TEXT NOT NULL CHECK (status IN (
        'REPORTED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS',
        'RESOLVED', 'CONFIRMED_CLOSED', 'REOPENED', 'REJECTED', 'CANCELLED'
      )),
      assigned_department_id TEXT REFERENCES departments(department_id) ON DELETE SET NULL,
      assigned_to TEXT REFERENCES users(user_id) ON DELETE SET NULL,
      image_filename TEXT,
      resolution_image_filename TEXT,
      resolution_notes TEXT,
      feedback_rating INTEGER CHECK (feedback_rating IS NULL OR (feedback_rating >= 1 AND feedback_rating <= 5)),
      feedback_comment TEXT,
      sla_due_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT,
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_issues_college ON issues(college_id);
    CREATE INDEX IF NOT EXISTS idx_issues_college_status ON issues(college_id, status);
    CREATE INDEX IF NOT EXISTS idx_issues_college_building ON issues(college_id, building_id);
    CREATE INDEX IF NOT EXISTS idx_issues_reporter ON issues(reporter_id);
    CREATE INDEX IF NOT EXISTS idx_issues_assigned ON issues(assigned_to);
    CREATE INDEX IF NOT EXISTS idx_issues_image ON issues(image_filename);
    CREATE INDEX IF NOT EXISTS idx_issues_res_image ON issues(resolution_image_filename);

    CREATE TABLE IF NOT EXISTS assignments (
      assignment_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      issue_id TEXT NOT NULL REFERENCES issues(issue_id) ON DELETE CASCADE,
      technician_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      assigned_by TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      assigned_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_assignments_college_issue ON assignments(college_id, issue_id);

    CREATE TABLE IF NOT EXISTS issue_history (
      history_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      issue_id TEXT NOT NULL REFERENCES issues(issue_id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      action TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      reason TEXT,
      idempotency_key TEXT,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_history_college_issue ON issue_history(college_id, issue_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_history_idempotency
      ON issue_history(issue_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS notifications (
      notification_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      issue_id TEXT REFERENCES issues(issue_id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1)),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read);

    CREATE TABLE IF NOT EXISTS ai_analysis (
      analysis_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      issue_id TEXT NOT NULL REFERENCES issues(issue_id) ON DELETE CASCADE,
      model_used TEXT,
      status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'UNAVAILABLE', 'FAILED')),
      image_analyzed INTEGER NOT NULL DEFAULT 0 CHECK (image_analyzed IN (0, 1)),
      suggested_category TEXT,
      suggested_department TEXT,
      suggested_severity TEXT,
      suggested_action TEXT,
      confidence REAL,
      safety_concern INTEGER NOT NULL DEFAULT 0 CHECK (safety_concern IN (0, 1)),
      explanation TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_college_issue ON ai_analysis(college_id, issue_id);

    CREATE TABLE IF NOT EXISTS duplicate_links (
      link_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      original_issue_id TEXT NOT NULL REFERENCES issues(issue_id) ON DELETE CASCADE,
      related_issue_id TEXT NOT NULL REFERENCES issues(issue_id) ON DELETE CASCADE,
      created_by TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      UNIQUE(college_id, original_issue_id, related_issue_id)
    );
    CREATE INDEX IF NOT EXISTS idx_dup_college ON duplicate_links(college_id);

    CREATE TABLE IF NOT EXISTS platform_audit_logs (
      audit_id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      target_college_id TEXT REFERENCES colleges(college_id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_platform_audit_ts ON platform_audit_logs(timestamp DESC);

    CREATE TABLE IF NOT EXISTS college_join_requests (
      request_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      requested_role TEXT NOT NULL CHECK (requested_role IN ('STUDENT', 'FACULTY', 'MAINTENANCE')),
      department_id TEXT REFERENCES departments(department_id) ON DELETE SET NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
      reviewed_by TEXT REFERENCES users(user_id) ON DELETE SET NULL,
      review_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_join_req_college_status ON college_join_requests(college_id, status);
    CREATE INDEX IF NOT EXISTS idx_join_req_email ON college_join_requests(email);

    CREATE TABLE IF NOT EXISTS institution_onboarding_requests (
      onboarding_id TEXT PRIMARY KEY,
      college_name TEXT NOT NULL,
      institution_code TEXT NOT NULL,
      admin_name TEXT NOT NULL,
      admin_email TEXT NOT NULL,
      admin_password_hash TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
      reviewed_by TEXT REFERENCES users(user_id) ON DELETE SET NULL,
      review_note TEXT,
      created_college_id TEXT REFERENCES colleges(college_id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      reviewed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_onboarding_status ON institution_onboarding_requests(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS contact_inquiries (
      inquiry_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      institution TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_contact_inquiries_ts ON contact_inquiries(created_at DESC);

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
      status_updates INTEGER NOT NULL DEFAULT 1 CHECK (status_updates IN (0, 1)),
      assignments INTEGER NOT NULL DEFAULT 1 CHECK (assignments IN (0, 1)),
      escalations INTEGER NOT NULL DEFAULT 1 CHECK (escalations IN (0, 1)),
      maintenance_reminders INTEGER NOT NULL DEFAULT 1 CHECK (maintenance_reminders IN (0, 1)),
      feedback_updates INTEGER NOT NULL DEFAULT 1 CHECK (feedback_updates IN (0, 1)),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assistant_messages (
      message_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
      college_id TEXT REFERENCES colleges(college_id) ON DELETE CASCADE,
      sender TEXT NOT NULL CHECK (sender IN ('USER', 'ASSISTANT')),
      content TEXT NOT NULL,
      model_used TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_assistant_user_ts ON assistant_messages(user_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS preventive_schedules (
      schedule_id TEXT PRIMARY KEY,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      building_id TEXT NOT NULL REFERENCES buildings(building_id) ON DELETE RESTRICT,
      department_id TEXT REFERENCES departments(department_id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      assigned_to TEXT REFERENCES users(user_id) ON DELETE SET NULL,
      frequency TEXT NOT NULL CHECK (frequency IN ('ONCE', 'WEEKLY', 'MONTHLY', 'QUARTERLY')),
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED')),
      last_completed_at TEXT,
      completion_notes TEXT,
      reminder_sent_at TEXT,
      created_by TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_preventive_college_due ON preventive_schedules(college_id, due_date ASC);

    CREATE TABLE IF NOT EXISTS preventive_completions (
      completion_id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES preventive_schedules(schedule_id) ON DELETE CASCADE,
      college_id TEXT NOT NULL REFERENCES colleges(college_id) ON DELETE CASCADE,
      completed_by TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
      notes TEXT NOT NULL DEFAULT '',
      completed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_preventive_comp_sched ON preventive_completions(schedule_id, completed_at DESC);
  `);

  // Non-destructive column migrations for existing SQLite databases
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('colleges', 'logo_filename', 'TEXT');
  ensureColumn('colleges', 'details_json', 'TEXT');
  ensureColumn('notifications', 'category', "TEXT NOT NULL DEFAULT 'STATUS_UPDATE'");

  // Targeted composite indexes for hot query paths (non-destructive, idempotent)
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_colleges_logo ON colleges(logo_filename);
    CREATE INDEX IF NOT EXISTS idx_issues_college_updated ON issues(college_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_issues_college_created ON issues(college_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_issues_college_reporter_created ON issues(college_id, reporter_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_issues_college_building_status ON issues(college_id, building_id, status);
    CREATE INDEX IF NOT EXISTS idx_users_college_role_name ON users(college_id, role, name);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created ON notifications(user_id, read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_history_college_newval ON issue_history(college_id, new_value);
  `);

  return db;
}
