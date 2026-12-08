import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileImage,
  Loader2,
  Search,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  ISSUE_CATEGORIES,
  type Building,
  type College,
  type DuplicateCandidate,
  type IssueCategory,
  type IssuePriority,
  type IssueRecord,
  type UserRole,
} from '../shared/types';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import { formatCategory, InlineAlert, PriorityText, StatusText } from './UiPrimitives';

interface ReportIssueFormProps {
  role: UserRole;
  college?: College | null;
  buildings: Building[];
  initialCategory?: IssueCategory;
  onSubmitted: (issue: IssueRecord) => void;
  onViewIssue: (issueId: string) => void;
}

export function ReportIssueForm({
  role,
  college,
  buildings,
  initialCategory,
  onSubmitted,
  onViewIssue,
}: ReportIssueFormProps) {
  const { pushToast } = useToast();
  const availableCategories = React.useMemo(() => {
    const configured = college?.details?.categories?.filter((c) => c.enabled);
    if (configured && configured.length > 0) {
      return configured.map((c) => ({ value: c.code, label: c.label }));
    }
    return ISSUE_CATEGORIES;
  }, [college]);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<IssueCategory>(
    initialCategory ||
      (role === 'FACULTY' ? 'IT_AV' : availableCategories[0]?.value || 'ELECTRICAL')
  );
  const [buildingId, setBuildingId] = useState(buildings[0]?.buildingId || '');
  const [locationDetails, setLocationDetails] = useState('');
  const [reportedSeverity, setReportedSeverity] = useState<IssuePriority>('MEDIUM');
  const [affectedPeople, setAffectedPeople] = useState(role === 'FACULTY' ? 35 : 5);
  const [affectsTeaching, setAffectsTeaching] = useState(role === 'FACULTY');
  const [safetyFlag, setSafetyFlag] = useState(false);
  const [description, setDescription] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[]>([]);
  const [checkingDups, setCheckingDups] = useState(false);
  const [dupCheckMessage, setDupCheckMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdIssue, setCreatedIssue] = useState<IssueRecord | null>(null);

  useEffect(() => {
    if (initialCategory) {
      setCategory(initialCategory);
    } else if (
      availableCategories.length > 0 &&
      !availableCategories.some((c) => c.value === category)
    ) {
      setCategory(availableCategories[0].value);
    }
  }, [initialCategory, availableCategories, category]);

  useEffect(() => {
    if (!buildingId && buildings.length > 0) {
      setBuildingId(buildings[0].buildingId);
    }
  }, [buildings, buildingId]);

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  useEffect(() => {
    setDupCheckMessage(null);
  }, [title, buildingId, category]);

  async function handleCheckDuplicates() {
    if (!buildingId || title.trim().length < 3) return;
    setCheckingDups(true);
    setDupCheckMessage(null);
    try {
      const res = await api.checkDuplicates({
        buildingId,
        locationDetails,
        category,
        title,
        description,
      });
      setDuplicates(res.matches);
      if (res.matches.length === 0) {
        const msg = 'No similar open issues found in this building. You can proceed with submitting.';
        setDupCheckMessage(msg);
        pushToast('No similar open issues found.', 'info');
      } else {
        pushToast(`Found ${res.matches.length} potentially similar open issue(s).`, 'info');
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Unable to check for similar issues right now.');
      setDupCheckMessage(msg);
      pushToast(msg, 'error');
    } finally {
      setCheckingDups(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setImageFile(null);
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Only JPEG, PNG, and WebP images are permitted.');
      e.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Image exceeds the 5 MB file size limit.');
      e.target.value = '';
      return;
    }
    setError(null);
    setImageFile(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (title.trim().length < 5) {
      setError('Please enter a descriptive title (at least 5 characters).');
      return;
    }
    if (description.trim().length < 10) {
      setError('Please describe the problem in at least 10 characters.');
      return;
    }
    if (!buildingId) {
      setError('Please select a campus building.');
      return;
    }
    if (locationDetails.trim().length < 2) {
      setError('Please provide the floor and room or location.');
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('title', title.trim());
      fd.append('description', description.trim());
      fd.append('category', category);
      fd.append('buildingId', buildingId);
      fd.append('locationDetails', locationDetails.trim());
      fd.append('reportedSeverity', reportedSeverity);
      fd.append('affectedPeople', String(affectedPeople));
      fd.append('affectsTeaching', String(affectsTeaching));
      fd.append('safetyFlag', String(safetyFlag));
      if (imageFile) {
        fd.append('image', imageFile);
      }

      const res = await api.createIssue(fd);
      setCreatedIssue(res.issue);
      pushToast(`Issue ${res.issue.issueId} submitted successfully.`, 'success');
      onSubmitted(res.issue);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to submit issue report.'));
    } finally {
      setSubmitting(false);
    }
  }

  function resetForm() {
    setCreatedIssue(null);
    setTitle('');
    setLocationDetails('');
    setDescription('');
    setImageFile(null);
    setSafetyFlag(false);
    setDuplicates([]);
    setDupCheckMessage(null);
    setError(null);
  }

  const inputClass =
    'w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#73857C] transition-colors';

  if (createdIssue) {
    const ai = createdIssue.aiAnalysis;
    return (
      <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl p-6 sm:p-7 max-w-3xl cp-enter">
        <div className="flex items-start gap-3 pb-4 border-b border-[#DDE5E0] dark:border-[#26352E]">
          <CheckCircle2 className="w-6 h-6 text-[#087B50] dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-lg font-bold text-[#17231D] dark:text-[#F0F5F2]">
              Issue Submitted Successfully
            </h2>
            <p className="text-sm text-[#4B5B53] dark:text-[#A8B9B0] mt-0.5">
              Reference ID:{' '}
              <span className="font-mono font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                {createdIssue.issueId}
              </span>
              {' · '}
              {createdIssue.buildingName} ({createdIssue.locationDetails})
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          <div className="border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4 bg-[#F7F9F8] dark:bg-[#101815]">
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-semibold text-[#4B5B53] dark:text-[#B4C4BC]">
                Deterministic Priority Assessment
              </span>
              <PriorityText
                priority={createdIssue.priority}
                safetyEscalation={createdIssue.safetyEscalationRequired}
              />
            </div>
            <p className="mt-2 text-sm text-[#17231D] dark:text-[#D5E1DA]">
              {createdIssue.priorityExplanation}
            </p>
            {createdIssue.safetyEscalationRequired && (
              <p className="mt-2 text-xs font-semibold text-red-700 dark:text-red-400">
                Flagged for immediate human review by campus operations staff. For active emergencies, contact campus emergency services directly.
              </p>
            )}
          </div>

          {ai && (
            <div className="border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4 bg-white dark:bg-[#18221D]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#4B5B53] dark:text-[#B4C4BC]">
                  AI Triage Suggestion (Advisory · Reviewable by Admin)
                </span>
                <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6]">
                  {ai.status === 'COMPLETED'
                    ? `${ai.modelUsed} · ${ai.imageAnalyzed ? 'Image + Text Analyzed' : 'Text Only'}`
                    : `Status: ${ai.status}`}
                </span>
              </div>
              {ai.status === 'COMPLETED' ? (
                <div className="mt-2 space-y-1.5 text-sm text-[#17231D] dark:text-[#D5E1DA]">
                  <p>
                    Category: <strong>{formatCategory(ai.suggestedCategory || '')}</strong>
                    {' · '}
                    Dept: <strong>{ai.suggestedDepartment}</strong>
                    {' · '}
                    Severity: <strong>{ai.suggestedSeverity}</strong>
                    {ai.confidence !== null && (
                      <span className="font-mono text-xs text-[#718078] dark:text-[#9EB0A6]">
                        {' '}
                        ({Math.round(ai.confidence * 100)}% confidence)
                      </span>
                    )}
                  </p>
                  {ai.suggestedAction && (
                    <p className="text-[#4B5B53] dark:text-[#A8B9B0]">
                      Suggested Next Step: {ai.suggestedAction}
                    </p>
                  )}
                  <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">{ai.explanation}</p>
                </div>
              ) : (
                <p className="mt-2 text-sm text-[#4B5B53] dark:text-[#A8B9B0]">{ai.explanation}</p>
              )}
            </div>
          )}

          {createdIssue.potentialDuplicates && createdIssue.potentialDuplicates.length > 0 && (
            <div className="border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 rounded-xl p-4">
              <p className="text-xs font-semibold text-amber-900 dark:text-amber-300">
                Similar Open Reports Detected in {createdIssue.buildingName}
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-200/90 mt-0.5">
                Your report was saved in full. Administrators can link related tickets without discarding your submission.
              </p>
              <ul className="mt-2 space-y-1 text-xs text-amber-950 dark:text-amber-200">
                {createdIssue.potentialDuplicates.map((d) => (
                  <li key={d.issueId} className="font-mono">
                    {d.issueId} — {d.title} ({Math.round(d.similarityScore * 100)}% match)
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onViewIssue(createdIssue.issueId)}
              className="px-4 py-2.5 bg-[#087B50] hover:bg-[#064E3B] text-white text-sm font-semibold rounded-lg transition-colors"
            >
              Open Issue Timeline
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2.5 border border-[#CBD6D0] dark:border-[#2C3E35] hover:bg-[#F7F9F8] dark:hover:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] text-sm font-medium rounded-lg transition-colors"
            >
              Report Another Issue
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-2xl p-6 sm:p-7 max-w-3xl cp-enter">
      <div className="pb-4 border-b border-[#DDE5E0] dark:border-[#26352E]">
        <h2 className="text-lg font-bold text-[#17231D] dark:text-[#F0F5F2]">
          {role === 'FACULTY'
            ? 'Report Classroom, Lab or Academic Infrastructure Issue'
            : 'Report a Campus Issue'}
        </h2>
        <p className="mt-1 text-sm text-[#718078] dark:text-[#9EB0A6]">
          Complete the guided details below. Priority rules evaluate immediately and Gemini AI provides advisory classification when configured.
        </p>
      </div>

      {buildings.length === 0 ? (
        <div className="mt-4">
          <InlineAlert
            tone="warning"
            message="No campus buildings have been registered for your college yet. Ask your college administrator to add buildings before submitting issues."
          />
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-6 space-y-6">
          {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}

          {/* Step 1: Location & Problem Summary */}
          <div className="space-y-4">
            <p className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
              01. Issue & Campus Location
            </p>

            <div>
              <label htmlFor="issue-title" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                Issue Title <span className="text-red-600">*</span>
              </label>
              <input
                id="issue-title"
                type="text"
                required
                minLength={5}
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={handleCheckDuplicates}
                placeholder="e.g. Ceiling projector not powering on in Lecture Hall 202"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="issue-category" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                  Category <span className="text-red-600">*</span>
                </label>
                <select
                  id="issue-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as IssueCategory)}
                  className={inputClass}
                >
                  {availableCategories.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="issue-building" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                  Building <span className="text-red-600">*</span>
                </label>
                <select
                  id="issue-building"
                  value={buildingId}
                  onChange={(e) => setBuildingId(e.target.value)}
                  onBlur={handleCheckDuplicates}
                  className={inputClass}
                >
                  {buildings.map((b) => (
                    <option key={b.buildingId} value={b.buildingId}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="issue-location" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                  Floor & Room / Location <span className="text-red-600">*</span>
                </label>
                <input
                  id="issue-location"
                  type="text"
                  required
                  value={locationDetails}
                  onChange={(e) => setLocationDetails(e.target.value)}
                  placeholder="Floor 2, Room 204"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="issue-severity" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                  Perceived Severity
                </label>
                <select
                  id="issue-severity"
                  value={reportedSeverity}
                  onChange={(e) => setReportedSeverity(e.target.value as IssuePriority)}
                  className={inputClass}
                >
                  <option value="LOW">Low — Minor inconvenience</option>
                  <option value="MEDIUM">Medium — Standard repair</option>
                  <option value="HIGH">High — Major disruption</option>
                  <option value="CRITICAL">Critical — Urgent failure</option>
                </select>
              </div>

              <div>
                <label htmlFor="issue-people" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                  Est. People Affected
                </label>
                <input
                  id="issue-people"
                  type="number"
                  min={1}
                  max={10000}
                  value={affectedPeople}
                  onChange={(e) => setAffectedPeople(Math.max(1, Number(e.target.value) || 1))}
                  className={`${inputClass} font-mono tabular-nums`}
                />
              </div>
            </div>
          </div>

          {/* Step 2: Impact, Description & Photo Evidence */}
          <div className="pt-5 border-t border-[#DDE5E0] dark:border-[#26352E] space-y-4">
            <p className="text-xs font-semibold text-[#087B50] dark:text-emerald-400">
              02. Operational Impact & Evidence
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-start gap-2.5 p-3.5 border border-[#DDE5E0] dark:border-[#26352E] rounded-xl cursor-pointer hover:bg-[#F7F9F8] dark:hover:bg-[#101815] transition-colors">
                <input
                  type="checkbox"
                  checked={affectsTeaching}
                  onChange={(e) => setAffectsTeaching(e.target.checked)}
                  className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                />
                <span className="text-sm text-[#17231D] dark:text-[#F0F5F2]">
                  <strong className="font-medium block">Impacts teaching or lab sessions</strong>
                  <span className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                    Prioritizes active classroom, lecture theatre, and lab continuity.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3.5 border border-red-200 dark:border-red-900/60 bg-red-50/40 dark:bg-red-950/20 rounded-xl cursor-pointer hover:bg-red-50/70 dark:hover:bg-red-950/35 transition-colors">
                <input
                  type="checkbox"
                  checked={safetyFlag}
                  onChange={(e) => setSafetyFlag(e.target.checked)}
                  className="mt-0.5 rounded border-red-300 text-red-700"
                />
                <span className="text-sm text-red-950 dark:text-red-200">
                  <strong className="font-semibold inline-flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-red-700 dark:text-red-400" aria-hidden="true" />
                    Immediate safety hazard
                  </strong>
                  <span className="block text-xs text-red-800 dark:text-red-300/90">
                    Flags urgent human review (sparks, gas, flooding, structural risk).
                  </span>
                </span>
              </label>
            </div>

            <div>
              <label htmlFor="issue-description" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                Detailed Description <span className="text-red-600">*</span>
              </label>
              <textarea
                id="issue-description"
                required
                minLength={10}
                maxLength={2500}
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onBlur={handleCheckDuplicates}
                placeholder="Describe what happened, when it started, and any visible symptoms. Avoid entering personal phone numbers."
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="issue-photo" className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1.5">
                Optional Photo Evidence (JPEG, PNG, or WebP · Max 5 MB)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <label
                  htmlFor="issue-photo"
                  className="inline-flex items-center gap-2 px-4 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] rounded-lg text-xs font-medium text-[#17231D] dark:text-[#F0F5F2] bg-white dark:bg-[#101815] hover:border-[#087B50] cursor-pointer transition-colors"
                >
                  <FileImage className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                  <span>{imageFile ? 'Replace Photo' : 'Attach Photo'}</span>
                </label>
                <input
                  id="issue-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="sr-only"
                />
                {imageFile && (
                  <div className="text-xs text-[#4B5B53] dark:text-[#A8B9B0] flex items-center gap-2">
                    <span className="font-mono">{imageFile.name}</span>
                    <span>({Math.round(imageFile.size / 1024)} KB)</span>
                    <button
                      type="button"
                      onClick={() => setImageFile(null)}
                      className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 hover:underline font-medium"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                )}
              </div>

              {imagePreviewUrl && (
                <div className="mt-3 max-w-xs">
                  <img
                    src={imagePreviewUrl}
                    alt="Selected attachment preview"
                    decoding="async"
                    className="w-full max-h-44 object-cover rounded-xl border border-[#DDE5E0] dark:border-[#26352E]"
                  />
                </div>
              )}
            </div>
          </div>

          {duplicates.length > 0 && (
            <div className="border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 rounded-xl p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Possible Duplicate Reports Already Open ({duplicates.length})</span>
              </div>
              <p className="text-xs text-amber-800 dark:text-amber-200/90 mt-1">
                You may still submit — CampusPulse never silently deletes or discards submissions.
              </p>
              <ul className="mt-2 divide-y divide-amber-200/70 dark:divide-amber-900/50">
                {duplicates.map((d) => (
                  <li key={d.issueId} className="py-1.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-amber-950 dark:text-amber-100">
                        {d.issueId}
                      </span>
                      {' · '}
                      <span className="text-amber-900 dark:text-amber-200">{d.title}</span>
                      <span className="text-amber-700 dark:text-amber-300"> ({d.locationDetails})</span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <StatusText status={d.status} />
                      <span className="font-mono text-amber-800 dark:text-amber-300">
                        {Math.round(d.similarityScore * 100)}%
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {duplicates.length === 0 && dupCheckMessage && (
            <InlineAlert
              tone="info"
              message={dupCheckMessage}
              onDismiss={() => setDupCheckMessage(null)}
            />
          )}

          {/* Step 3: Duplicate Check & Submit */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#DDE5E0] dark:border-[#26352E]">
            <button
              type="button"
              disabled={checkingDups || title.trim().length < 3}
              onClick={handleCheckDuplicates}
              className="inline-flex items-center gap-2 px-3.5 py-2 border border-[#CBD6D0] dark:border-[#2C3E35] rounded-lg text-xs font-medium text-[#17231D] dark:text-[#F0F5F2] hover:bg-[#F7F9F8] dark:hover:bg-[#101815] disabled:opacity-50"
            >
              {checkingDups ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{checkingDups ? 'Checking...' : 'Check for Similar Open Issues'}</span>
            </button>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-all active:scale-[0.99]"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {submitting
                  ? imageFile
                    ? 'Uploading & Analyzing...'
                    : 'Submitting & Analyzing...'
                  : 'Submit Issue Report'}
              </span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
