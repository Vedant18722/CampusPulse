import React, { useEffect, useState } from 'react';
import { Building2, CheckCircle2, ClipboardList, Plus, RefreshCw, Shield, UserCheck, XCircle } from 'lucide-react';
import type {
  InstitutionOnboardingRequest,
  PlatformAuditLog,
  PlatformOverview,
  PublicUser,
} from '../shared/types';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import { ConfirmDialog, formatDateTime, InlineAlert, LoadingTableSkeleton } from './UiPrimitives';

const CARD_CLASS =
  'bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl';

const INPUT_CLASS =
  'w-full px-3 py-2 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#8E9F96] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50] transition-colors';

export function SuperAdminConsole({ isDemoAccount }: { isDemoAccount: boolean }) {
  const { pushToast } = useToast();
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [admins, setAdmins] = useState<PublicUser[]>([]);
  const [logs, setLogs] = useState<PlatformAuditLog[]>([]);
  const [onboardingRequests, setOnboardingRequests] = useState<InstitutionOnboardingRequest[]>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'colleges' | 'onboarding' | 'admins' | 'audit'>('colleges');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Confirm dialogs for destructive actions
  const [confirmSuspendCollege, setConfirmSuspendCollege] = useState<{ collegeId: string; name: string } | null>(null);
  const [confirmSuspendAdmin, setConfirmSuspendAdmin] = useState<{ userId: string; name: string; email: string } | null>(null);
  const [confirmRejectOnboarding, setConfirmRejectOnboarding] = useState<{
    onboardingId: string;
    collegeName: string;
  } | null>(null);

  // Register college form
  const [collegeName, setCollegeName] = useState('');
  const [collegeCode, setCollegeCode] = useState('');

  // Create college admin form
  const [targetCollegeId, setTargetCollegeId] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  async function loadAll(showToast = false) {
    if (overview) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, adm, aud, onb] = await Promise.all([
        api.getPlatformOverview(),
        api.getCollegeAdmins(),
        api.getPlatformAuditLogs(),
        api.getOnboardingRequests().catch(() => ({ requests: [] })),
      ]);
      setOverview(ov);
      setAdmins(adm.admins);
      setLogs(aud.logs);
      setOnboardingRequests(onb.requests);
      if (!targetCollegeId && ov.colleges.length > 0) {
        setTargetCollegeId(ov.colleges[0].collegeId);
      }
      if (showToast) {
        pushToast('Platform governance metrics refreshed.', 'info');
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Unable to load platform console.');
      setError(msg);
      if (showToast) pushToast(msg, 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadAll(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRegisterCollege(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.registerCollege({ name: collegeName, institutionCode: collegeCode });
      setCollegeName('');
      setCollegeCode('');
      const msg = 'Institution registered successfully.';
      setSuccess(msg);
      pushToast(msg, 'success');
      await loadAll();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to register college.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleCollegeStatus(collegeId: string, status: 'ACTIVE' | 'SUSPENDED') {
    setBusy(true);
    setError(null);
    try {
      const next = status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      await api.updateCollegeStatus(collegeId, next);
      setConfirmSuspendCollege(null);
      pushToast(`College status updated to ${next}.`, 'success');
      await loadAll();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update college status.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewOnboarding(onboardingId: string, decision: 'APPROVED' | 'REJECTED') {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const note = (reviewNotes[onboardingId] || '').trim();
      await api.reviewOnboardingRequest(onboardingId, { decision, reviewNote: note || undefined });
      const msg =
        decision === 'APPROVED'
          ? 'Institution approved and provisioned with its verified College Administrator.'
          : 'Institution onboarding request rejected.';
      setConfirmRejectOnboarding(null);
      setSuccess(msg);
      pushToast(msg, 'success');
      await loadAll();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to review onboarding request.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateAdmin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.createCollegeAdmin({
        collegeId: targetCollegeId,
        name: adminName,
        email: adminEmail,
        password: adminPassword,
      });
      setAdminName('');
      setAdminEmail('');
      setAdminPassword('');
      const msg = 'College administrator created.';
      setSuccess(msg);
      pushToast(msg, 'success');
      await loadAll();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to create college admin.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAdminStatus(userId: string, status: 'ACTIVE' | 'SUSPENDED') {
    setBusy(true);
    setError(null);
    try {
      const next = status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      await api.updateCollegeAdminStatus(userId, next);
      setConfirmSuspendAdmin(null);
      pushToast(`Administrator status updated to ${next}.`, 'success');
      await loadAll();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update administrator status.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (loading || !overview) {
    return <LoadingTableSkeleton rows={5} />;
  }

  return (
    <div className="space-y-6 cp-enter">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
            Platform Governance Console
          </h2>
          <p className="text-sm text-[#718078] dark:text-[#9EB0A6] mt-0.5 max-w-2xl">
            {isDemoAccount
              ? 'Demo Super Admin Scope — restricted strictly to Demo Sandbox colleges.'
              : 'Multi-college governance, aggregate metrics, and administrative audit logs.'}{' '}
            Private student complaint descriptions and attachments remain isolated inside each college.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || refreshing || busy}
            onClick={() => loadAll(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#18221D] text-[#4B5B53] dark:text-[#A8B9B0] hover:text-[#17231D] dark:hover:text-[#F0F5F2] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EDF2EF] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('colleges')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                tab === 'colleges'
                  ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              Colleges ({overview.totalColleges})
            </button>
            {!isDemoAccount && (
              <button
                type="button"
                onClick={() => setTab('onboarding')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                  tab === 'onboarding'
                    ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                    : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                }`}
              >
                Onboarding ({onboardingRequests.filter((r) => r.status === 'PENDING').length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('admins')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                tab === 'admins'
                  ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              College Admins ({admins.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                tab === 'audit'
                  ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              Audit Trail
            </button>
          </div>
        </div>
      </div>

      {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <InlineAlert tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* Platform KPIs + Service Health */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Active Colleges</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
            {overview.activeColleges} / {overview.totalColleges}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Total Users</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
            {overview.totalUsers}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Platform Issues</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
            {overview.totalIssues}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">Open / Overdue</span>
          <span className="mt-1 block text-2xl font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {overview.openIssues} / {overview.overdueIssues}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
            Database & Storage
          </span>
          <span className="mt-1 block text-sm font-mono font-semibold text-[#087B50] dark:text-emerald-400">
            DB: {overview.serviceHealth.database} · Disk:{' '}
            {overview.serviceHealth.uploadsWritable ? 'OK' : 'ERR'}
          </span>
        </div>
        <div className={`${CARD_CLASS} p-4`}>
          <span className="text-xs text-[#718078] dark:text-[#9EB0A6] block">
            Gemini AI Service
          </span>
          <span
            className={`mt-1 block text-sm font-mono font-semibold ${
              overview.serviceHealth.geminiConfigured
                ? 'text-[#087B50] dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {overview.serviceHealth.geminiConfigured ? 'Configured' : 'Rules Fallback'}
          </span>
        </div>
      </div>

      {tab === 'colleges' && (
        <div className="space-y-6">
          <section className={`${CARD_CLASS} p-6`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3 inline-flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <span>Register New Institution</span>
            </h3>
            <form onSubmit={handleRegisterCollege} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={collegeName}
                onChange={(e) => setCollegeName(e.target.value)}
                placeholder="Institution Name (e.g. Pacific Institute of Tech)"
                className={INPUT_CLASS}
              />
              <input
                type="text"
                required
                value={collegeCode}
                onChange={(e) => setCollegeCode(e.target.value)}
                placeholder="Unique Code (e.g. PIT-2026)"
                className={`${INPUT_CLASS} font-mono`}
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Register College</span>
              </button>
            </form>
          </section>

          <section className={`${CARD_CLASS} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F7F9F8] dark:bg-[#131C18] border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Institution</th>
                    <th className="px-4 py-3 font-medium">Code</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Users</th>
                    <th className="px-4 py-3 font-medium text-right">Admins</th>
                    <th className="px-4 py-3 font-medium text-right">Issues (Open / Overdue)</th>
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                  {overview.colleges.map((c) => (
                    <tr
                      key={c.collegeId}
                      className="hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]/60 transition-colors"
                    >
                      <td className="px-4 py-3 font-medium text-[#17231D] dark:text-[#F0F5F2]">
                        {c.name}
                        {c.isDemo && (
                          <span className="ml-2 font-mono text-amber-700 dark:text-amber-400">
                            DEMO DATA
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#718078] dark:text-[#9EB0A6]">
                        {c.institutionCode}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            c.status === 'ACTIVE'
                              ? 'text-[#087B50] dark:text-emerald-400 font-semibold'
                              : 'text-red-700 dark:text-red-400 font-semibold'
                          }
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#17231D] dark:text-[#D5E1DA]">
                        {c.userCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#17231D] dark:text-[#D5E1DA]">
                        {c.adminCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#17231D] dark:text-[#D5E1DA]">
                        {c.totalIssues} ({c.openIssues} / {c.overdueIssues})
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (c.status === 'ACTIVE') {
                              setConfirmSuspendCollege({ collegeId: c.collegeId, name: c.name });
                            } else {
                              handleToggleCollegeStatus(c.collegeId, c.status);
                            }
                          }}
                          className="text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                        >
                          {c.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'onboarding' && !isDemoAccount && (
        <section className={`${CARD_CLASS} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-[#DDE5E0] dark:border-[#26352E] flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
              New Institution Onboarding Requests
            </h3>
          </div>
          {onboardingRequests.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#718078] dark:text-[#9EB0A6]">
              No institution onboarding requests have been submitted yet.
            </div>
          ) : (
            <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
              {onboardingRequests.map((req) => (
                <div key={req.onboardingId} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        {req.collegeName}
                      </span>
                      <span className="font-mono text-[#087B50] dark:text-emerald-400 font-semibold">
                        {req.institutionCode}
                      </span>
                      <span
                        className={`font-semibold ${
                          req.status === 'APPROVED'
                            ? 'text-[#087B50] dark:text-emerald-400'
                            : req.status === 'REJECTED'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        · {req.status}
                      </span>
                    </div>
                    <p className="text-[#4B5B53] dark:text-[#A8B9B0]">
                      Requested Admin: <strong className="text-[#17231D] dark:text-[#F0F5F2]">{req.adminName}</strong>{' '}
                      (<span className="font-mono">{req.adminEmail}</span>) · Submitted {formatDateTime(req.createdAt)}
                    </p>
                    {req.notes && <p className="text-[#718078] dark:text-[#9EB0A6]">Details: {req.notes}</p>}
                    {req.reviewNote && (
                      <p className="text-[#718078] dark:text-[#9EB0A6]">
                        Review note ({req.reviewedByName || 'Super Admin'}): {req.reviewNote}
                      </p>
                    )}
                  </div>

                  {req.status === 'PENDING' && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 lg:min-w-[340px]">
                      <input
                        type="text"
                        value={reviewNotes[req.onboardingId] || ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [req.onboardingId]: e.target.value }))
                        }
                        placeholder="Optional review note..."
                        className={INPUT_CLASS}
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReviewOnboarding(req.onboardingId, 'APPROVED')}
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white font-semibold rounded-lg whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Approve & Provision</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setConfirmRejectOnboarding({
                            onboardingId: req.onboardingId,
                            collegeName: req.collegeName,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 border border-red-300 dark:border-red-800/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 font-semibold rounded-lg whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'admins' && (
        <div className="space-y-6">
          <section className={`${CARD_CLASS} p-6`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3 inline-flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <span>Provision College Administrator</span>
            </h3>
            <form
              onSubmit={handleCreateAdmin}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
            >
              <select
                value={targetCollegeId}
                onChange={(e) => setTargetCollegeId(e.target.value)}
                aria-label="Target college"
                className={INPUT_CLASS}
              >
                {overview.colleges.map((c) => (
                  <option key={c.collegeId} value={c.collegeId}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="Administrator full name"
                className={INPUT_CLASS}
              />
              <input
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="admin@college.edu"
                className={INPUT_CLASS}
              />
              <input
                type="password"
                required
                minLength={8}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Initial password (8+)"
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                disabled={busy || !targetCollegeId}
                className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                Create Admin
              </button>
            </form>
          </section>

          <section className={`${CARD_CLASS} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F7F9F8] dark:bg-[#131C18] border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">College</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                  {admins.map((a) => (
                    <tr
                      key={a.userId}
                      className="hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]/60 transition-colors"
                    >
                      <td className="px-4 py-3 font-medium text-[#17231D] dark:text-[#F0F5F2]">
                        {a.name}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#718078] dark:text-[#9EB0A6]">
                        {a.email}
                      </td>
                      <td className="px-4 py-3 text-[#4B5B53] dark:text-[#A8B9B0]">
                        {a.collegeName}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            a.status === 'ACTIVE'
                              ? 'text-[#087B50] dark:text-emerald-400 font-semibold'
                              : 'text-red-700 dark:text-red-400 font-semibold'
                          }
                        >
                          {a.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (a.status === 'ACTIVE') {
                              setConfirmSuspendAdmin({ userId: a.userId, name: a.name, email: a.email });
                            } else {
                              handleToggleAdminStatus(a.userId, a.status);
                            }
                          }}
                          className="text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                        >
                          {a.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'audit' && (
        <section className={`${CARD_CLASS} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-[#DDE5E0] dark:border-[#26352E] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
              Administrative Audit Trail
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F9F8] dark:bg-[#131C18] border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                <tr>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Target College</th>
                  <th className="px-4 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                {logs.map((l) => (
                  <tr key={l.auditId} className="hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]/40">
                    <td className="px-4 py-3 font-mono text-[#718078] dark:text-[#9EB0A6] whitespace-nowrap tabular-nums">
                      {formatDateTime(l.timestamp)}
                    </td>
                    <td className="px-4 py-3 font-medium text-[#17231D] dark:text-[#F0F5F2]">
                      {l.actorName}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#4B5B53] dark:text-[#A8B9B0]">
                      {l.action}
                    </td>
                    <td className="px-4 py-3 text-[#4B5B53] dark:text-[#A8B9B0]">
                      {l.targetCollegeName || 'Platform'}
                    </td>
                    <td className="px-4 py-3 text-[#718078] dark:text-[#9EB0A6]">{l.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <ConfirmDialog
        open={Boolean(confirmSuspendCollege)}
        title="Suspend Institution?"
        description={
          confirmSuspendCollege
            ? `Suspending ${confirmSuspendCollege.name} will temporarily block sign-ins and new registrations for all users in this institution until reactivated.`
            : ''
        }
        confirmLabel="Suspend College"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmSuspendCollege(null)}
        onConfirm={() => {
          if (confirmSuspendCollege) {
            handleToggleCollegeStatus(confirmSuspendCollege.collegeId, 'ACTIVE');
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmSuspendAdmin)}
        title="Suspend College Administrator?"
        description={
          confirmSuspendAdmin
            ? `Suspending ${confirmSuspendAdmin.name} (${confirmSuspendAdmin.email}) will revoke their active sessions immediately.`
            : ''
        }
        confirmLabel="Suspend Administrator"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmSuspendAdmin(null)}
        onConfirm={() => {
          if (confirmSuspendAdmin) {
            handleToggleAdminStatus(confirmSuspendAdmin.userId, 'ACTIVE');
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmRejectOnboarding)}
        title="Reject Institution Onboarding Request?"
        description={
          confirmRejectOnboarding
            ? `Rejecting the onboarding application for ${confirmRejectOnboarding.collegeName} will close this request without provisioning a college workspace.`
            : ''
        }
        confirmLabel="Reject Application"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmRejectOnboarding(null)}
        onConfirm={() => {
          if (confirmRejectOnboarding) {
            handleReviewOnboarding(confirmRejectOnboarding.onboardingId, 'REJECTED');
          }
        }}
      />
    </div>
  );
}
