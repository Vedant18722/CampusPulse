import type {
  AnalyticsSummary,
  BuildingHotspot,
  IssueCategory,
  IssuePriority,
  IssueStatus,
  OverdueIssueSummary,
  RecurringPattern,
  ResolutionQualityAnalytics,
} from '../../src/shared/types.ts';

export interface AnalyticsIssueRow {
  issueId: string;
  collegeId: string;
  title?: string;
  category: IssueCategory;
  buildingId: string;
  buildingName: string;
  buildingLocation: string;
  priority: IssuePriority;
  status: IssueStatus;
  assignedDepartmentId: string | null;
  assignedDepartmentName: string | null;
  assignedToName?: string | null;
  feedbackRating?: number | null;
  feedbackComment?: string | null;
  reopenCount?: number;
  slaDueAt: string;
  createdAt: string;
  updatedAt?: string;
  resolvedAt: string | null;
  closedAt: string | null;
}

export interface AnalyticsBuildingRow {
  buildingId: string;
  name: string;
  locationDetails: string;
}

export interface AnalyticsDepartmentRow {
  departmentId: string;
  name: string;
}

const CLOSED_OR_TERMINAL: Set<IssueStatus> = new Set([
  'RESOLVED',
  'CONFIRMED_CLOSED',
  'REJECTED',
  'CANCELLED',
]);

export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
  }
  return Math.round(sorted[mid] * 10) / 10;
}

function computeAverage(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((acc, v) => acc + v, 0) / values.length) * 10) / 10;
}

export function calculateCollegeAnalytics(params: {
  collegeId: string;
  issues: AnalyticsIssueRow[];
  buildings: AnalyticsBuildingRow[];
  departments: AnalyticsDepartmentRow[];
  now?: Date;
}): AnalyticsSummary {
  const now = params.now ?? new Date();
  const nowMs = now.getTime();
  const issues = params.issues.filter((i) => i.collegeId === params.collegeId);

  const totalIssues = issues.length;
  let openIssues = 0;
  let overdueIssues = 0;
  let resolvedOrClosedIssues = 0;
  let criticalOpenIssues = 0;

  const resolutionHoursList: number[] = [];
  const categoryMap = new Map<IssueCategory, { count: number; openCount: number }>();
  const statusMap = new Map<IssueStatus, number>();
  const priorityMap = new Map<IssuePriority, number>();
  const buildingCounts = new Map<
    string,
    {
      total: number;
      open: number;
      resolved: number;
      critical: number;
      overdue: number;
      resHours: number[];
      catCounts: Map<IssueCategory, number>;
    }
  >();
  const recurringMap = new Map<
    string,
    {
      buildingId: string;
      buildingName: string;
      category: IssueCategory;
      count: number;
      openCount: number;
      latestReportedAt: string;
    }
  >();
  const deptMap = new Map<
    string,
    {
      departmentId: string;
      departmentName: string;
      assignedCount: number;
      openCount: number;
      overdueCount: number;
      resolvedCount: number;
      resHours: number[];
    }
  >();
  const ageBuckets = {
    '< 24h': 0,
    '1-3 days': 0,
    '3-7 days': 0,
    '> 7 days': 0,
  };
  const monthMap = new Map<string, { reported: number; resolved: number }>();
  const overdueIssueList: OverdueIssueSummary[] = [];

  // Resolution quality & reopened tracking
  const ratingCounts = new Map<number, number>([
    [1, 0],
    [2, 0],
    [3, 0],
    [4, 0],
    [5, 0],
  ]);
  const ratings: number[] = [];
  const recentFeedback: ResolutionQualityAnalytics['recentFeedback'] = [];
  const reopenedIssues: ResolutionQualityAnalytics['reopenedIssues'] = [];
  let totalReopenEvents = 0;
  let everResolvedOrReopenedCount = 0;

  for (const d of params.departments) {
    deptMap.set(d.departmentId, {
      departmentId: d.departmentId,
      departmentName: d.name,
      assignedCount: 0,
      openCount: 0,
      overdueCount: 0,
      resolvedCount: 0,
      resHours: [],
    });
  }

  let earliestIso: string | null = null;
  let latestIso: string | null = null;

  for (const issue of issues) {
    if (!earliestIso || issue.createdAt < earliestIso) earliestIso = issue.createdAt;
    if (!latestIso || issue.createdAt > latestIso) latestIso = issue.createdAt;

    const isOpen = !CLOSED_OR_TERMINAL.has(issue.status);
    const isResolvedOrClosed = issue.status === 'RESOLVED' || issue.status === 'CONFIRMED_CLOSED';
    const slaDueMs = new Date(issue.slaDueAt).getTime();
    const isOverdue = isOpen && slaDueMs < nowMs;
    const reopenCount =
      typeof issue.reopenCount === 'number'
        ? issue.reopenCount
        : issue.status === 'REOPENED'
        ? 1
        : 0;

    if (isResolvedOrClosed || reopenCount > 0) {
      everResolvedOrReopenedCount += 1;
    }

    if (reopenCount > 0) {
      totalReopenEvents += reopenCount;
      reopenedIssues.push({
        issueId: issue.issueId,
        title: issue.title || issue.issueId,
        buildingName: issue.buildingName,
        category: issue.category,
        status: issue.status,
        reopenCount,
        updatedAt: issue.updatedAt || issue.createdAt,
      });
    }

    if (typeof issue.feedbackRating === 'number' && issue.feedbackRating >= 1 && issue.feedbackRating <= 5) {
      ratings.push(issue.feedbackRating);
      ratingCounts.set(issue.feedbackRating, (ratingCounts.get(issue.feedbackRating) || 0) + 1);
      recentFeedback.push({
        issueId: issue.issueId,
        title: issue.title || issue.issueId,
        buildingName: issue.buildingName,
        category: issue.category,
        departmentName: issue.assignedDepartmentName,
        rating: issue.feedbackRating,
        comment: issue.feedbackComment || '',
        updatedAt: issue.updatedAt || issue.closedAt || issue.createdAt,
      });
    }

    if (isOpen) {
      openIssues += 1;
      if (issue.priority === 'CRITICAL') criticalOpenIssues += 1;
      if (isOverdue) {
        overdueIssues += 1;
        const hoursOverdue = Math.max(0.1, Math.round(((nowMs - slaDueMs) / 3600000) * 10) / 10);
        overdueIssueList.push({
          issueId: issue.issueId,
          title: issue.title || issue.issueId,
          buildingName: issue.buildingName,
          category: issue.category,
          priority: issue.priority,
          status: issue.status,
          assignedDepartmentName: issue.assignedDepartmentName,
          assignedToName: issue.assignedToName ?? null,
          slaDueAt: issue.slaDueAt,
          hoursOverdue,
        });
      }

      const ageHours = Math.max(0, (nowMs - new Date(issue.createdAt).getTime()) / 3600000);
      if (ageHours < 24) ageBuckets['< 24h'] += 1;
      else if (ageHours < 72) ageBuckets['1-3 days'] += 1;
      else if (ageHours < 168) ageBuckets['3-7 days'] += 1;
      else ageBuckets['> 7 days'] += 1;
    }

    let issueResHours: number | null = null;
    if (isResolvedOrClosed) {
      resolvedOrClosedIssues += 1;
      const doneAt = issue.resolvedAt || issue.closedAt;
      if (doneAt) {
        issueResHours = Math.max(
          0.1,
          (new Date(doneAt).getTime() - new Date(issue.createdAt).getTime()) / 3600000
        );
        resolutionHoursList.push(issueResHours);
      }
    }

    // Category aggregation
    const catEntry = categoryMap.get(issue.category) || { count: 0, openCount: 0 };
    catEntry.count += 1;
    if (isOpen) catEntry.openCount += 1;
    categoryMap.set(issue.category, catEntry);

    statusMap.set(issue.status, (statusMap.get(issue.status) || 0) + 1);
    priorityMap.set(issue.priority, (priorityMap.get(issue.priority) || 0) + 1);

    // Building hotspot aggregation
    const bEntry = buildingCounts.get(issue.buildingId) || {
      total: 0,
      open: 0,
      resolved: 0,
      critical: 0,
      overdue: 0,
      resHours: [],
      catCounts: new Map<IssueCategory, number>(),
    };
    bEntry.total += 1;
    if (isOpen) bEntry.open += 1;
    if (isResolvedOrClosed) bEntry.resolved += 1;
    if (isOpen && issue.priority === 'CRITICAL') bEntry.critical += 1;
    if (isOverdue) bEntry.overdue += 1;
    if (issueResHours !== null) bEntry.resHours.push(issueResHours);
    bEntry.catCounts.set(issue.category, (bEntry.catCounts.get(issue.category) || 0) + 1);
    buildingCounts.set(issue.buildingId, bEntry);

    // Recurring building + category pattern
    const recKey = `${issue.buildingId}::${issue.category}`;
    const rec = recurringMap.get(recKey) || {
      buildingId: issue.buildingId,
      buildingName: issue.buildingName,
      category: issue.category,
      count: 0,
      openCount: 0,
      latestReportedAt: issue.createdAt,
    };
    rec.count += 1;
    if (isOpen) rec.openCount += 1;
    if (issue.createdAt > rec.latestReportedAt) rec.latestReportedAt = issue.createdAt;
    recurringMap.set(recKey, rec);

    // Department workload
    if (issue.assignedDepartmentId) {
      const existingDept = deptMap.get(issue.assignedDepartmentId) || {
        departmentId: issue.assignedDepartmentId,
        departmentName: issue.assignedDepartmentName || 'Department',
        assignedCount: 0,
        openCount: 0,
        overdueCount: 0,
        resolvedCount: 0,
        resHours: [],
      };
      existingDept.assignedCount += 1;
      if (isOpen) existingDept.openCount += 1;
      if (isOverdue) existingDept.overdueCount += 1;
      if (isResolvedOrClosed) existingDept.resolvedCount += 1;
      if (issueResHours !== null) existingDept.resHours.push(issueResHours);
      deptMap.set(issue.assignedDepartmentId, existingDept);
    }

    // Monthly trend
    const createdMonth = issue.createdAt.slice(0, 7);
    const mEntry = monthMap.get(createdMonth) || { reported: 0, resolved: 0 };
    mEntry.reported += 1;
    monthMap.set(createdMonth, mEntry);

    const doneAt = issue.resolvedAt || issue.closedAt;
    if (isResolvedOrClosed && doneAt) {
      const doneMonth = doneAt.slice(0, 7);
      const dmEntry = monthMap.get(doneMonth) || { reported: 0, resolved: 0 };
      dmEntry.resolved += 1;
      monthMap.set(doneMonth, dmEntry);
    }
  }

  const avgResolutionHours = computeAverage(resolutionHoursList);
  const medianResolutionHours = computeMedian(resolutionHoursList);
  const overduePercentage =
    openIssues > 0 ? Math.round((overdueIssues / openIssues) * 1000) / 10 : 0;

  const buildingHotspots: BuildingHotspot[] = params.buildings
    .map((b) => {
      const stats = buildingCounts.get(b.buildingId);
      const total = stats?.total ?? 0;
      const open = stats?.open ?? 0;
      const resolved = stats?.resolved ?? 0;
      const critical = stats?.critical ?? 0;
      const overdue = stats?.overdue ?? 0;
      const bAvgRes = stats ? computeAverage(stats.resHours) : null;

      let topCategory: IssueCategory | null = null;
      let topCount = 0;
      if (stats) {
        for (const [cat, count] of stats.catCounts.entries()) {
          if (count > topCount) {
            topCount = count;
            topCategory = cat;
          }
        }
      }

      let heatLevel: BuildingHotspot['heatLevel'] = 'NONE';
      if (critical > 0 || overdue >= 2 || open >= 5) heatLevel = 'CRITICAL';
      else if (open >= 3 || total >= 4) heatLevel = 'HIGH';
      else if (open >= 2 || total >= 2) heatLevel = 'MODERATE';
      else if (total >= 1) heatLevel = 'LOW';

      let healthStatus: BuildingHotspot['healthStatus'] = 'HEALTHY';
      if (critical > 0 || overdue >= 2) healthStatus = 'CRITICAL';
      else if (overdue >= 1 || open >= 3) healthStatus = 'DEGRADED';
      else if (open >= 1) healthStatus = 'WATCH';

      return {
        buildingId: b.buildingId,
        buildingName: b.name,
        locationDetails: b.locationDetails,
        totalIssues: total,
        openIssues: open,
        resolvedIssues: resolved,
        criticalIssues: critical,
        overdueIssues: overdue,
        avgResolutionHours: bAvgRes,
        healthStatus,
        topCategory,
        heatLevel,
      };
    })
    .sort((a, b) => b.openIssues - a.openIssues || b.totalIssues - a.totalIssues);

  const recurringPatterns: RecurringPattern[] = Array.from(recurringMap.values())
    .filter((r) => r.count >= 2)
    .sort((a, b) => b.count - a.count || b.openCount - a.openCount);

  overdueIssueList.sort((a, b) => b.hoursOverdue - a.hoursOverdue);
  recentFeedback.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  reopenedIssues.sort((a, b) => b.reopenCount - a.reopenCount || b.updatedAt.localeCompare(a.updatedAt));

  const resolutionQuality: ResolutionQualityAnalytics = {
    totalRated: ratings.length,
    averageRating: computeAverage(ratings),
    ratingDistribution: [5, 4, 3, 2, 1].map((r) => ({
      rating: r,
      count: ratingCounts.get(r) || 0,
    })),
    reopenedIssueCount: reopenedIssues.length,
    totalReopenEvents,
    reopenRate:
      everResolvedOrReopenedCount > 0
        ? Math.round((reopenedIssues.length / everResolvedOrReopenedCount) * 1000) / 10
        : 0,
    recentFeedback: recentFeedback.slice(0, 12),
    reopenedIssues: reopenedIssues.slice(0, 12),
  };

  return {
    collegeId: params.collegeId,
    generatedAt: now.toISOString(),
    dataPeriodStart: earliestIso,
    dataPeriodEnd: latestIso,
    totalIssues,
    openIssues,
    overdueIssues,
    overduePercentage,
    resolvedOrClosedIssues,
    criticalOpenIssues,
    avgResolutionHours,
    medianResolutionHours,
    hasEnoughData: totalIssues >= 3,
    byCategory: Array.from(categoryMap.entries())
      .map(([category, v]) => ({ category, count: v.count, openCount: v.openCount }))
      .sort((a, b) => b.count - a.count),
    byStatus: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
    byPriority: (['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as IssuePriority[]).map((priority) => ({
      priority,
      count: priorityMap.get(priority) || 0,
    })),
    departmentWorkload: Array.from(deptMap.values())
      .map((d) => ({
        departmentId: d.departmentId,
        departmentName: d.departmentName,
        assignedCount: d.assignedCount,
        openCount: d.openCount,
        overdueCount: d.overdueCount,
        resolvedCount: d.resolvedCount,
        avgResolutionHours: computeAverage(d.resHours),
      }))
      .sort((a, b) => b.openCount - a.openCount || b.assignedCount - a.assignedCount),
    buildingHotspots,
    recurringPatterns,
    overdueIssueList,
    resolutionQuality,
    pendingAgeBuckets: Object.entries(ageBuckets).map(([bucket, count]) => ({ bucket, count })),
    monthlyTrends: Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, reported: v.reported, resolved: v.resolved })),
  };
}
