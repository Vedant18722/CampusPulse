import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  ISSUE_CATEGORIES,
  type Building,
  type College,
  type Department,
  type IssueCategory,
  type PreventiveFrequency,
  type PreventiveRecommendation,
  type PreventiveSchedule,
  type PublicUser,
} from '../shared/types';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import {
  ConfirmDialog,
  EmptyState,
  formatCategory,
  formatDateTime,
  InlineAlert,
  LoadingTableSkeleton,
} from './UiPrimitives';

interface PreventiveMaintenanceViewProps {
  currentUser: PublicUser;
  college: College | null;
  buildings: Building[];
  departments: Department[];
  technicians: PublicUser[];
  prefillPattern?: { buildingId: string; category: IssueCategory; buildingName: string } | null;
  onClearPrefill?: () => void;
  onNotificationsChanged?: () => void;
}

const CARD_CLASS =
  'bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl';

const INPUT_CLASS =
  'w-full px-3 py-2 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#8E9F96] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50] transition-colors';

const FREQUENCY_LABELS: Record<PreventiveFrequency, string> = {
  ONCE: 'One-Time',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  QUARTERLY: 'Quarterly',
};

function defaultDueDate(daysAhead = 7): string {
  return new Date(Date.now() + daysAhead * 24 * 3600 * 1000).toISOString().slice(0, 10);
}

export function PreventiveMaintenanceView({
  currentUser,
  college,
  buildings,
  departments,
  technicians,
  prefillPattern,
  onClearPrefill,
  onNotificationsChanged,
}: PreventiveMaintenanceViewProps) {
  const { pushToast } = useToast();
  const isAdmin = currentUser.role === 'COLLEGE_ADMIN';

  const [schedules, setSchedules] = useState<PreventiveSchedule[]>([]);
  const [recommendations, setRecommendations] = useState<PreventiveRecommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'OVERDUE' | 'COMPLETED'>('ALL');
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [buildingId, setBuildingId] = useState(buildings[0]?.buildingId || '');
  const [departmentId, setDepartmentId] = useState('');
  const [category, setCategory] = useState<IssueCategory>('HVAC');
  const [assignedTo, setAssignedTo] = useState('');
  const [frequency, setFrequency] = useState<PreventiveFrequency>('MONTHLY');
  const [dueDate, setDueDate] = useState(defaultDueDate(7));

  // Complete inspection inline form state
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [completionNotes, setCompletionNotes] = useState('');

  // Inline reassignment state for admins
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [editDueDate, setEditDueDate] = useState('');
  const [editAssignedTo, setEditAssignedTo] = useState('');
  const [editFrequency, setEditFrequency] = useState<PreventiveFrequency>('MONTHLY');

  // Delete confirmation
  const [pendingDelete, setPendingDelete] = useState<PreventiveSchedule | null>(null);

  const categoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of college?.details?.categories || []) {
      map.set(c.code, c.label);
    }
    return map;
  }, [college]);

  function getCategoryLabel(code: string) {
    return categoryLabelMap.get(code) || formatCategory(code);
  }

  async function loadSchedules(silent = false) {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPreventiveSchedules();
      setSchedules(res.schedules);
      setRecommendations(res.recommendations);
      if (!silent) {
        pushToast('Preventive maintenance schedules refreshed.', 'info');
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Unable to load preventive maintenance schedules.');
      setError(msg);
      if (!silent) pushToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSchedules(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.userId]);

  useEffect(() => {
    if (!buildingId && buildings.length > 0) {
      setBuildingId(buildings[0].buildingId);
    }
  }, [buildings, buildingId]);

  useEffect(() => {
    if (prefillPattern && isAdmin) {
      setShowCreateForm(true);
      setBuildingId(prefillPattern.buildingId);
      setCategory(prefillPattern.category);
      setTitle(
        `Preventive ${getCategoryLabel(prefillPattern.category)} Inspection — ${prefillPattern.buildingName}`
      );
      setDescription(
        `Scheduled preventive inspection addressing recurring ${getCategoryLabel(prefillPattern.category).toLowerCase()} issues in ${prefillPattern.buildingName}.`
      );
      setFrequency('MONTHLY');
      setDueDate(defaultDueDate(7));
      onClearPrefill?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillPattern, isAdmin]);

  function startFromRecommendation(rec: PreventiveRecommendation) {
    setShowCreateForm(true);
    setBuildingId(rec.buildingId);
    setCategory(rec.category);
    setTitle(`Preventive ${getCategoryLabel(rec.category)} Inspection — ${rec.buildingName}`);
    setDescription(
      `Preventive check triggered by ${rec.issueCount} recurring ${getCategoryLabel(rec.category).toLowerCase()} issues (${rec.openCount} currently open) in ${rec.buildingName}.`
    );
    setFrequency('MONTHLY');
    setDueDate(defaultDueDate(7));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !buildingId || !dueDate) return;
    setBusy(true);
    setError(null);
    try {
      await api.createPreventiveSchedule({
        title: title.trim(),
        description: description.trim(),
        buildingId,
        departmentId: departmentId || null,
        category,
        assignedTo: assignedTo || null,
        frequency,
        dueDate,
      });
      pushToast('Preventive maintenance inspection scheduled.', 'success');
      setTitle('');
      setDescription('');
      setAssignedTo('');
      setDepartmentId('');
      setDueDate(defaultDueDate(7));
      setShowCreateForm(false);
      await loadSchedules(true);
      onNotificationsChanged?.();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to create inspection schedule.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleComplete(scheduleId: string) {
    if (completionNotes.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.completePreventiveSchedule(scheduleId, completionNotes.trim());
      pushToast(
        res.nextCycleScheduled
          ? `Inspection logged — next recurring cycle scheduled for ${res.schedule.dueDate}.`
          : 'Inspection marked completed.',
        'success'
      );
      setCompletingId(null);
      setCompletionNotes('');
      await loadSchedules(true);
      onNotificationsChanged?.();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to record inspection completion.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(scheduleId: string) {
    setBusy(true);
    setError(null);
    try {
      await api.updatePreventiveSchedule(scheduleId, {
        dueDate: editDueDate,
        assignedTo: editAssignedTo || null,
        frequency: editFrequency,
      });
      pushToast('Inspection schedule updated.', 'success');
      setEditingScheduleId(null);
      await loadSchedules(true);
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update schedule.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!pendingDelete) return;
    setBusy(true);
    setError(null);
    try {
      await api.deletePreventiveSchedule(pendingDelete.scheduleId);
      pushToast('Preventive schedule removed.', 'info');
      setPendingDelete(null);
      await loadSchedules(true);
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to delete schedule.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSendReminders() {
    setSendingReminders(true);
    setError(null);
    try {
      const res = await api.sendPreventiveReminders();
      pushToast(
        res.remindersSent > 0
          ? `Sent ${res.remindersSent} preventive maintenance reminder notification(s).`
          : 'All due or overdue schedules already received reminders within the last 24 hours.',
        res.remindersSent > 0 ? 'success' : 'info'
      );
      await loadSchedules(true);
      onNotificationsChanged?.();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to send reminders.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setSendingReminders(false);
    }
  }

  const metrics = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const in7Days = defaultDueDate(7);
    const overdue = schedules.filter((s) => s.status === 'OVERDUE').length;
    const dueSoon = schedules.filter(
      (s) => s.status !== 'COMPLETED' && s.dueDate >= today && s.dueDate <= in7Days
    ).length;
    const completedCycles = schedules.reduce((acc, s) => acc + s.completionCount, 0);
    return {
      total: schedules.length,
      overdue,
      dueSoon,
      completedCycles,
    };
  }, [schedules]);

  const filteredSchedules = useMemo(() => {
    return schedules.filter((s) => {
      if (statusFilter === 'OVERDUE') return s.status === 'OVERDUE';
      if (statusFilter === 'COMPLETED') return s.status === 'COMPLETED';
      if (statusFilter === 'OPEN') return s.status !== 'COMPLETED';
      return true;
    });
  }, [schedules, statusFilter]);

  if (loading) {
    return <LoadingTableSkeleton rows={5} />;
  }

  return (
    <div className="space-y-6 cp-enter">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
            Preventive Maintenance Scheduler
          </h2>
          <p className="text-sm text-[#718078] dark:text-[#9EB0A6] mt-0.5">
            {isAdmin
              ? 'Schedule recurring campus inspections, assign technicians, trigger due reminders, and prevent repeat failures.'
              : 'View your assigned preventive inspections and log completion notes as work is verified.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => loadSchedules(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] disabled:opacity-50 text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                disabled={sendingReminders}
                onClick={handleSendReminders}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] disabled:opacity-50 text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg transition-colors"
              >
                {sendingReminders ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <BellRing className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                )}
                <span>Send Due Reminders</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCreateForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#087B50] hover:bg-[#064E3B] text-white text-xs font-semibold rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showCreateForm ? 'Close Form' : 'New Schedule'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Active Schedules</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
            {metrics.total}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Overdue Inspections</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-red-700 dark:text-red-400 tabular-nums">
            {metrics.overdue}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Due Within 7 Days</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {metrics.dueSoon}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Logged Completions</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#087B50] dark:text-emerald-400 tabular-nums">
            {metrics.completedCycles}
          </span>
        </div>
      </div>

      {/* Create Schedule Form (Admin only) */}
      {isAdmin && showCreateForm && (
        <section className={`${CARD_CLASS} p-6`}>
          <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-4 inline-flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
            <span>Create Preventive Inspection Schedule</span>
          </h3>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  Inspection Title <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Monthly Chiller & HVAC Filter Inspection"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  Building <span className="text-red-600">*</span>
                </label>
                <select
                  value={buildingId}
                  onChange={(e) => setBuildingId(e.target.value)}
                  required
                  className={INPUT_CLASS}
                >
                  {buildings.map((b) => (
                    <option key={b.buildingId} value={b.buildingId}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as IssueCategory)}
                  className={INPUT_CLASS}
                >
                  {ISSUE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {getCategoryLabel(c.value)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  Department
                </label>
                <select
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="">Auto from technician / None</option>
                  {departments.map((d) => (
                    <option key={d.departmentId} value={d.departmentId}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                  Assigned Staff
                </label>
                <select
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="">Unassigned</option>
                  {technicians.map((t) => (
                    <option key={t.userId} value={t.userId}>
                      {t.name} {t.departmentName ? `(${t.departmentName})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                    Recurrence
                  </label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as PreventiveFrequency)}
                    className={INPUT_CLASS}
                  >
                    <option value="ONCE">One-Time</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1">
                Inspection Checklist &amp; Scope
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Outline safety checks, filter/part inspection items, or calibration measurements..."
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-3.5 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] rounded-lg text-xs font-semibold text-[#4B5B53] dark:text-[#A8B9B0]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || title.trim().length < 4}
                className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {busy ? 'Saving...' : 'Create Inspection Schedule'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Recurring Infrastructure Recommendations */}
      {isAdmin && recommendations.length > 0 && (
        <section className={`${CARD_CLASS} p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Recurring Problem Recommendations</span>
            </h3>
            <span className="text-xs text-[#718078] dark:text-[#9EB0A6]">
              Detected from repeated building + category complaints
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {recommendations.map((rec) => (
              <div
                key={`${rec.buildingId}-${rec.category}`}
                className="p-3.5 rounded-lg border border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#101815] flex flex-col justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                    {rec.buildingName} · {getCategoryLabel(rec.category)}
                  </p>
                  <p className="text-xs text-[#718078] dark:text-[#9EB0A6] mt-0.5 font-mono tabular-nums">
                    {rec.issueCount} total reports · {rec.openCount} currently open
                  </p>
                </div>
                {rec.hasActiveSchedule ? (
                  <span className="text-xs font-semibold text-[#087B50] dark:text-emerald-400 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Covered by active schedule</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => startFromRecommendation(rec)}
                    className="self-start inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#17231D] hover:bg-[#064E3B] dark:bg-[#087B50] dark:hover:bg-[#064E3B] text-white text-xs font-semibold rounded-md transition-colors"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                    <span>Schedule Inspection</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Schedules List */}
      <section className={`${CARD_CLASS} overflow-hidden`}>
        <div className="px-5 py-3.5 border-b border-[#DDE5E0] dark:border-[#26352E] flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
            <span>Inspection Schedules ({filteredSchedules.length})</span>
          </h3>
          <div className="flex items-center gap-1 p-0.5 bg-[#EDF2EF] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg">
            {(
              [
                { id: 'ALL', label: 'All' },
                { id: 'OPEN', label: 'Upcoming' },
                { id: 'OVERDUE', label: 'Overdue' },
                { id: 'COMPLETED', label: 'Completed' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                    : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredSchedules.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No preventive schedules found."
              description={
                isAdmin
                  ? 'Create an inspection schedule above or convert a recurring campus hotspot into a monthly check.'
                  : 'No preventive maintenance inspections are currently assigned to you.'
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
            {filteredSchedules.map((sched) => {
              const isCompleting = completingId === sched.scheduleId;
              const isEditing = editingScheduleId === sched.scheduleId;
              return (
                <div key={sched.scheduleId} className="p-5 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-[#718078] dark:text-[#9EB0A6]">
                          {sched.scheduleId}
                        </span>
                        <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            sched.status === 'OVERDUE'
                              ? 'text-red-700 dark:text-red-400'
                              : sched.status === 'COMPLETED'
                              ? 'text-[#087B50] dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {sched.status === 'OVERDUE'
                            ? 'Overdue'
                            : sched.status === 'COMPLETED'
                            ? 'Completed'
                            : 'Scheduled'}
                        </span>
                        <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">·</span>
                        <span className="text-[#4B5B53] dark:text-[#A8B9B0]">
                          {FREQUENCY_LABELS[sched.frequency]}
                        </span>
                        <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[#17231D] dark:text-[#F0F5F2] font-semibold">
                          Due {sched.dueDate}
                        </span>
                      </div>

                      <h4 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        {sched.title}
                      </h4>
                      <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                        {sched.buildingName} · {getCategoryLabel(sched.category)}
                        {sched.departmentName ? ` · ${sched.departmentName}` : ''}
                        {' · '}Assigned to:{' '}
                        <span className="text-[#17231D] dark:text-[#D5E1DA] font-medium">
                          {sched.assignedToName || 'Unassigned'}
                        </span>
                      </p>
                      {sched.description && (
                        <p className="text-xs text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                          {sched.description}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[#718078] dark:text-[#8E9F96] tabular-nums pt-0.5">
                        <span>Completions: {sched.completionCount}</span>
                        {sched.lastCompletedAt && (
                          <span>Last completed: {formatDateTime(sched.lastCompletedAt)}</span>
                        )}
                        {sched.reminderSentAt && (
                          <span>Last reminder: {formatDateTime(sched.reminderSentAt)}</span>
                        )}
                      </div>
                      {sched.completionNotes && (
                        <p className="text-xs text-[#064E3B] dark:text-emerald-300 bg-[#E8F5EE]/50 dark:bg-[#087B50]/10 px-3 py-1.5 rounded-lg">
                          Latest completion note: {sched.completionNotes}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {sched.status !== 'COMPLETED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setCompletingId(isCompleting ? null : sched.scheduleId);
                            setCompletionNotes('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Log Completion</span>
                        </button>
                      )}

                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (isEditing) {
                                setEditingScheduleId(null);
                              } else {
                                setEditingScheduleId(sched.scheduleId);
                                setEditDueDate(sched.dueDate);
                                setEditAssignedTo(sched.assignedTo || '');
                                setEditFrequency(sched.frequency);
                              }
                            }}
                            className="px-3 py-1.5 border border-[#CBD6D0] dark:border-[#2C3E35] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg transition-colors"
                          >
                            {isEditing ? 'Cancel' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPendingDelete(sched)}
                            aria-label={`Delete schedule ${sched.title}`}
                            className="p-1.5 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline Completion Box */}
                  {isCompleting && (
                    <div className="p-3.5 rounded-lg border border-[#087B50]/35 bg-[#F7F9F8] dark:bg-[#101815] space-y-2.5">
                      <label className="block text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        Inspection Verification Notes{' '}
                        {sched.frequency !== 'ONCE' && (
                          <span className="font-normal text-[#718078] dark:text-[#9EB0A6]">
                            (completing automatically schedules the next {sched.frequency.toLowerCase()} cycle)
                          </span>
                        )}
                      </label>
                      <textarea
                        rows={2}
                        value={completionNotes}
                        onChange={(e) => setCompletionNotes(e.target.value)}
                        placeholder="Record readings, parts replaced, or inspection findings (min 3 chars)..."
                        className={INPUT_CLASS}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-[#718078] dark:text-[#9EB0A6]">
                          {completionNotes.trim().length < 3
                            ? `Enter at least ${3 - completionNotes.trim().length} more character(s) to confirm completion.`
                            : 'Ready to log verified inspection.'}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setCompletingId(null)}
                            className="px-3 py-1.5 text-xs font-medium text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busy || completionNotes.trim().length < 3}
                            onClick={() => handleComplete(sched.scheduleId)}
                            className="px-3.5 py-1.5 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
                          >
                            {busy ? 'Saving...' : 'Confirm Completion'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Inline Edit Box (Admin) */}
                  {isAdmin && isEditing && (
                    <div className="p-3.5 rounded-lg border border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#101815] grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                      <div>
                        <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                          Due Date
                        </label>
                        <input
                          type="date"
                          value={editDueDate}
                          onChange={(e) => setEditDueDate(e.target.value)}
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                          Assigned Technician
                        </label>
                        <select
                          value={editAssignedTo}
                          onChange={(e) => setEditAssignedTo(e.target.value)}
                          className={INPUT_CLASS}
                        >
                          <option value="">Unassigned</option>
                          {technicians.map((t) => (
                            <option key={t.userId} value={t.userId}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                          Recurrence
                        </label>
                        <select
                          value={editFrequency}
                          onChange={(e) => setEditFrequency(e.target.value as PreventiveFrequency)}
                          className={INPUT_CLASS}
                        >
                          <option value="ONCE">One-Time</option>
                          <option value="WEEKLY">Weekly</option>
                          <option value="MONTHLY">Monthly</option>
                          <option value="QUARTERLY">Quarterly</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveEdit(sched.scheduleId)}
                        className="px-3.5 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
                      >
                        Save Changes
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete Preventive Schedule?"
        description={
          pendingDelete
            ? `This permanently deletes "${pendingDelete.title}" and its completion records.`
            : ''
        }
        confirmLabel="Delete Schedule"
        tone="danger"
        busy={busy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
