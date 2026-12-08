import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileImage,
  Link2,
  Loader2,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Star,
  UserCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  ISSUE_CATEGORIES,
  type College,
  type Department,
  type IssueCategory,
  type IssuePriority,
  type IssueRecord,
  type PublicUser,
} from '../shared/types';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import {
  AuthorizedImage,
  ConfirmDialog,
  formatCategory,
  formatDateTime,
  formatRole,
  InlineAlert,
  PriorityText,
  StatusText,
} from './UiPrimitives';

interface IssueDetailViewProps {
  issueId: string;
  currentUser: PublicUser;
  college?: College | null;
  departments: Department[];
  technicians: PublicUser[];
  onBack: () => void;
  onUpdated: () => void;
  onSelectIssue: (id: string) => void;
}

const INPUT_CLASS =
  'w-full px-3 py-2 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#8E9F96] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50] transition-colors';

const CARD_CLASS =
  'bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl';

export function IssueDetailView({
  issueId,
  currentUser,
  college,
  departments,
  technicians,
  onBack,
  onUpdated,
  onSelectIssue,
}: IssueDetailViewProps) {
  const { pushToast } = useToast();
  const [issue, setIssue] = useState<IssueRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Admin triage fields
  const [triageCategory, setTriageCategory] = useState<IssueCategory>('OTHER');
  const [triagePriority, setTriagePriority] = useState<IssuePriority>('MEDIUM');
  const [triageDept, setTriageDept] = useState<string>('');
  const [triageReason, setTriageReason] = useState('');

  // Admin assignment fields
  const [assignTechId, setAssignTechId] = useState('');
  const [assignReason, setAssignReason] = useState('');

  // Status transition reason / resolution notes
  const [actionReason, setActionReason] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [adminOverrideReason, setAdminOverrideReason] = useState('');

  // Work note / clarification
  const [noteText, setNoteText] = useState('');
  const [noteKind, setNoteKind] = useState<'WORK_NOTE' | 'CLARIFICATION' | 'INFO_REQUESTED'>(
    'WORK_NOTE'
  );

  // Feedback
  const [rating, setRating] = useState(5);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [includeConfirmFeedback, setIncludeConfirmFeedback] = useState(true);

  function getCategoryLabel(code: string) {
    const found = college?.details?.categories?.find((c) => c.code === code);
    return found ? found.label : formatCategory(code);
  }

  const requirePhotoForResolution = Boolean(
    college?.details?.escalationSettings?.requirePhotoForResolution
  );

  // Confirmation modal for destructive / irreversible transitions
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  async function loadIssue() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getIssue(issueId);
      setIssue(res.issue);
      setTriageCategory(res.issue.category);
      setTriagePriority(res.issue.priority);
      setTriageDept(res.issue.assignedDepartmentId || '');
      setAssignTechId(res.issue.assignedTo || technicians[0]?.userId || '');
      if (currentUser.role === 'STUDENT' || currentUser.role === 'FACULTY') {
        setNoteKind('CLARIFICATION');
      } else {
        setNoteKind('WORK_NOTE');
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to load issue details.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadIssue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issueId]);

  useEffect(() => {
    if (!assignTechId && technicians.length > 0) {
      setAssignTechId(issue?.assignedTo || technicians[0].userId);
    }
  }, [technicians, assignTechId, issue?.assignedTo]);

  function makeIdempotencyKey(action: string) {
    return `${action}-${issueId}-${issue?.status || 'none'}-${Date.now()}`;
  }

  async function runAction(fn: () => Promise<{ issue: IssueRecord }>, message: string) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fn();
      setIssue(res.issue);
      setSuccess(message);
      pushToast(message, 'success');
      setActionReason('');
      setResolutionNotes('');
      setTriageReason('');
      setAssignReason('');
      setAdminOverrideReason('');
      setNoteText('');
      onUpdated();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Action failed.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleEvidenceUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !issue) return;
    e.target.value = '';
    await runAction(
      () => api.uploadEvidence(issue.issueId, file),
      'Evidence image uploaded and recorded.'
    );
  }

  if (loading) {
    return (
      <div className={`${CARD_CLASS} p-6 space-y-4`}>
        <div className="h-5 w-48 bg-[#E3EAE6] dark:bg-[#24332C] rounded animate-pulse" />
        <div className="h-4 w-2/3 bg-[#EDF2EF] dark:bg-[#1D2A24] rounded animate-pulse" />
        <div className="h-32 w-full bg-[#EDF2EF] dark:bg-[#1D2A24] rounded animate-pulse" />
      </div>
    );
  }

  if (!issue) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#087B50] dark:text-emerald-400 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Issues</span>
        </button>
        <InlineAlert tone="error" message={error || 'Issue could not be loaded.'} />
      </div>
    );
  }

  const isAdmin = currentUser.role === 'COLLEGE_ADMIN';
  const isReporter = issue.reporterId === currentUser.userId;
  const isAssignedTech =
    currentUser.role === 'MAINTENANCE' && issue.assignedTo === currentUser.userId;
  const isDeptTech =
    currentUser.role === 'MAINTENANCE' &&
    !issue.assignedTo &&
    Boolean(currentUser.departmentId) &&
    currentUser.departmentId === issue.assignedDepartmentId;
  const isTerminal = issue.status === 'CONFIRMED_CLOSED' || issue.status === 'CANCELLED';

  return (
    <div className="space-y-6 cp-enter">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4B5B53] dark:text-[#A8B9B0] hover:text-[#17231D] dark:hover:text-[#F0F5F2] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Queue</span>
        </button>
        <span className="font-mono text-xs text-[#718078] dark:text-[#9EB0A6] tabular-nums">
          {issue.issueId} · Created {formatDateTime(issue.createdAt)}
        </span>
      </div>

      {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <InlineAlert tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {issue.safetyEscalationRequired && !isTerminal && (
        <div className="border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 rounded-xl px-4 py-3.5 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-sm text-red-950 dark:text-red-200">
            <strong className="font-semibold">Critical Safety Review Required</strong>
            <p className="text-xs text-red-900 dark:text-red-300/90 mt-0.5 leading-relaxed">
              Deterministic safety rules flagged this incident for immediate human review. AI suggestions cannot downgrade this priority. For active emergencies, contact campus security/emergency services directly.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main Column */}
        <div className="lg:col-span-8 space-y-6">
          {/* Header & Description */}
          <section className={`${CARD_CLASS} p-6`}>
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <div className="flex flex-wrap items-center gap-3.5">
                <StatusText status={issue.status} isOverdue={issue.isOverdue} />
                <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">·</span>
                <PriorityText
                  priority={issue.priority}
                  safetyEscalation={issue.safetyEscalationRequired}
                />
                {issue.affectsTeaching && (
                  <>
                    <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">·</span>
                    <span className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
                      Impacts Teaching
                    </span>
                  </>
                )}
              </div>
              <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
                SLA Due: {formatDateTime(issue.slaDueAt)}
              </span>
            </div>

            <h1 className="mt-4 text-xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
              {issue.title}
            </h1>
            <p className="mt-1.5 text-xs text-[#718078] dark:text-[#9EB0A6]">
              {getCategoryLabel(issue.category)} · {issue.buildingName} ({issue.locationDetails}) · Reported by{' '}
              <span className="text-[#17231D] dark:text-[#D5E1DA] font-medium">{issue.reporterName}</span> (
              {formatRole(issue.reporterRole)}) · Est.{' '}
              <span className="font-mono tabular-nums">{issue.affectedPeople}</span>{' '}
              {issue.affectedPeople === 1 ? 'person' : 'people'} affected
            </p>

            <div className="mt-4 text-sm text-[#17231D] dark:text-[#D5E1DA] whitespace-pre-wrap leading-relaxed">
              {issue.description}
            </div>

            <div className="mt-5 pt-4 border-t border-[#DDE5E0] dark:border-[#26352E] grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-[#718078] dark:text-[#9EB0A6] block">Assigned Department</span>
                <span className="font-medium text-[#17231D] dark:text-[#F0F5F2] mt-0.5 block">
                  {issue.assignedDepartmentName || 'Unassigned'}
                </span>
              </div>
              <div>
                <span className="text-[#718078] dark:text-[#9EB0A6] block">Assigned Technician</span>
                <span className="font-medium text-[#17231D] dark:text-[#F0F5F2] mt-0.5 block">
                  {issue.assignedToName || 'Not yet assigned'}
                </span>
              </div>
            </div>

            {issue.resolutionNotes && (
              <div className="mt-5 pt-4 border-t border-[#DDE5E0] dark:border-[#26352E] bg-[#E8F5EE]/50 dark:bg-[#087B50]/10 -mx-6 px-6 py-4">
                <h2 className="text-xs font-semibold text-[#064E3B] dark:text-emerald-300">
                  Technician Resolution Summary
                </h2>
                <p className="mt-1 text-sm text-[#17231D] dark:text-[#E2ECE6] whitespace-pre-wrap leading-relaxed">
                  {issue.resolutionNotes}
                </p>
              </div>
            )}

            {/* Attachments */}
            {(issue.imageFilename || issue.resolutionImageFilename) && (
              <div className="mt-5 pt-4 border-t border-[#DDE5E0] dark:border-[#26352E] grid grid-cols-1 sm:grid-cols-2 gap-4">
                {issue.imageFilename && (
                  <div>
                    <p className="text-xs font-medium text-[#4B5B53] dark:text-[#A8B9B0] mb-2">
                      Reporter Attachment
                    </p>
                    <AuthorizedImage
                      filename={issue.imageFilename}
                      alt={`Reported issue photo for ${issue.issueId}`}
                    />
                  </div>
                )}
                {issue.resolutionImageFilename && (
                  <div>
                    <p className="text-xs font-medium text-[#087B50] dark:text-emerald-400 mb-2">
                      Resolution Photo Evidence
                    </p>
                    <AuthorizedImage
                      filename={issue.resolutionImageFilename}
                      alt={`Resolution verification photo for ${issue.issueId}`}
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Deterministic Rules + AI Suggestions */}
          <section className={`${CARD_CLASS} p-6 space-y-4`}>
            <div>
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  Deterministic Priority Rules
                </h2>
                <span className="font-mono text-xs font-semibold text-[#087B50] dark:text-emerald-400 tabular-nums">
                  Score {issue.priorityScore}/100
                </span>
              </div>
              <p className="mt-1.5 text-sm text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                {issue.priorityExplanation}
              </p>
            </div>

            {issue.aiAnalysis && (
              <div className="pt-4 border-t border-[#DDE5E0] dark:border-[#26352E]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                    <span>Gemini AI Analysis (Advisory Suggestion)</span>
                  </h2>
                  <span className="font-mono text-xs text-[#718078] dark:text-[#9EB0A6]">
                    {issue.aiAnalysis.status === 'COMPLETED'
                      ? `${issue.aiAnalysis.modelUsed} · ${
                          issue.aiAnalysis.imageAnalyzed ? 'Vision + Text' : 'Text Only'
                        }`
                      : `Fallback (${issue.aiAnalysis.status})`}
                  </span>
                </div>

                {issue.aiAnalysis.status === 'COMPLETED' ? (
                  <div className="mt-3 space-y-2.5 text-sm text-[#4B5B53] dark:text-[#A8B9B0]">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
                      <div>
                        <span className="text-[#718078] dark:text-[#9EB0A6] block">Suggested Category</span>
                        <span className="font-medium text-[#17231D] dark:text-[#F0F5F2]">
                          {formatCategory(issue.aiAnalysis.suggestedCategory || '')}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#718078] dark:text-[#9EB0A6] block">Suggested Dept</span>
                        <span className="font-medium text-[#17231D] dark:text-[#F0F5F2]">
                          {issue.aiAnalysis.suggestedDepartment}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#718078] dark:text-[#9EB0A6] block">Suggested Severity</span>
                        <span className="font-medium text-[#17231D] dark:text-[#F0F5F2]">
                          {issue.aiAnalysis.suggestedSeverity}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#718078] dark:text-[#9EB0A6] block">Confidence</span>
                        <span className="font-mono font-medium text-[#17231D] dark:text-[#F0F5F2] tabular-nums">
                          {issue.aiAnalysis.confidence !== null
                            ? `${Math.round(issue.aiAnalysis.confidence * 100)}%`
                            : '—'}
                        </span>
                      </div>
                    </div>
                    {issue.aiAnalysis.suggestedAction && (
                      <p className="text-sm text-[#17231D] dark:text-[#E2ECE6]">
                        <span className="font-medium">Recommended Action:</span>{' '}
                        {issue.aiAnalysis.suggestedAction}
                      </p>
                    )}
                    <p className="text-xs text-[#718078] dark:text-[#9EB0A6] leading-relaxed">
                      {issue.aiAnalysis.explanation}
                    </p>
                    {issue.aiAnalysis.safetyConcern && (
                      <p className="text-xs font-semibold text-red-700 dark:text-red-400">
                        AI flagged potential safety concern for human verification.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-[#718078] dark:text-[#9EB0A6]">
                    {issue.aiAnalysis.explanation}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Work Notes / Clarifications */}
          {!isTerminal && (isAdmin || isReporter || isAssignedTech) && (
            <section className={`${CARD_CLASS} p-6`}>
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3">
                Add Work Note, Clarification or Photo Evidence
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (noteText.trim().length < 3) return;
                  runAction(
                    () => api.addNote(issue.issueId, { note: noteText.trim(), kind: noteKind }),
                    'Update recorded in issue timeline.'
                  );
                }}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    aria-label="Note type"
                    value={noteKind}
                    onChange={(e) => setNoteKind(e.target.value as 'WORK_NOTE' | 'CLARIFICATION' | 'INFO_REQUESTED')}
                    className="px-3 py-1.5 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2]"
                  >
                    {(isAssignedTech || isAdmin) && <option value="WORK_NOTE">Work Note</option>}
                    {(isAssignedTech || isAdmin) && (
                      <option value="INFO_REQUESTED">Request Additional Info from Reporter</option>
                    )}
                    {(isReporter || isAdmin) && (
                      <option value="CLARIFICATION">Reporter Clarification</option>
                    )}
                  </select>

                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#17231D] dark:text-[#D5E1DA] border border-[#CBD6D0] dark:border-[#2C3E35] rounded-lg hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] cursor-pointer transition-colors">
                    <FileImage className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                    <span>
                      {isAssignedTech || isAdmin ? 'Upload Resolution Photo' : 'Attach Clarification Photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleEvidenceUpload}
                      disabled={busy}
                      className="sr-only"
                    />
                  </label>
                </div>

                <textarea
                  rows={3}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Enter technician inspection notes, part numbers, or reporter clarification..."
                  className={`${INPUT_CLASS} text-sm`}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[#718078] dark:text-[#9EB0A6]">
                    {noteText.trim().length < 3
                      ? `Enter at least ${3 - noteText.trim().length} more character(s) to post.`
                      : `${noteText.trim().length} characters`}
                  </span>
                  <button
                    type="submit"
                    disabled={busy || noteText.trim().length < 3}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#17231D] hover:bg-[#064E3B] dark:bg-[#087B50] dark:hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
                  >
                    {busy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{busy ? 'Posting...' : 'Post Update'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Post-Resolution Feedback (Reporter after CONFIRMED_CLOSED) */}
          {issue.status === 'CONFIRMED_CLOSED' && (
            <section className={`${CARD_CLASS} p-6`}>
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Resolution Feedback
              </h2>
              {issue.feedbackRating ? (
                <div className="mt-2 text-sm text-[#4B5B53] dark:text-[#A8B9B0]">
                  <p className="font-mono font-semibold text-[#087B50] dark:text-emerald-400">
                    Rating: {issue.feedbackRating} / 5
                  </p>
                  {issue.feedbackComment && <p className="mt-1">{issue.feedbackComment}</p>}
                </div>
              ) : isReporter ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runAction(
                      () => api.submitFeedback(issue.issueId, { rating, comment: feedbackComment }),
                      'Thank you — resolution feedback saved.'
                    );
                  }}
                  className="mt-3 space-y-3"
                >
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setRating(n)}
                        className={`px-3 py-1.5 text-xs font-mono border rounded-lg inline-flex items-center gap-1 transition-colors ${
                          rating === n
                            ? 'bg-[#087B50] text-white border-[#087B50]'
                            : 'bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#D5E1DA] border-[#CBD6D0] dark:border-[#2C3E35] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]'
                        }`}
                      >
                        <Star className="w-3 h-3" aria-hidden="true" />
                        <span>{n}</span>
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    value={feedbackComment}
                    onChange={(e) => setFeedbackComment(e.target.value)}
                    placeholder="Optional comments on repair quality and response speed..."
                    className={`${INPUT_CLASS} text-sm`}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
                  >
                    Submit Feedback
                  </button>
                </form>
              ) : (
                <p className="mt-1 text-xs text-[#718078] dark:text-[#9EB0A6]">
                  No feedback submitted by reporter yet.
                </p>
              )}
            </section>
          )}

          {/* Complete Auditable Status Timeline */}
          <section className={`${CARD_CLASS} p-6`}>
            <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-4">
              Audit History & Timeline
            </h2>
            {!issue.history || issue.history.length === 0 ? (
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">No audit records yet.</p>
            ) : (
              <ol className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                {issue.history.map((h) => (
                  <li key={h.historyId} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        {h.action.replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
                        {formatDateTime(h.timestamp)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#718078] dark:text-[#9EB0A6]">
                      Actor:{' '}
                      <span className="font-medium text-[#17231D] dark:text-[#D5E1DA]">
                        {h.actorName}
                      </span>{' '}
                      ({formatRole(h.actorRole)})
                      {h.oldValue || h.newValue ? (
                        <>
                          {' · '}
                          <span className="font-mono text-[#17231D] dark:text-[#D5E1DA]">
                            {h.oldValue ? `${h.oldValue} → ` : ''}
                            {h.newValue || ''}
                          </span>
                        </>
                      ) : null}
                    </p>
                    {h.reason && (
                      <p className="mt-1 text-sm text-[#4B5B53] dark:text-[#A8B9B0]">{h.reason}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* Right Action Column */}
        <aside className="lg:col-span-4 space-y-5">
          {/* Reporter Confirmation / Reopen / Cancel */}
          {isReporter && issue.status === 'RESOLVED' && (
            <section className="bg-white dark:bg-[#18221D] border border-[#087B50]/40 dark:border-emerald-500/40 rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  Verify Resolution
                </h2>
                <p className="text-xs text-[#4B5B53] dark:text-[#A8B9B0] mt-1 leading-relaxed">
                  Maintenance marked this issue resolved. Confirm closure if fixed, or reopen with a reason if the issue persists.
                </p>
              </div>

              {/* Optional Satisfaction Rating on Closure */}
              <div className="p-3 rounded-lg bg-[#F7F9F8] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-medium text-[#17231D] dark:text-[#F0F5F2] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeConfirmFeedback}
                    onChange={(e) => setIncludeConfirmFeedback(e.target.checked)}
                    className="rounded border-[#CBD6D0] text-[#087B50]"
                  />
                  <span>Include satisfaction rating (optional)</span>
                </label>
                {includeConfirmFeedback && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setRating(n)}
                          aria-label={`Rate ${n} out of 5 stars`}
                          className={`flex-1 py-1.5 text-xs font-mono border rounded-md inline-flex items-center justify-center gap-1 transition-colors ${
                            rating >= n
                              ? 'bg-[#087B50] text-white border-[#087B50]'
                              : 'bg-white dark:bg-[#18221D] text-[#4B5B53] dark:text-[#A8B9B0] border-[#CBD6D0] dark:border-[#2C3E35]'
                          }`}
                        >
                          <Star className="w-3 h-3" aria-hidden="true" />
                          <span>{n}</span>
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      value={feedbackComment}
                      onChange={(e) => setFeedbackComment(e.target.value)}
                      placeholder="Optional written feedback on repair quality and speed..."
                      className={INPUT_CLASS}
                    />
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(
                    () =>
                      api.transitionStatus(issue.issueId, {
                        targetStatus: 'CONFIRMED_CLOSED',
                        reason: 'Reporter verified and confirmed resolution.',
                        idempotencyKey: makeIdempotencyKey('confirm'),
                        ...(includeConfirmFeedback
                          ? {
                              feedbackRating: rating,
                              feedbackComment: feedbackComment.trim(),
                            }
                          : {}),
                      }),
                    includeConfirmFeedback
                      ? 'Resolution confirmed and satisfaction feedback saved.'
                      : 'Resolution confirmed — issue closed.'
                  )
                }
                className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Confirm Resolution</span>
              </button>

              <div className="pt-3 border-t border-[#DDE5E0] dark:border-[#26352E] space-y-2">
                <label
                  htmlFor="reopen-reason"
                  className="block text-xs font-medium text-[#4B5B53] dark:text-[#A8B9B0]"
                >
                  Not resolved? Reopen with mandatory reason
                </label>
                <textarea
                  id="reopen-reason"
                  rows={2}
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="Explain what still needs fixing (min 5 chars)..."
                  className={INPUT_CLASS}
                />
                {actionReason.trim().length > 0 && actionReason.trim().length < 5 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    Enter at least {5 - actionReason.trim().length} more character(s) to reopen.
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy || actionReason.trim().length < 5}
                  onClick={() =>
                    runAction(
                      () =>
                        api.transitionStatus(issue.issueId, {
                          targetStatus: 'REOPENED',
                          reason: actionReason.trim(),
                          idempotencyKey: makeIdempotencyKey('reopen'),
                        }),
                      'Issue reopened and routed back to operations.'
                    )
                  }
                  className="w-full py-2 px-3 border border-red-300 dark:border-red-800/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{busy ? 'Reopening...' : 'Reopen Issue'}</span>
                </button>
              </div>
            </section>
          )}

          {isReporter && (issue.status === 'REPORTED' || issue.status === 'UNDER_REVIEW') && (
            <section className={`${CARD_CLASS} p-5 space-y-3`}>
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Cancel Report
              </h2>
              <textarea
                rows={2}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Reason for cancellation (min 5 chars)..."
                className={INPUT_CLASS}
              />
              <button
                type="button"
                disabled={busy || actionReason.trim().length < 5}
                onClick={() =>
                  setConfirmAction({
                    title: 'Cancel This Issue Report?',
                    description:
                      'Cancelling moves this report to a terminal Cancelled state and stops further maintenance work.',
                    confirmLabel: 'Cancel Issue',
                    onConfirm: () => {
                      setConfirmAction(null);
                      runAction(
                        () =>
                          api.transitionStatus(issue.issueId, {
                            targetStatus: 'CANCELLED',
                            reason: actionReason.trim(),
                            idempotencyKey: makeIdempotencyKey('cancel'),
                          }),
                        'Issue cancelled.'
                      );
                    },
                  })
                }
                className="w-full py-2 px-3 border border-[#CBD6D0] dark:border-[#2C3E35] text-[#4B5B53] dark:text-[#D5E1DA] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] disabled:opacity-50 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Cancel Issue</span>
              </button>
            </section>
          )}

          {/* Maintenance Staff Actions */}
          {(isAssignedTech || isDeptTech) &&
            (issue.status === 'ASSIGNED' ||
              issue.status === 'REOPENED' ||
              issue.status === 'IN_PROGRESS') && (
              <section className={`${CARD_CLASS} p-5 space-y-4`}>
                <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  Maintenance Task Controls
                </h2>

                {(issue.status === 'ASSIGNED' || issue.status === 'REOPENED') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () =>
                          api.transitionStatus(issue.issueId, {
                            targetStatus: 'IN_PROGRESS',
                            reason: 'Technician accepted and started repair work.',
                            idempotencyKey: makeIdempotencyKey('start'),
                          }),
                        'Task moved to In Progress.'
                      )
                    }
                    className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Wrench className="w-4 h-4" aria-hidden="true" />
                    <span>Accept & Start Work</span>
                  </button>
                )}

                {issue.status === 'IN_PROGRESS' && isAssignedTech && (
                  <div className="space-y-3">
                    {requirePhotoForResolution && !issue.resolutionImageFilename && (
                      <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
                        College policy requires uploading a Resolution Photo in the Work Note section before marking this task resolved.
                      </div>
                    )}
                    <label
                      htmlFor="resolution-notes"
                      className="block text-xs font-medium text-[#4B5B53] dark:text-[#A8B9B0]"
                    >
                      Resolution Notes (required before marking completed)
                    </label>
                    <textarea
                      id="resolution-notes"
                      rows={3}
                      value={resolutionNotes}
                      onChange={(e) => setResolutionNotes(e.target.value)}
                      placeholder="Summarize root cause, parts replaced, and verification checks (min 5 chars)..."
                      className={INPUT_CLASS}
                    />
                    {resolutionNotes.trim().length < 5 && (
                      <p className="text-[11px] text-[#718078] dark:text-[#9EB0A6]">
                        Enter at least {5 - resolutionNotes.trim().length} more character(s) of verification notes to enable resolution.
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={
                        busy ||
                        resolutionNotes.trim().length < 5 ||
                        (requirePhotoForResolution && !issue.resolutionImageFilename)
                      }
                      onClick={() =>
                        runAction(
                          () =>
                            api.transitionStatus(issue.issueId, {
                              targetStatus: 'RESOLVED',
                              resolutionNotes: resolutionNotes.trim(),
                              reason: resolutionNotes.trim(),
                              idempotencyKey: makeIdempotencyKey('resolve'),
                            }),
                          'Work marked Resolved — reporter notified to confirm closure.'
                        )
                      }
                      className="w-full py-2.5 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>{busy ? 'Updating...' : 'Mark Work Completed (Resolved)'}</span>
                    </button>
                  </div>
                )}
              </section>
            )}

          {/* College Admin Triage & Assignment Controls */}
          {isAdmin && !isTerminal && (
            <>
              <section className={`${CARD_CLASS} p-5 space-y-3`}>
                <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  Assign Maintenance Staff
                </h2>
                {technicians.length === 0 ? (
                  <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 rounded-lg px-3 py-2">
                    No active maintenance technicians exist in your college yet. Add maintenance staff in College Setup → Users first.
                  </p>
                ) : (
                  <>
                    <select
                      aria-label="Select maintenance technician"
                      value={assignTechId}
                      onChange={(e) => setAssignTechId(e.target.value)}
                      className={INPUT_CLASS}
                    >
                      <option value="">Select technician...</option>
                      {technicians.map((t) => (
                        <option key={t.userId} value={t.userId}>
                          {t.name} {t.departmentName ? `(${t.departmentName})` : ''}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={assignReason}
                      onChange={(e) => setAssignReason(e.target.value)}
                      placeholder="Assignment note (optional)"
                      className={INPUT_CLASS}
                    />
                    <button
                      type="button"
                      disabled={busy || !assignTechId}
                      onClick={() =>
                        runAction(
                          () =>
                            api.assignIssue(issue.issueId, {
                              technicianId: assignTechId,
                              reason: assignReason.trim() || undefined,
                              idempotencyKey: makeIdempotencyKey('assign'),
                            }),
                          'Maintenance staff assigned and notified.'
                        )
                      }
                      className="w-full py-2 px-4 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {busy
                          ? 'Assigning...'
                          : issue.assignedTo
                          ? 'Reassign Technician'
                          : 'Assign Technician'}
                      </span>
                    </button>
                  </>
                )}
              </section>

              <section className={`${CARD_CLASS} p-5 space-y-3`}>
                <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  Triage & Classification Override
                </h2>
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="triage-cat"
                      className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1"
                    >
                      Category
                    </label>
                    <select
                      id="triage-cat"
                      value={triageCategory}
                      onChange={(e) => setTriageCategory(e.target.value as IssueCategory)}
                      className={INPUT_CLASS}
                    >
                      {ISSUE_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="triage-dept"
                      className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1"
                    >
                      Department
                    </label>
                    <select
                      id="triage-dept"
                      value={triageDept}
                      onChange={(e) => setTriageDept(e.target.value)}
                      className={INPUT_CLASS}
                    >
                      <option value="">Unassigned</option>
                      {departments.map((d) => (
                        <option key={d.departmentId} value={d.departmentId}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="triage-prio"
                      className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1"
                    >
                      Priority
                    </label>
                    <select
                      id="triage-prio"
                      value={triagePriority}
                      onChange={(e) => setTriagePriority(e.target.value as IssuePriority)}
                      className={INPUT_CLASS}
                    >
                      <option value="CRITICAL">Critical</option>
                      <option value="HIGH">High</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="LOW">Low</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="triage-reason"
                      className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1"
                    >
                      Audit Reason <span className="text-red-600 dark:text-red-400">*</span>
                    </label>
                    <input
                      id="triage-reason"
                      type="text"
                      value={triageReason}
                      onChange={(e) => setTriageReason(e.target.value)}
                      placeholder="Why are you adjusting triage? (min 3 chars)"
                      className={INPUT_CLASS}
                    />
                    {triageReason.trim().length < 3 && (
                      <p className="mt-1 text-[11px] text-[#718078] dark:text-[#9EB0A6]">
                        Audit reason required (min 3 characters) to save triage changes.
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busy || triageReason.trim().length < 3}
                    onClick={() =>
                      runAction(
                        () =>
                          api.triageIssue(issue.issueId, {
                            category: triageCategory,
                            priority: triagePriority,
                            assignedDepartmentId: triageDept || null,
                            reason: triageReason.trim(),
                          }),
                        'Triage update saved with audit history.'
                      )
                    }
                    className="w-full py-2 px-3 bg-[#17231D] hover:bg-[#064E3B] dark:bg-[#24352D] dark:hover:bg-[#087B50] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
                  >
                    {busy ? 'Saving...' : 'Save Triage Changes'}
                  </button>
                </div>
              </section>

              <section className={`${CARD_CLASS} p-5 space-y-3`}>
                <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  Administrative Lifecycle Actions
                </h2>

                {issue.status === 'REPORTED' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () =>
                          api.transitionStatus(issue.issueId, {
                            targetStatus: 'UNDER_REVIEW',
                            reason: 'Opened for administrative review.',
                            idempotencyKey: makeIdempotencyKey('review'),
                          }),
                        'Moved to Under Review.'
                      )
                    }
                    className="w-full py-2 px-3 border border-[#CBD6D0] dark:border-[#2C3E35] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] rounded-lg transition-colors"
                  >
                    Mark Under Review
                  </button>
                )}

                {issue.status === 'RESOLVED' && (
                  <div className="space-y-2 pt-2 border-t border-[#DDE5E0] dark:border-[#26352E]">
                    <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                      Reporter Unavailable Override: close a resolved ticket after documenting verification.
                    </p>
                    <textarea
                      rows={2}
                      value={adminOverrideReason}
                      onChange={(e) => setAdminOverrideReason(e.target.value)}
                      placeholder="Document why reporter is unavailable (min 10 chars)..."
                      className={INPUT_CLASS}
                    />
                    <button
                      type="button"
                      disabled={busy || adminOverrideReason.trim().length < 10}
                      onClick={() =>
                        setConfirmAction({
                          title: 'Close via Reporter Unavailable Override?',
                          description:
                            'This closes the issue permanently without reporter sign-off and records your override reason in the audit log.',
                          confirmLabel: 'Confirm Override Close',
                          onConfirm: () => {
                            setConfirmAction(null);
                            runAction(
                              () =>
                                api.transitionStatus(issue.issueId, {
                                  targetStatus: 'CONFIRMED_CLOSED',
                                  adminUnavailableOverride: true,
                                  reason: adminOverrideReason.trim(),
                                  idempotencyKey: makeIdempotencyKey('admin-close'),
                                }),
                              'Closed via documented admin override.'
                            );
                          },
                        })
                      }
                      className="w-full py-2 px-3 bg-[#17231D] hover:bg-[#064E3B] dark:bg-[#24352D] dark:hover:bg-[#087B50] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
                    >
                      Close (Reporter Unavailable Override)
                    </button>
                  </div>
                )}

                {(issue.status === 'REPORTED' || issue.status === 'UNDER_REVIEW') && (
                  <div className="space-y-2 pt-2 border-t border-[#DDE5E0] dark:border-[#26352E]">
                    <textarea
                      rows={2}
                      value={actionReason}
                      onChange={(e) => setActionReason(e.target.value)}
                      placeholder="Mandatory reason to reject or cancel (min 5 chars)..."
                      className={INPUT_CLASS}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy || actionReason.trim().length < 5}
                        onClick={() =>
                          setConfirmAction({
                            title: 'Reject This Issue Report?',
                            description:
                              'The reporter will be notified of your documented rejection reason and this ticket will leave the active queue.',
                            confirmLabel: 'Reject Issue',
                            onConfirm: () => {
                              setConfirmAction(null);
                              runAction(
                                () =>
                                  api.transitionStatus(issue.issueId, {
                                    targetStatus: 'REJECTED',
                                    reason: actionReason.trim(),
                                    idempotencyKey: makeIdempotencyKey('reject'),
                                  }),
                                'Issue rejected with documented reason.'
                              );
                            },
                          })
                        }
                        className="py-2 px-3 border border-red-300 dark:border-red-800/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 text-xs font-semibold rounded-lg transition-colors"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={busy || actionReason.trim().length < 5}
                        onClick={() =>
                          setConfirmAction({
                            title: 'Cancel This Issue Report?',
                            description:
                              'Cancelling permanently closes this issue and logs your documented reason in the audit trail.',
                            confirmLabel: 'Cancel Issue',
                            onConfirm: () => {
                              setConfirmAction(null);
                              runAction(
                                () =>
                                  api.transitionStatus(issue.issueId, {
                                    targetStatus: 'CANCELLED',
                                    reason: actionReason.trim(),
                                    idempotencyKey: makeIdempotencyKey('admin-cancel'),
                                  }),
                                'Issue cancelled.'
                              );
                            },
                          })
                        }
                        className="py-2 px-3 border border-[#CBD6D0] dark:border-[#2C3E35] text-[#4B5B53] dark:text-[#D5E1DA] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] disabled:opacity-50 text-xs font-semibold rounded-lg transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}

          {/* Duplicate Detection & Linking */}
          <section className={`${CARD_CLASS} p-5 space-y-3`}>
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Duplicate Suggestions & Links
              </h2>
            </div>

            {issue.duplicateLinks && issue.duplicateLinks.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#718078] dark:text-[#9EB0A6]">
                  Linked Records (All Preserved)
                </p>
                <ul className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg">
                  {issue.duplicateLinks.map((link) => {
                    const otherId =
                      link.originalIssueId === issue.issueId
                        ? link.relatedIssueId
                        : link.originalIssueId;
                    return (
                      <li
                        key={link.linkId}
                        className="px-3 py-2 text-xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                            {otherId}
                          </span>
                          {link.relatedTitle && (
                            <p className="text-[#718078] dark:text-[#9EB0A6] truncate">
                              {link.relatedTitle}
                            </p>
                          )}
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => onSelectIssue(otherId)}
                            className="text-[#087B50] dark:text-emerald-400 hover:underline font-semibold shrink-0"
                          >
                            View
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {issue.potentialDuplicates && issue.potentialDuplicates.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
                  Potential Matches in Same College
                </p>
                {issue.potentialDuplicates.map((cand) => {
                  const alreadyLinked = issue.duplicateLinks?.some(
                    (l) => l.originalIssueId === cand.issueId || l.relatedIssueId === cand.issueId
                  );
                  return (
                    <div
                      key={cand.issueId}
                      className="border border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#101815] rounded-lg p-3 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                          {cand.issueId}
                        </span>
                        <span className="font-mono text-amber-700 dark:text-amber-400 tabular-nums">
                          {Math.round(cand.similarityScore * 100)}% match
                        </span>
                      </div>
                      <p className="text-[#17231D] dark:text-[#D5E1DA]">{cand.title}</p>
                      <p className="text-[#718078] dark:text-[#9EB0A6]">
                        {cand.buildingName} · {cand.locationDetails}
                      </p>
                      <div className="flex items-center gap-2.5 pt-1">
                        {!alreadyLinked && (isAdmin || isReporter) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                () => api.linkDuplicate(issue.issueId, cand.issueId),
                                `Linked ${cand.issueId} as a related duplicate.`
                              )
                            }
                            className="px-2.5 py-1 bg-[#E8F5EE] dark:bg-[#087B50]/20 hover:bg-[#087B50] hover:text-white text-[#064E3B] dark:text-emerald-300 font-semibold rounded-md transition-colors"
                          >
                            Link Duplicate
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => onSelectIssue(cand.issueId)}
                            className="text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                          >
                            Inspect
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                No potential duplicate open issues detected.
              </p>
            )}
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm'}
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => confirmAction?.onConfirm()}
      />
    </div>
  );
}
