import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CalendarPlus,
  Download,
  ExternalLink,
  FileText,
  Filter,
  Loader2,
  MapPin,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Star,
} from 'lucide-react';
import {
  ISSUE_CATEGORIES,
  ISSUE_STATUS_LABELS,
  type AdminInsightResponse,
  type AnalyticsSummary,
  type Building,
  type Department,
  type IssueCategory,
  type ReportFilterParams,
} from '../shared/types';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import {
  EmptyState,
  formatCategory,
  formatDateTime,
  InlineAlert,
  LoadingTableSkeleton,
  PriorityText,
  StatusText,
} from './UiPrimitives';

interface AnalyticsViewProps {
  initialAnalytics?: AnalyticsSummary | null;
  buildings?: Building[];
  departments?: Department[];
  onOpenIssue?: (issueId: string) => void;
  onScheduleFromPattern?: (pattern: {
    buildingId: string;
    buildingName: string;
    category: IssueCategory;
  }) => void;
}

const CARD_CLASS =
  'bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl';

const INPUT_CLASS =
  'w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50]';

export function AnalyticsView({
  initialAnalytics = null,
  buildings = [],
  departments = [],
  onOpenIssue,
  onScheduleFromPattern,
}: AnalyticsViewProps) {
  const { pushToast } = useToast();
  const [section, setSection] = useState<'health' | 'quality' | 'reports'>('health');
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(initialAnalytics);
  const [insights, setInsights] = useState<AdminInsightResponse | null>(null);
  const [loading, setLoading] = useState(!initialAnalytics);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Advanced Reporting Filters
  const [reportFilters, setReportFilters] = useState<ReportFilterParams>({
    startDate: '',
    endDate: '',
    departmentId: 'ALL',
    buildingId: 'ALL',
    status: 'ALL',
    category: 'ALL',
    priority: 'ALL',
  });
  const [reportPreview, setReportPreview] = useState<{
    totalMatches: number;
    openCount: number;
    overdueCount: number;
    resolvedCount: number;
  } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  async function loadAnalytics(silent = false) {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAnalytics();
      setAnalytics(res.analytics);
      if (!silent) {
        pushToast('Infrastructure health metrics refreshed from database.', 'info');
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Unable to load analytics.');
      setError(msg);
      if (!silent) pushToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialAnalytics) {
      setAnalytics(initialAnalytics);
      setLoading(false);
    }
  }, [initialAnalytics]);

  useEffect(() => {
    if (initialAnalytics) return;
    loadAnalytics(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasInvalidDateRange = Boolean(
    reportFilters.startDate &&
      reportFilters.endDate &&
      reportFilters.startDate > reportFilters.endDate
  );

  useEffect(() => {
    if (section !== 'reports') return;
    if (hasInvalidDateRange) {
      setReportPreview(null);
      setLoadingPreview(false);
      return;
    }
    let active = true;
    setLoadingPreview(true);
    api
      .getReportPreview(reportFilters)
      .then((res) => {
        if (active) {
          setReportPreview({
            totalMatches: res.totalMatches,
            openCount: res.openCount,
            overdueCount: res.overdueCount,
            resolvedCount: res.resolvedCount,
          });
        }
      })
      .catch(() => {
        if (active) setReportPreview(null);
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });
    return () => {
      active = false;
    };
  }, [section, reportFilters, hasInvalidDateRange]);

  async function handleGenerateInsights() {
    setLoadingInsights(true);
    setError(null);
    try {
      const res = await api.generateAiInsights();
      setInsights(res.insights);
      pushToast(
        res.insights.status === 'COMPLETED'
          ? 'Operational insights synthesized from current college metrics.'
          : 'AI insights returned deterministic fallback notice.',
        res.insights.status === 'COMPLETED' ? 'success' : 'info'
      );
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to generate AI operational insights.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setLoadingInsights(false);
    }
  }

  async function handleExportCsv(filters: ReportFilterParams = {}) {
    setExportingCsv(true);
    try {
      await api.downloadCsvExport(filters);
      pushToast('Filtered CSV operations report downloaded.', 'success');
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'CSV export failed.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setExportingCsv(false);
    }
  }

  async function handleExportPdf(filters: ReportFilterParams = {}) {
    setExportingPdf(true);
    try {
      await api.downloadPdfExport(filters);
      pushToast('PDF operations report generated and downloaded.', 'success');
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'PDF export failed.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setExportingPdf(false);
    }
  }

  if (loading) {
    return <LoadingTableSkeleton rows={6} />;
  }

  if (!analytics) {
    return <InlineAlert tone="error" message={error || 'Analytics unavailable.'} />;
  }

  const maxMonthly = Math.max(
    1,
    ...analytics.monthlyTrends.map((m) => Math.max(m.reported, m.resolved))
  );
  const maxBuildingIssues = Math.max(
    1,
    ...analytics.buildingHotspots.map((b) => b.totalIssues)
  );
  const resolutionRate =
    analytics.totalIssues > 0
      ? Math.round((analytics.resolvedOrClosedIssues / analytics.totalIssues) * 100)
      : 0;

  function heatColor(level: string) {
    switch (level) {
      case 'CRITICAL':
        return 'bg-red-50 dark:bg-red-950/35 border-red-300 dark:border-red-900/60 text-red-950 dark:text-red-200';
      case 'HIGH':
        return 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-900/60 text-amber-950 dark:text-amber-200';
      case 'MODERATE':
        return 'bg-[#E8F5EE] dark:bg-[#087B50]/20 border-[#087B50]/35 dark:border-emerald-700/60 text-[#064E3B] dark:text-emerald-200';
      case 'LOW':
        return 'bg-[#F7F9F8] dark:bg-[#101815] border-[#DDE5E0] dark:border-[#26352E] text-[#17231D] dark:text-[#D5E1DA]';
      default:
        return 'bg-white dark:bg-[#18221D] border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]';
    }
  }

  const rq = analytics.resolutionQuality;

  return (
    <div className="space-y-6 cp-enter">
      {/* Header & Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
            Infrastructure Health Monitor &amp; Reports
          </h2>
          <p className="text-sm text-[#718078] dark:text-[#9EB0A6] mt-0.5">
            Live operational analytics computed from {analytics.totalIssues} stored records ·{' '}
            <span className="font-mono tabular-nums">{resolutionRate}%</span> resolution rate.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#EDF2EF] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg">
            <button
              type="button"
              onClick={() => setSection('health')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                section === 'health'
                  ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              Health &amp; Hotspots
            </button>
            <button
              type="button"
              onClick={() => setSection('quality')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                section === 'quality'
                  ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              Feedback &amp; Reopens
            </button>
            <button
              type="button"
              onClick={() => setSection('reports')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                section === 'reports'
                  ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              Advanced Reports
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => loadAnalytics(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] disabled:opacity-50 text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Total Issues</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
            {analytics.totalIssues}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Open Issues</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
            {analytics.openIssues}
          </span>
          <span className="text-xs font-mono text-red-700 dark:text-red-400 tabular-nums">
            {analytics.criticalOpenIssues} critical
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Overdue Rate</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-red-700 dark:text-red-400 tabular-nums">
            {analytics.overduePercentage}%
          </span>
          <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
            {analytics.overdueIssues} past SLA
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Avg Resolution</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
            {analytics.avgResolutionHours !== null ? `${analytics.avgResolutionHours}h` : '—'}
          </span>
          <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
            Med {analytics.medianResolutionHours !== null ? `${analytics.medianResolutionHours}h` : '—'}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Satisfaction</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
            {rq.averageRating !== null ? `${rq.averageRating}/5` : '—'}
          </span>
          <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
            {rq.totalRated} rating{rq.totalRated === 1 ? '' : 's'}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Reopen Rate</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {rq.reopenRate}%
          </span>
          <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
            {rq.reopenedIssueCount} reopened
          </span>
        </div>
      </div>

      {/* SECTION 1: INFRASTRUCTURE HEALTH & HOTSPOTS */}
      {section === 'health' && (
        <>
          {!analytics.hasEnoughData ? (
            <EmptyState
              title="Not enough records yet."
              description={`At least 3 stored issue records are needed to surface recurring trends and operational hotspots (currently ${analytics.totalIssues}).`}
            />
          ) : (
            <>
              {/* Building-Level Hotspot Matrix & Visual Comparison */}
              <section className={`${CARD_CLASS} p-6 space-y-5`}>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#DDE5E0] dark:border-[#26352E]">
                  <div>
                    <h3 className="text-base font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                      <span>Building Infrastructure Health &amp; Hotspot Map</span>
                    </h3>
                    <p className="text-xs text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                      Real-time building stress indicators computed from open backlog, critical faults, and SLA breaches.
                    </p>
                  </div>
                  <div className="text-xs text-[#718078] dark:text-[#9EB0A6] flex items-center gap-3">
                    <span className="font-semibold text-red-700 dark:text-red-400">Critical</span>
                    <span>·</span>
                    <span className="font-semibold text-amber-700 dark:text-amber-400">High</span>
                    <span>·</span>
                    <span className="font-semibold text-[#087B50] dark:text-emerald-400">Moderate</span>
                    <span>·</span>
                    <span>Healthy</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {analytics.buildingHotspots.map((b) => {
                    const loadPct = Math.round((b.totalIssues / maxBuildingIssues) * 100);
                    return (
                      <div key={b.buildingId} className={`border rounded-xl p-4 flex flex-col justify-between ${heatColor(b.heatLevel)}`}>
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="text-sm font-semibold">{b.buildingName}</h4>
                            <span className="text-[11px] font-mono font-bold">{b.healthStatus}</span>
                          </div>
                          <p className="text-xs opacity-80 mt-0.5">{b.locationDetails || 'Campus building'}</p>
                        </div>

                        <div className="mt-3 space-y-2.5">
                          <div className="h-1.5 rounded-full bg-current/15 overflow-hidden">
                            <div className="h-full bg-current rounded-full" style={{ width: `${loadPct}%` }} />
                          </div>
                          <div className="pt-2 border-t border-current/15 grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                            <div>
                              <span className="block opacity-75 font-sans">Open</span>
                              <span className="font-semibold">{b.openIssues}/{b.totalIssues}</span>
                            </div>
                            <div>
                              <span className="block opacity-75 font-sans">Overdue</span>
                              <span className="font-semibold">{b.overdueIssues}</span>
                            </div>
                            <div>
                              <span className="block opacity-75 font-sans">Avg Fix</span>
                              <span className="font-semibold">
                                {b.avgResolutionHours !== null ? `${b.avgResolutionHours}h` : '—'}
                              </span>
                            </div>
                          </div>
                          <p className="text-xs opacity-85">
                            Top Category: {b.topCategory ? formatCategory(b.topCategory) : 'None'}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Overdue Complaints Actionable Table */}
              <section className={`${CARD_CLASS} p-6`}>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" aria-hidden="true" />
                    <span>Overdue Complaints Past SLA ({analytics.overdueIssueList.length})</span>
                  </h3>
                  <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6]">
                    Sorted by longest SLA breach
                  </span>
                </div>
                {analytics.overdueIssueList.length === 0 ? (
                  <p className="text-xs text-[#087B50] dark:text-emerald-400 font-medium">
                    All open campus complaints are currently within their SLA targets.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                        <tr>
                          <th className="py-2 pr-3 font-medium">Issue</th>
                          <th className="py-2 pr-3 font-medium">Building</th>
                          <th className="py-2 pr-3 font-medium">Priority</th>
                          <th className="py-2 pr-3 font-medium">Status</th>
                          <th className="py-2 pr-3 font-medium">Assignee</th>
                          <th className="py-2 pr-3 font-medium text-right">Overdue By</th>
                          {onOpenIssue && <th className="py-2 font-medium text-right">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                        {analytics.overdueIssueList.map((o) => (
                          <tr key={o.issueId}>
                            <td className="py-2.5 pr-3">
                              <span className="font-mono text-[#718078] dark:text-[#9EB0A6] mr-1.5">
                                {o.issueId}
                              </span>
                              <span className="font-medium text-[#17231D] dark:text-[#F0F5F2]">
                                {o.title}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 text-[#4B5B53] dark:text-[#A8B9B0]">
                              {o.buildingName}
                            </td>
                            <td className="py-2.5 pr-3">
                              <PriorityText priority={o.priority} />
                            </td>
                            <td className="py-2.5 pr-3">
                              <StatusText status={o.status} isOverdue />
                            </td>
                            <td className="py-2.5 pr-3 text-[#4B5B53] dark:text-[#A8B9B0]">
                              {o.assignedToName || o.assignedDepartmentName || 'Unassigned'}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-red-700 dark:text-red-400">
                              {o.hoursOverdue}h
                            </td>
                            {onOpenIssue && (
                              <td className="py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => onOpenIssue(o.issueId)}
                                  className="inline-flex items-center gap-1 text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                                >
                                  <span>Inspect</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Recurring Patterns & Department Workload */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <section className={`${CARD_CLASS} p-6`}>
                  <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3">
                    Recurring Infrastructure Problems (2+ Reports)
                  </h3>
                  {analytics.recurringPatterns.length === 0 ? (
                    <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                      No repeated building/category clusters recorded yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                          <tr>
                            <th className="py-2 font-medium">Building</th>
                            <th className="py-2 font-medium">Category</th>
                            <th className="py-2 font-medium text-right">Total</th>
                            <th className="py-2 font-medium text-right">Open</th>
                            {onScheduleFromPattern && (
                              <th className="py-2 font-medium text-right">Preventive</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                          {analytics.recurringPatterns.map((p) => (
                            <tr key={`${p.buildingId}-${p.category}`}>
                              <td className="py-2.5 font-medium text-[#17231D] dark:text-[#F0F5F2]">
                                {p.buildingName}
                              </td>
                              <td className="py-2.5 text-[#4B5B53] dark:text-[#A8B9B0]">
                                {formatCategory(p.category)}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                                {p.count}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                {p.openCount}
                              </td>
                              {onScheduleFromPattern && (
                                <td className="py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onScheduleFromPattern({
                                        buildingId: p.buildingId,
                                        buildingName: p.buildingName,
                                        category: p.category,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                                  >
                                    <CalendarPlus className="w-3 h-3" aria-hidden="true" />
                                    <span>Schedule</span>
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className={`${CARD_CLASS} p-6`}>
                  <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3">
                    Department Workload &amp; Performance
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                        <tr>
                          <th className="py-2 font-medium">Department</th>
                          <th className="py-2 font-medium text-right">Assigned</th>
                          <th className="py-2 font-medium text-right">Open</th>
                          <th className="py-2 font-medium text-right">Overdue</th>
                          <th className="py-2 font-medium text-right">Avg Fix</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                        {analytics.departmentWorkload.map((d) => (
                          <tr key={d.departmentId}>
                            <td className="py-2.5 font-medium text-[#17231D] dark:text-[#F0F5F2]">
                              {d.departmentName}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-[#17231D] dark:text-[#D5E1DA]">
                              {d.assignedCount}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                              {d.openCount}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                              {d.overdueCount}
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-[#087B50] dark:text-emerald-400">
                              {d.avgResolutionHours !== null ? `${d.avgResolutionHours}h` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              {/* Categories, Pending Age, and Historical Monthly Trends */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <section className={`${CARD_CLASS} p-6`}>
                  <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3">
                    Common Issue Categories
                  </h3>
                  <ul className="space-y-2.5 text-xs">
                    {analytics.byCategory.map((c) => {
                      const pct = Math.round((c.count / Math.max(1, analytics.totalIssues)) * 100);
                      return (
                        <li key={c.category}>
                          <div className="flex justify-between text-[#4B5B53] dark:text-[#A8B9B0] mb-1">
                            <span>{formatCategory(c.category)}</span>
                            <span className="font-mono tabular-nums text-[#17231D] dark:text-[#F0F5F2]">
                              {c.count} ({c.openCount} open)
                            </span>
                          </div>
                          <div className="h-1.5 bg-[#EDF2EF] dark:bg-[#24332C] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#087B50] dark:bg-emerald-500 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>

                <section className={`${CARD_CLASS} p-6`}>
                  <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3">
                    Pending Issue Age
                  </h3>
                  <ul className="space-y-3 text-xs">
                    {analytics.pendingAgeBuckets.map((b) => (
                      <li
                        key={b.bucket}
                        className="flex items-center justify-between border-b border-[#EDF2EF] dark:border-[#24332C] pb-2 last:border-0"
                      >
                        <span className="text-[#4B5B53] dark:text-[#A8B9B0]">{b.bucket}</span>
                        <span className="font-mono tabular-nums font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                          {b.count}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>

                <section className={`${CARD_CLASS} p-6`}>
                  <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3 inline-flex items-center gap-1.5">
                    <BarChart3 className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                    <span>Historical Monthly Trends</span>
                  </h3>
                  <div className="space-y-3 text-xs">
                    {analytics.monthlyTrends.map((m) => (
                      <div key={m.month} className="space-y-1">
                        <div className="flex justify-between font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
                          <span>{m.month}</span>
                          <span>
                            {m.reported} reported · {m.resolved} resolved
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="h-2 bg-[#EDF2EF] dark:bg-[#24332C] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#4B5B53] dark:bg-[#9EB0A6] rounded-full"
                              style={{ width: `${Math.round((m.reported / maxMonthly) * 100)}%` }}
                            />
                          </div>
                          <div className="h-2 bg-[#EDF2EF] dark:bg-[#24332C] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#087B50] dark:bg-emerald-400 rounded-full"
                              style={{ width: `${Math.round((m.resolved / maxMonthly) * 100)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              {/* Grounded AI Operational Insights */}
              <section className={`${CARD_CLASS} p-6`}>
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#DDE5E0] dark:border-[#26352E]">
                  <div>
                    <h3 className="text-base font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                      <span>Gemini AI Administrative Insights</span>
                    </h3>
                    <p className="text-xs text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                      Grounded strictly in aggregated, PII-free college metrics ({analytics.totalIssues} records).
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingInsights}
                    onClick={handleGenerateInsights}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg whitespace-nowrap transition-colors"
                  >
                    {loadingInsights && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                    <span>{loadingInsights ? 'Synthesizing Insights...' : 'Generate AI Insights'}</span>
                  </button>
                </div>

                {!insights ? (
                  <p className="mt-4 text-sm text-[#4B5B53] dark:text-[#A8B9B0]">
                    Click &quot;Generate AI Insights&quot; to summarize recurring infrastructure failures, backlog bottlenecks, and preventive maintenance actions using current aggregated metrics.
                  </p>
                ) : insights.status !== 'COMPLETED' ? (
                  <div className="mt-4">
                    <InlineAlert tone="warning" message={insights.summary} />
                  </div>
                ) : (
                  <div className="mt-4 space-y-5">
                    <div className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6]">
                      Model: {insights.modelUsed} · Grounded on {insights.recordCount} records · Generated{' '}
                      {formatDateTime(insights.generatedAt)}
                    </div>
                    <p className="text-sm text-[#17231D] dark:text-[#E2ECE6] leading-relaxed">
                      {insights.summary}
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-sm">
                      <div>
                        <h4 className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-2">
                          Important Recurring Problems
                        </h4>
                        <ul className="list-disc pl-5 space-y-1 text-[#4B5B53] dark:text-[#A8B9B0] text-xs">
                          {insights.recurringProblems.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-2">
                          Backlog Observations
                        </h4>
                        <ul className="list-disc pl-5 space-y-1 text-[#4B5B53] dark:text-[#A8B9B0] text-xs">
                          {insights.backlogObservations.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-2">
                          Departments Needing Attention
                        </h4>
                        <ul className="list-disc pl-5 space-y-1 text-[#4B5B53] dark:text-[#A8B9B0] text-xs">
                          {insights.departmentsNeedingAttention.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-2">
                          Suggested Preventive Actions
                        </h4>
                        <ul className="list-disc pl-5 space-y-1 text-[#4B5B53] dark:text-[#A8B9B0] text-xs">
                          {insights.preventiveActions.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}

      {/* SECTION 2: RESOLUTION FEEDBACK & REOPENED ISSUE ANALYTICS */}
      {section === 'quality' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Star Distribution */}
            <section className={`${CARD_CLASS} p-6 space-y-4`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                  <Star className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                  <span>Student &amp; Reporter Satisfaction Breakdown</span>
                </h3>
                <span className="font-mono text-xs font-semibold text-[#087B50] dark:text-emerald-400 tabular-nums">
                  {rq.averageRating !== null ? `Avg ${rq.averageRating} / 5.0` : 'No ratings yet'}
                </span>
              </div>

              {rq.totalRated === 0 ? (
                <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                  No resolution ratings submitted yet. Reporters can rate repairs when confirming closure.
                </p>
              ) : (
                <ul className="space-y-2.5 text-xs">
                  {rq.ratingDistribution.map((row) => {
                    const pct = Math.round((row.count / Math.max(1, rq.totalRated)) * 100);
                    return (
                      <li key={row.rating} className="flex items-center gap-3">
                        <span className="w-12 font-mono font-semibold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                          {row.rating} ★
                        </span>
                        <div className="flex-1 h-2 bg-[#EDF2EF] dark:bg-[#24332C] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#087B50] dark:bg-emerald-400 rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="w-16 text-right font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
                          {row.count} ({pct}%)
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Reopened Issue Summary */}
            <section className={`${CARD_CLASS} p-6 space-y-4`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <span>Reopened Issue Tracking</span>
                </h3>
                <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                  {rq.reopenRate}% reopen rate ({rq.totalReopenEvents} events)
                </span>
              </div>

              {rq.reopenedIssues.length === 0 ? (
                <p className="text-xs text-[#087B50] dark:text-emerald-400">
                  No resolved complaints have been reopened at this college.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                      <tr>
                        <th className="py-2 pr-2 font-medium">Issue</th>
                        <th className="py-2 pr-2 font-medium">Building</th>
                        <th className="py-2 pr-2 font-medium text-right">Reopens</th>
                        {onOpenIssue && <th className="py-2 font-medium text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                      {rq.reopenedIssues.map((item) => (
                        <tr key={item.issueId}>
                          <td className="py-2.5 pr-2">
                            <span className="font-mono text-[#718078] dark:text-[#9EB0A6] mr-1">
                              {item.issueId}
                            </span>
                            <span className="font-medium text-[#17231D] dark:text-[#F0F5F2]">
                              {item.title}
                            </span>
                          </td>
                          <td className="py-2.5 pr-2 text-[#4B5B53] dark:text-[#A8B9B0]">
                            {item.buildingName}
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                            {item.reopenCount}x
                          </td>
                          {onOpenIssue && (
                            <td className="py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => onOpenIssue(item.issueId)}
                                className="text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                              >
                                Open
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* Recent Written Feedback */}
          <section className={`${CARD_CLASS} p-6`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3">
              Recent Resolution Feedback ({rq.recentFeedback.length})
            </h3>
            {rq.recentFeedback.length === 0 ? (
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                No feedback entries recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                {rq.recentFeedback.map((fb) => (
                  <div
                    key={fb.issueId}
                    className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#087B50] dark:text-emerald-400">
                          {fb.rating} / 5 ★
                        </span>
                        <span className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                          {fb.title}
                        </span>
                        <span className="text-[#718078] dark:text-[#9EB0A6]">
                          · {fb.buildingName} · {formatCategory(fb.category)}
                        </span>
                      </div>
                      {fb.comment ? (
                        <p className="text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                          &ldquo;{fb.comment}&rdquo;
                        </p>
                      ) : (
                        <p className="text-[#718078] dark:text-[#8E9F96] italic">
                          No written comment included.
                        </p>
                      )}
                      <p className="font-mono text-[11px] text-[#718078] dark:text-[#8E9F96] tabular-nums">
                        {fb.issueId} · {formatDateTime(fb.updatedAt)}
                      </p>
                    </div>
                    {onOpenIssue && (
                      <button
                        type="button"
                        onClick={() => onOpenIssue(fb.issueId)}
                        className="text-[#087B50] dark:text-emerald-400 hover:underline font-semibold shrink-0"
                      >
                        View Issue
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SECTION 3: ADVANCED REPORTING (FILTERED CSV + PDF EXPORTS) */}
      {section === 'reports' && (
        <section className={`${CARD_CLASS} p-6 space-y-5`}>
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#DDE5E0] dark:border-[#26352E]">
            <div>
              <h3 className="text-base font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                <Filter className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                <span>Advanced Filtered Operations Reports (CSV &amp; PDF)</span>
              </h3>
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                Authorized college administrators only. Apply date, department, building, status, category, or priority filters before exporting.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setReportFilters({
                  startDate: '',
                  endDate: '',
                  departmentId: 'ALL',
                  buildingId: 'ALL',
                  status: 'ALL',
                  category: 'ALL',
                  priority: 'ALL',
                })
              }
              className="text-xs font-semibold text-[#087B50] dark:text-emerald-400 hover:underline"
            >
              Reset Filters
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                Start Date
              </label>
              <input
                type="date"
                value={reportFilters.startDate || ''}
                onChange={(e) =>
                  setReportFilters((prev) => ({ ...prev, startDate: e.target.value }))
                }
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                End Date
              </label>
              <input
                type="date"
                value={reportFilters.endDate || ''}
                onChange={(e) =>
                  setReportFilters((prev) => ({ ...prev, endDate: e.target.value }))
                }
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                Building
              </label>
              <select
                value={reportFilters.buildingId || 'ALL'}
                onChange={(e) =>
                  setReportFilters((prev) => ({ ...prev, buildingId: e.target.value }))
                }
                className={INPUT_CLASS}
              >
                <option value="ALL">All Buildings</option>
                {buildings.map((b) => (
                  <option key={b.buildingId} value={b.buildingId}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                Department
              </label>
              <select
                value={reportFilters.departmentId || 'ALL'}
                onChange={(e) =>
                  setReportFilters((prev) => ({ ...prev, departmentId: e.target.value }))
                }
                className={INPUT_CLASS}
              >
                <option value="ALL">All Departments</option>
                {departments.map((d) => (
                  <option key={d.departmentId} value={d.departmentId}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                Status
              </label>
              <select
                value={reportFilters.status || 'ALL'}
                onChange={(e) =>
                  setReportFilters((prev) => ({ ...prev, status: e.target.value }))
                }
                className={INPUT_CLASS}
              >
                <option value="ALL">All Statuses</option>
                {Object.entries(ISSUE_STATUS_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                Category
              </label>
              <select
                value={reportFilters.category || 'ALL'}
                onChange={(e) =>
                  setReportFilters((prev) => ({ ...prev, category: e.target.value }))
                }
                className={INPUT_CLASS}
              >
                <option value="ALL">All Categories</option>
                {ISSUE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                Priority
              </label>
              <select
                value={reportFilters.priority || 'ALL'}
                onChange={(e) =>
                  setReportFilters((prev) => ({ ...prev, priority: e.target.value }))
                }
                className={INPUT_CLASS}
              >
                <option value="ALL">All Priorities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
            </div>
          </div>

          {hasInvalidDateRange && (
            <InlineAlert
              tone="warning"
              message="Start Date must be on or before End Date. Adjust the date filter to preview and export reports."
            />
          )}

          {/* Matching Records Summary */}
          <div className="p-4 rounded-xl border border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#101815] flex flex-wrap items-center justify-between gap-4">
            {loadingPreview ? (
              <div className="inline-flex items-center gap-2 text-xs text-[#718078] dark:text-[#9EB0A6]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087B50]" aria-hidden="true" />
                <span>Calculating filtered records...</span>
              </div>
            ) : reportPreview ? (
              <div className="flex flex-wrap items-center gap-5 text-xs">
                <div>
                  <span className="text-[#718078] dark:text-[#9EB0A6] block">Matching Records</span>
                  <span className="font-mono text-base font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                    {reportPreview.totalMatches}
                  </span>
                </div>
                <div>
                  <span className="text-[#718078] dark:text-[#9EB0A6] block">Open</span>
                  <span className="font-mono text-base font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                    {reportPreview.openCount}
                  </span>
                </div>
                <div>
                  <span className="text-[#718078] dark:text-[#9EB0A6] block">Overdue</span>
                  <span className="font-mono text-base font-bold text-red-700 dark:text-red-400 tabular-nums">
                    {reportPreview.overdueCount}
                  </span>
                </div>
                <div>
                  <span className="text-[#718078] dark:text-[#9EB0A6] block">Resolved / Closed</span>
                  <span className="font-mono text-base font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
                    {reportPreview.resolvedCount}
                  </span>
                </div>
              </div>
            ) : (
              <span className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                {hasInvalidDateRange
                  ? 'Fix the date range above to calculate matching records.'
                  : 'Select filters to preview matching records.'}
              </span>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={exportingCsv || hasInvalidDateRange}
                onClick={() => handleExportCsv(reportFilters)}
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] disabled:opacity-50 text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg transition-colors"
              >
                {exportingCsv ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                )}
                <span>{exportingCsv ? 'Exporting CSV...' : 'Export Filtered CSV'}</span>
              </button>

              <button
                type="button"
                disabled={exportingPdf || hasInvalidDateRange}
                onClick={() => handleExportPdf(reportFilters)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{exportingPdf ? 'Generating PDF...' : 'Export Filtered PDF'}</span>
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
