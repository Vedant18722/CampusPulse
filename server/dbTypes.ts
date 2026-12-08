import type {
  IssueCategory,
  IssuePriority,
  IssueStatus,
  NotificationCategory,
  PreventiveFrequency,
  UserRole,
} from '../src/shared/types.ts';

/**
 * Strongly typed SQLite row interfaces used across server/app.ts and server/seed.ts
 * to eliminate unsafe `as any` casts on database queries.
 */

export interface CountRow {
  cnt: number;
}

export interface UserJoinedRow {
  user_id: string;
  college_id: string | null;
  college_name: string | null;
  institution_code: string | null;
  college_is_demo: number | null;
  college_status?: 'ACTIVE' | 'SUSPENDED' | null;
  name: string;
  email: string;
  password_hash?: string;
  role: UserRole;
  department_id: string | null;
  department_name: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  is_demo_account: number;
  created_at: string;
}

export interface CollegeRow {
  college_id: string;
  name: string;
  institution_code: string;
  status: 'ACTIVE' | 'SUSPENDED';
  is_demo: number;
  priority_config_json: string;
  contact_email?: string | null;
  campus_address?: string | null;
  logo_filename?: string | null;
  details_json?: string | null;
  categories_json?: string | null;
  escalation_settings_json?: string | null;
  created_at: string;
}

export interface BuildingRow {
  building_id: string;
  college_id: string;
  name: string;
  location_details: string;
}

export interface DepartmentRow {
  department_id: string;
  college_id: string;
  name: string;
  description: string;
}

export interface IssueJoinedRow {
  issue_id: string;
  college_id: string;
  college_is_demo: number;
  reporter_id: string;
  reporter_name: string;
  reporter_role: UserRole;
  title: string;
  description: string;
  category: IssueCategory;
  building_id: string;
  building_name: string;
  location_details: string;
  affected_people: number;
  affects_teaching: number;
  safety_flag: number;
  reported_severity: IssuePriority;
  priority: IssuePriority;
  priority_score: number;
  priority_explanation: string;
  safety_escalation_required: number;
  status: IssueStatus;
  assigned_department_id: string | null;
  assigned_department_name: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  image_filename: string | null;
  resolution_image_filename: string | null;
  resolution_notes: string | null;
  feedback_rating: number | null;
  feedback_comment: string | null;
  sla_due_at: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  closed_at: string | null;
}

export interface RawIssueRow {
  issue_id: string;
  college_id: string;
  reporter_id: string;
  title: string;
  description: string;
  category: IssueCategory;
  building_id: string;
  location_details: string;
  affected_people: number;
  affects_teaching: number;
  safety_flag: number;
  reported_severity: IssuePriority;
  priority: IssuePriority;
  priority_score: number;
  priority_explanation: string;
  safety_escalation_required: number;
  status: IssueStatus;
  assigned_department_id: string | null;
  assigned_to: string | null;
  image_filename: string | null;
  resolution_image_filename: string | null;
  resolution_notes: string | null;
  feedback_rating: number | null;
  feedback_comment: string | null;
  sla_due_at: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  closed_at: string | null;
}

export interface AiAnalysisRow {
  analysis_id: string;
  college_id: string;
  issue_id: string;
  model_used: string | null;
  status: 'COMPLETED' | 'UNAVAILABLE' | 'FAILED';
  image_analyzed: number;
  suggested_category: IssueCategory | null;
  suggested_department: string | null;
  suggested_severity: IssuePriority | null;
  suggested_action: string | null;
  confidence: number | null;
  safety_concern: number;
  explanation: string;
  created_at: string;
}

export interface IssueHistoryJoinedRow {
  history_id: string;
  college_id: string;
  issue_id: string;
  actor_id: string;
  actor_name: string;
  actor_role: UserRole;
  action: string;
  old_value: string | null;
  new_value: string | null;
  reason: string | null;
  timestamp: string;
}

export interface DuplicateLinkJoinedRow {
  link_id: string;
  college_id: string;
  original_issue_id: string;
  related_issue_id: string;
  related_title: string;
  related_status: IssueStatus;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

export interface NotificationRow {
  notification_id: string;
  college_id: string;
  user_id: string;
  issue_id: string | null;
  category?: NotificationCategory | null;
  message: string;
  read: number;
  created_at: string;
}

export interface NotificationPrefsRow {
  user_id: string;
  status_updates: number;
  assignments: number;
  escalations: number;
  maintenance_reminders: number;
  feedback_updates: number;
  updated_at: string;
}

export interface PreventiveScheduleJoinedRow {
  schedule_id: string;
  college_id: string;
  title: string;
  description: string;
  category: IssueCategory;
  building_id: string;
  building_name: string;
  department_id: string | null;
  department_name: string | null;
  assigned_to: string | null;
  assigned_to_name: string | null;
  frequency: PreventiveFrequency;
  next_due_date: string;
  last_completed_at: string | null;
  last_completed_by: string | null;
  last_completed_by_name: string | null;
  last_completion_notes: string | null;
  active: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface JoinRequestJoinedRow {
  request_id: string;
  college_id: string;
  college_name: string;
  name: string;
  email: string;
  password_hash: string;
  requested_role: 'STUDENT' | 'FACULTY' | 'MAINTENANCE';
  department_id: string | null;
  department_name: string | null;
  notes: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface OnboardingRequestJoinedRow {
  onboarding_id: string;
  college_name: string;
  institution_code: string;
  admin_name: string;
  admin_email: string;
  admin_password_hash: string;
  notes: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  review_note: string | null;
  created_college_id: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface PlatformAuditLogJoinedRow {
  audit_id: string;
  actor_id: string;
  actor_name: string;
  target_college_id: string | null;
  target_college_name: string | null;
  action: string;
  details: string;
  timestamp: string;
}

export interface AnalyticsIssueRow {
  issue_id: string;
  college_id: string;
  title: string;
  category: IssueCategory;
  building_id: string;
  building_name: string;
  building_location: string;
  priority: IssuePriority;
  status: IssueStatus;
  assigned_department_id: string | null;
  assigned_department_name: string | null;
  assigned_to_name: string | null;
  feedback_rating: number | null;
  feedback_comment: string | null;
  sla_due_at: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  closed_at: string | null;
}

export interface AssistantMessageRow {
  message_id: string;
  user_id: string;
  college_id: string | null;
  sender: 'USER' | 'ASSISTANT';
  content: string;
  model_used: string | null;
  created_at: string;
}

export interface DuplicateCandidateRow {
  issue_id: string;
  college_id: string;
  building_id: string;
  building_name: string;
  location_details: string;
  category: IssueCategory;
  title: string;
  description: string;
  status: IssueStatus;
  created_at: string;
}
