import type { IssueStatus, UserRole } from '../../src/shared/types.ts';

export const ALLOWED_TRANSITIONS: Record<IssueStatus, IssueStatus[]> = {
  REPORTED: ['UNDER_REVIEW', 'ASSIGNED', 'REJECTED', 'CANCELLED'],
  UNDER_REVIEW: ['ASSIGNED', 'REJECTED', 'CANCELLED'],
  ASSIGNED: ['IN_PROGRESS', 'UNDER_REVIEW', 'CANCELLED'],
  IN_PROGRESS: ['RESOLVED', 'ASSIGNED'],
  RESOLVED: ['CONFIRMED_CLOSED', 'REOPENED'],
  REOPENED: ['UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS'],
  REJECTED: ['REOPENED'],
  CONFIRMED_CLOSED: [],
  CANCELLED: [],
};

export interface TransitionCheckInput {
  currentStatus: IssueStatus;
  targetStatus: IssueStatus;
  actorRole: UserRole;
  actorId: string;
  actorDepartmentId: string | null;
  issueReporterId: string;
  issueAssignedTo: string | null;
  issueAssignedDepartmentId: string | null;
  reason?: string | null;
  adminUnavailableOverride?: boolean;
}

export interface TransitionCheckResult {
  allowed: boolean;
  error?: string;
}

export function validateStatusTransition(input: TransitionCheckInput): TransitionCheckResult {
  const {
    currentStatus,
    targetStatus,
    actorRole,
    actorId,
    actorDepartmentId,
    issueReporterId,
    issueAssignedTo,
    issueAssignedDepartmentId,
    reason,
    adminUnavailableOverride,
  } = input;

  if (actorRole === 'SUPER_ADMIN') {
    return {
      allowed: false,
      error: 'Platform super admins cannot directly mutate college issue workflows.',
    };
  }

  if (currentStatus === targetStatus) {
    return {
      allowed: false,
      error: `Issue is already in status ${currentStatus}.`,
    };
  }

  const allowedNext = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(targetStatus)) {
    return {
      allowed: false,
      error: `Invalid lifecycle transition from ${currentStatus} to ${targetStatus}.`,
    };
  }

  const trimmedReason = (reason || '').trim();
  const isReporter = actorId === issueReporterId;
  const isAssignedTech = actorRole === 'MAINTENANCE' && issueAssignedTo === actorId;
  const isDepartmentTech =
    actorRole === 'MAINTENANCE' &&
    !issueAssignedTo &&
    Boolean(actorDepartmentId) &&
    actorDepartmentId === issueAssignedDepartmentId;
  const isCollegeAdmin = actorRole === 'COLLEGE_ADMIN';

  switch (targetStatus) {
    case 'UNDER_REVIEW':
      if (!isCollegeAdmin) {
        return { allowed: false, error: 'Only a college administrator can move an issue to Under Review.' };
      }
      return { allowed: true };

    case 'ASSIGNED':
      if (!isCollegeAdmin) {
        return { allowed: false, error: 'Only a college administrator can assign or reassign an issue.' };
      }
      return { allowed: true };

    case 'IN_PROGRESS':
      if (!isAssignedTech && !isDepartmentTech) {
        return {
          allowed: false,
          error: 'Only the assigned maintenance technician (or authorized department staff) can start work on this issue.',
        };
      }
      return { allowed: true };

    case 'RESOLVED':
      if (!isAssignedTech) {
        return {
          allowed: false,
          error: 'Only the assigned maintenance technician can mark this task as resolved.',
        };
      }
      return { allowed: true };

    case 'CONFIRMED_CLOSED':
      if (isReporter) {
        return { allowed: true };
      }
      if (isCollegeAdmin && adminUnavailableOverride) {
        if (trimmedReason.length < 10) {
          return {
            allowed: false,
            error: 'Admin closure override requires a documented reason of at least 10 characters confirming reporter unavailability.',
          };
        }
        return { allowed: true };
      }
      return {
        allowed: false,
        error: 'Only the original reporter can confirm resolution, unless a college admin records a reporter-unavailable override.',
      };

    case 'REOPENED':
      if (trimmedReason.length < 5) {
        return {
          allowed: false,
          error: 'Reopening an issue requires a mandatory reason (at least 5 characters).',
        };
      }
      if (currentStatus === 'REJECTED') {
        if (!isCollegeAdmin) {
          return { allowed: false, error: 'Only a college administrator can reopen a rejected issue.' };
        }
        return { allowed: true };
      }
      if (!isReporter && !isCollegeAdmin) {
        return { allowed: false, error: 'Only the original reporter or a college administrator can reopen a resolved issue.' };
      }
      return { allowed: true };

    case 'REJECTED':
      if (!isCollegeAdmin) {
        return { allowed: false, error: 'Only a college administrator can reject a reported issue.' };
      }
      if (trimmedReason.length < 5) {
        return { allowed: false, error: 'Rejecting an issue requires a mandatory reason (at least 5 characters).' };
      }
      return { allowed: true };

    case 'CANCELLED':
      if (trimmedReason.length < 5) {
        return { allowed: false, error: 'Cancelling an issue requires a mandatory reason (at least 5 characters).' };
      }
      if (isCollegeAdmin) {
        return { allowed: true };
      }
      if (isReporter && (currentStatus === 'REPORTED' || currentStatus === 'UNDER_REVIEW')) {
        return { allowed: true };
      }
      return {
        allowed: false,
        error: 'Only the reporter (before assignment) or a college administrator can cancel an issue.',
      };

    default:
      return { allowed: false, error: 'Unsupported status transition.' };
  }
}

export function canUserViewIssue(params: {
  userRole: UserRole;
  userId: string;
  userCollegeId: string | null;
  userDepartmentId: string | null;
  issueCollegeId: string;
  issueReporterId: string;
  issueAssignedTo: string | null;
  issueAssignedDepartmentId: string | null;
}): boolean {
  // Platform super admins do not have unrestricted access to private complaint details
  if (params.userRole === 'SUPER_ADMIN') {
    return false;
  }
  if (!params.userCollegeId || params.userCollegeId !== params.issueCollegeId) {
    return false;
  }
  if (params.userRole === 'COLLEGE_ADMIN') {
    return true;
  }
  if (params.userRole === 'STUDENT' || params.userRole === 'FACULTY') {
    return params.userId === params.issueReporterId;
  }
  if (params.userRole === 'MAINTENANCE') {
    if (params.issueAssignedTo === params.userId) return true;
    if (
      !params.issueAssignedTo &&
      params.userDepartmentId &&
      params.issueAssignedDepartmentId === params.userDepartmentId
    ) {
      return true;
    }
    return false;
  }
  return false;
}

export function assertSameCollege(
  actorCollegeId: string | null,
  targetCollegeId: string | null
): boolean {
  if (!actorCollegeId || !targetCollegeId) return false;
  return actorCollegeId === targetCollegeId;
}
