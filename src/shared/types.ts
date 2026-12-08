export type UserRole =
  | 'STUDENT'
  | 'FACULTY'
  | 'MAINTENANCE'
  | 'COLLEGE_ADMIN'
  | 'SUPER_ADMIN';

export type CollegeStatus = 'ACTIVE' | 'SUSPENDED';

export type UserStatus = 'ACTIVE' | 'SUSPENDED';

export type IssuePriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type IssueStatus =
  | 'REPORTED'
  | 'UNDER_REVIEW'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'CONFIRMED_CLOSED'
  | 'REOPENED'
  | 'REJECTED'
  | 'CANCELLED';

export type IssueCategory =
  | 'ELECTRICAL'
  | 'PLUMBING'
  | 'HVAC'
  | 'IT_AV'
  | 'STRUCTURAL'
  | 'SAFETY_HAZARD'
  | 'SANITATION'
  | 'LAB_EQUIPMENT'
  | 'FURNITURE'
  | 'ACCESSIBILITY'
  | 'OTHER';

export const ISSUE_CATEGORIES: { value: IssueCategory; label: string }[] = [
  { value: 'ELECTRICAL', label: 'Electrical & Power' },
  { value: 'PLUMBING', label: 'Plumbing & Water' },
  { value: 'HVAC', label: 'HVAC & Ventilation' },
  { value: 'IT_AV', label: 'IT, Wi-Fi & Classroom AV' },
  { value: 'STRUCTURAL', label: 'Structural & Building Envelope' },
  { value: 'SAFETY_HAZARD', label: 'Safety & Hazard' },
  { value: 'SANITATION', label: 'Sanitation & Custodial' },
  { value: 'LAB_EQUIPMENT', label: 'Laboratory Equipment' },
  { value: 'FURNITURE', label: 'Classroom & Hostel Furniture' },
  { value: 'ACCESSIBILITY', label: 'Accessibility & Elevators' },
  { value: 'OTHER', label: 'Other Campus Operations' },
];

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  REPORTED: 'Reported',
  UNDER_REVIEW: 'Under Review',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In Progress',
  RESOLVED: 'Resolved',
  CONFIRMED_CLOSED: 'Confirmed Closed',
  REOPENED: 'Reopened',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

export interface PriorityConfig {
  criticalThreshold: number;
  highThreshold: number;
  mediumThreshold: number;
  criticalSlaHours: number;
  highSlaHours: number;
  mediumSlaHours: number;
  lowSlaHours: number;
  teachingImpactBonus: number;
  recurrenceBonus: number;
  overdueBonus: number;
}

export const DEFAULT_PRIORITY_CONFIG: PriorityConfig = {
  criticalThreshold: 80,
  highThreshold: 55,
  mediumThreshold: 30,
  criticalSlaHours: 4,
  highSlaHours: 24,
  mediumSlaHours: 72,
  lowSlaHours: 168,
  teachingImpactBonus: 18,
  recurrenceBonus: 15,
  overdueBonus: 20,
};

export interface CollegeCategoryConfig {
  code: IssueCategory;
  label: string;
  enabled: boolean;
  defaultDepartmentId: string | null;
}

export interface CollegeEscalationSettings {
  autoEscalateHoursOverdue: number;
  notifyAdminOnCritical: boolean;
  requirePhotoForResolution: boolean;
  allowStudentSelfRegister: boolean;
}

export interface CollegeDetails {
  tagline: string;
  website: string;
  supportEmail: string;
  campusAddress: string;
  categories: CollegeCategoryConfig[];
  escalationSettings: CollegeEscalationSettings;
}

export const DEFAULT_ESCALATION_SETTINGS: CollegeEscalationSettings = {
  autoEscalateHoursOverdue: 24,
  notifyAdminOnCritical: true,
  requirePhotoForResolution: false,
  allowStudentSelfRegister: true,
};

export function createDefaultCollegeDetails(): CollegeDetails {
  return {
    tagline: '',
    website: '',
    supportEmail: '',
    campusAddress: '',
    categories: ISSUE_CATEGORIES.map((c) => ({
      code: c.value,
      label: c.label,
      enabled: true,
      defaultDepartmentId: null,
    })),
    escalationSettings: { ...DEFAULT_ESCALATION_SETTINGS },
  };
}

export interface College {
  collegeId: string;
  name: string;
  institutionCode: string;
  status: CollegeStatus;
  isDemo: boolean;
  logoFilename: string | null;
  details: CollegeDetails;
  priorityConfig: PriorityConfig;
  createdAt: string;
}

export interface PublicUser {
  userId: string;
  collegeId: string | null;
  collegeName?: string | null;
  institutionCode?: string | null;
  isDemoCollege?: boolean;
  name: string;
  email: string;
  role: UserRole;
  departmentId: string | null;
  departmentName?: string | null;
  status: UserStatus;
  createdAt: string;
}

export interface Department {
  departmentId: string;
  collegeId: string;
  name: string;
  description: string;
}

export interface Building {
  buildingId: string;
  collegeId: string;
  name: string;
  locationDetails: string;
}

export interface AiAnalysisRecord {
  analysisId: string;
  collegeId: string;
  issueId: string;
  modelUsed: string | null;
  status: 'COMPLETED' | 'UNAVAILABLE' | 'FAILED';
  imageAnalyzed: boolean;
  suggestedCategory: IssueCategory | null;
  suggestedDepartment: string | null;
  suggestedSeverity: IssuePriority | null;
  suggestedAction: string | null;
  confidence: number | null;
  safetyConcern: boolean;
  explanation: string;
  createdAt: string;
}

export interface IssueHistoryRecord {
  historyId: string;
  collegeId: string;
  issueId: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  oldValue: string | null;
  newValue: string | null;
  reason: string | null;
  timestamp: string;
}

export interface DuplicateCandidate {
  issueId: string;
  title: string;
  category: IssueCategory;
  buildingId: string;
  buildingName: string;
  locationDetails: string;
  status: IssueStatus;
  similarityScore: number;
  createdAt: string;
}

export interface DuplicateLinkRecord {
  linkId: string;
  collegeId: string;
  originalIssueId: string;
  relatedIssueId: string;
  relatedTitle?: string;
  relatedStatus?: IssueStatus;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

export interface IssueRecord {
  issueId: string;
  collegeId: string;
  isDemo: boolean;
  reporterId: string;
  reporterName: string;
  reporterRole: UserRole;
  title: string;
  description: string;
  category: IssueCategory;
  buildingId: string;
  buildingName: string;
  locationDetails: string;
  affectedPeople: number;
  affectsTeaching: boolean;
  safetyFlag: boolean;
  reportedSeverity: IssuePriority;
  priority: IssuePriority;
  priorityScore: number;
  priorityExplanation: string;
  safetyEscalationRequired: boolean;
  status: IssueStatus;
  assignedDepartmentId: string | null;
  assignedDepartmentName: string | null;
  assignedTo: string | null;
  assignedToName: string | null;
  imageFilename: string | null;
  resolutionImageFilename: string | null;
  resolutionNotes: string | null;
  feedbackRating: number | null;
  feedbackComment: string | null;
  slaDueAt: string;
  isOverdue: boolean;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
  aiAnalysis?: AiAnalysisRecord | null;
  history?: IssueHistoryRecord[];
  duplicateLinks?: DuplicateLinkRecord[];
  potentialDuplicates?: DuplicateCandidate[];
}

export type NotificationCategory =
  | 'STATUS_UPDATE'
  | 'ASSIGNMENT'
  | 'ESCALATION'
  | 'MAINTENANCE'
  | 'FEEDBACK'
  | 'SYSTEM';

export interface NotificationRecord {
  notificationId: string;
  collegeId: string;
  userId: string;
  issueId: string | null;
  category: NotificationCategory;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface NotificationPreferences {
  statusUpdates: boolean;
  assignments: boolean;
  escalations: boolean;
  maintenanceReminders: boolean;
  feedbackUpdates: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  statusUpdates: true,
  assignments: true,
  escalations: true,
  maintenanceReminders: true,
  feedbackUpdates: true,
};

export interface AssistantMessage {
  messageId: string;
  sender: 'USER' | 'ASSISTANT';
  content: string;
  modelUsed: string | null;
  createdAt: string;
}

export type PreventiveFrequency = 'ONCE' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY';
export type PreventiveStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';

export interface PreventiveSchedule {
  scheduleId: string;
  collegeId: string;
  title: string;
  description: string;
  buildingId: string;
  buildingName: string;
  departmentId: string | null;
  departmentName: string | null;
  category: IssueCategory;
  assignedTo: string | null;
  assignedToName: string | null;
  frequency: PreventiveFrequency;
  dueDate: string;
  status: PreventiveStatus;
  isOverdue: boolean;
  lastCompletedAt: string | null;
  completionNotes: string | null;
  completionCount: number;
  reminderSentAt: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface PreventiveRecommendation {
  buildingId: string;
  buildingName: string;
  category: IssueCategory;
  issueCount: number;
  openCount: number;
  latestReportedAt: string;
  hasActiveSchedule: boolean;
}

export interface BuildingHotspot {
  buildingId: string;
  buildingName: string;
  locationDetails: string;
  totalIssues: number;
  openIssues: number;
  resolvedIssues: number;
  criticalIssues: number;
  overdueIssues: number;
  avgResolutionHours: number | null;
  healthStatus: 'HEALTHY' | 'WATCH' | 'DEGRADED' | 'CRITICAL';
  topCategory: IssueCategory | null;
  heatLevel: 'NONE' | 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
}

export interface RecurringPattern {
  buildingId: string;
  buildingName: string;
  category: IssueCategory;
  count: number;
  openCount: number;
  latestReportedAt: string;
}

export interface OverdueIssueSummary {
  issueId: string;
  title: string;
  buildingName: string;
  category: IssueCategory;
  priority: IssuePriority;
  status: IssueStatus;
  assignedDepartmentName: string | null;
  assignedToName: string | null;
  slaDueAt: string;
  hoursOverdue: number;
}

export interface ResolutionQualityAnalytics {
  totalRated: number;
  averageRating: number | null;
  ratingDistribution: { rating: number; count: number }[];
  reopenedIssueCount: number;
  totalReopenEvents: number;
  reopenRate: number;
  recentFeedback: {
    issueId: string;
    title: string;
    buildingName: string;
    category: IssueCategory;
    departmentName: string | null;
    rating: number;
    comment: string;
    updatedAt: string;
  }[];
  reopenedIssues: {
    issueId: string;
    title: string;
    buildingName: string;
    category: IssueCategory;
    status: IssueStatus;
    reopenCount: number;
    updatedAt: string;
  }[];
}

export interface AnalyticsSummary {
  collegeId: string;
  generatedAt: string;
  dataPeriodStart: string | null;
  dataPeriodEnd: string | null;
  totalIssues: number;
  openIssues: number;
  overdueIssues: number;
  overduePercentage: number;
  resolvedOrClosedIssues: number;
  criticalOpenIssues: number;
  avgResolutionHours: number | null;
  medianResolutionHours: number | null;
  hasEnoughData: boolean;
  byCategory: { category: IssueCategory; count: number; openCount: number }[];
  byStatus: { status: IssueStatus; count: number }[];
  byPriority: { priority: IssuePriority; count: number }[];
  departmentWorkload: {
    departmentId: string;
    departmentName: string;
    assignedCount: number;
    openCount: number;
    overdueCount: number;
    resolvedCount: number;
    avgResolutionHours: number | null;
  }[];
  buildingHotspots: BuildingHotspot[];
  recurringPatterns: RecurringPattern[];
  overdueIssueList: OverdueIssueSummary[];
  resolutionQuality: ResolutionQualityAnalytics;
  pendingAgeBuckets: { bucket: string; count: number }[];
  monthlyTrends: { month: string; reported: number; resolved: number }[];
}

export interface ReportFilterParams {
  startDate?: string;
  endDate?: string;
  departmentId?: string;
  buildingId?: string;
  status?: string;
  category?: string;
  priority?: string;
}

export interface AdminInsightResponse {
  status: 'COMPLETED' | 'INSUFFICIENT_DATA' | 'UNAVAILABLE' | 'FAILED';
  modelUsed: string | null;
  recordCount: number;
  dataPeriodStart: string | null;
  dataPeriodEnd: string | null;
  generatedAt: string;
  summary: string;
  recurringProblems: string[];
  backlogObservations: string[];
  departmentsNeedingAttention: string[];
  buildingsWithRepeatedIssues: string[];
  preventiveActions: string[];
  errorMessage?: string;
}

export interface PlatformOverview {
  totalColleges: number;
  activeColleges: number;
  suspendedColleges: number;
  totalUsers: number;
  totalIssues: number;
  openIssues: number;
  criticalOpenIssues: number;
  overdueIssues: number;
  serviceHealth: {
    database: 'OK' | 'ERROR';
    geminiConfigured: boolean;
    uploadsWritable: boolean;
    uptimeSeconds: number;
  };
  colleges: {
    collegeId: string;
    name: string;
    institutionCode: string;
    status: CollegeStatus;
    isDemo: boolean;
    userCount: number;
    adminCount: number;
    totalIssues: number;
    openIssues: number;
    overdueIssues: number;
    createdAt: string;
  }[];
}

export interface PlatformAuditLog {
  auditId: string;
  actorId: string;
  actorName: string;
  targetCollegeId: string | null;
  targetCollegeName: string | null;
  action: string;
  details: string;
  timestamp: string;
}

export interface PublicCollegeSummary {
  collegeId: string;
  name: string;
  institutionCode: string;
  status: CollegeStatus;
  isDemo: boolean;
  departments: {
    departmentId: string;
    name: string;
  }[];
}

export type ApprovalRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface CollegeJoinRequest {
  requestId: string;
  collegeId: string;
  collegeName?: string;
  institutionCode?: string;
  name: string;
  email: string;
  requestedRole: 'STUDENT' | 'FACULTY' | 'MAINTENANCE';
  departmentId: string | null;
  departmentName?: string | null;
  notes: string;
  status: ApprovalRequestStatus;
  reviewedBy: string | null;
  reviewedByName?: string | null;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface JoinRequestStatusView {
  requestId: string;
  collegeId: string;
  collegeName: string;
  institutionCode: string;
  requestedRole: 'STUDENT' | 'FACULTY' | 'MAINTENANCE';
  status: ApprovalRequestStatus;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface InstitutionOnboardingRequest {
  onboardingId: string;
  collegeName: string;
  institutionCode: string;
  adminName: string;
  adminEmail: string;
  notes: string;
  status: ApprovalRequestStatus;
  reviewedBy: string | null;
  reviewedByName?: string | null;
  reviewNote: string | null;
  createdCollegeId: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

