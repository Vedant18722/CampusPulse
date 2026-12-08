import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Edit3,
  ImagePlus,
  Layers,
  Loader2,
  Palette,
  Plus,
  Settings,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  createDefaultCollegeDetails,
  type Building,
  type College,
  type CollegeCategoryConfig,
  type CollegeEscalationSettings,
  type CollegeJoinRequest,
  type Department,
  type PriorityConfig,
  type PublicUser,
} from '../shared/types';
import { validatePriorityThresholds } from '../shared/validation';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import {
  AuthorizedImage,
  ConfirmDialog,
  formatDateTime,
  formatRole,
  InlineAlert,
} from './UiPrimitives';

interface CollegeManagementViewProps {
  college: College;
  buildings: Building[];
  departments: Department[];
  users: PublicUser[];
  onRefresh: () => void;
}

const CARD_CLASS =
  'bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl';

const INPUT_CLASS =
  'w-full px-3 py-2 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#8E9F96] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50] transition-colors';

export function CollegeManagementView({
  college,
  buildings,
  departments,
  users,
  onRefresh,
}: CollegeManagementViewProps) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<
    'branding' | 'structure' | 'categories' | 'users' | 'requests' | 'rules'
  >('branding');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const details = college.details || createDefaultCollegeDetails();

  // Branding & Details
  const [collegeName, setCollegeName] = useState(college.name);
  const [tagline, setTagline] = useState(details.tagline);
  const [website, setWebsite] = useState(details.website);
  const [supportEmail, setSupportEmail] = useState(details.supportEmail);
  const [campusAddress, setCampusAddress] = useState(details.campusAddress);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Join Requests
  const [joinRequests, setJoinRequests] = useState<CollegeJoinRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Confirmation dialogs
  const [pendingSuspendUser, setPendingSuspendUser] = useState<PublicUser | null>(null);
  const [pendingDeleteBuilding, setPendingDeleteBuilding] = useState<Building | null>(null);
  const [pendingDeleteDepartment, setPendingDeleteDepartment] = useState<Department | null>(null);
  const [confirmDeleteLogo, setConfirmDeleteLogo] = useState(false);

  // Add & Edit Building
  const [bldgName, setBldgName] = useState('');
  const [bldgLoc, setBldgLoc] = useState('');
  const [editingBldgId, setEditingBldgId] = useState<string | null>(null);
  const [editBldgName, setEditBldgName] = useState('');
  const [editBldgLoc, setEditBldgLoc] = useState('');

  // Add & Edit Department
  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [editDeptName, setEditDeptName] = useState('');
  const [editDeptDesc, setEditDeptDesc] = useState('');

  // Issue Categories Config
  const [categories, setCategories] = useState<CollegeCategoryConfig[]>(details.categories);

  // Add User
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState<'MAINTENANCE' | 'FACULTY' | 'STUDENT' | 'COLLEGE_ADMIN'>(
    'MAINTENANCE'
  );
  const [uDept, setUDept] = useState('');

  // Priority Rules & Escalation Settings
  const [cfg, setCfg] = useState<PriorityConfig>({ ...college.priorityConfig });
  const [escSettings, setEscSettings] = useState<CollegeEscalationSettings>({
    ...details.escalationSettings,
  });

  useEffect(() => {
    const nextDetails = college.details || createDefaultCollegeDetails();
    setCollegeName(college.name);
    setTagline(nextDetails.tagline);
    setWebsite(nextDetails.website);
    setSupportEmail(nextDetails.supportEmail);
    setCampusAddress(nextDetails.campusAddress);
    setCategories(nextDetails.categories);
    setEscSettings({ ...nextDetails.escalationSettings });
    setCfg({ ...college.priorityConfig });
  }, [college]);

  async function loadJoinRequests() {
    setLoadingRequests(true);
    try {
      const res = await api.getCollegeJoinRequests();
      setJoinRequests(res.requests);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to load college join requests.'));
    } finally {
      setLoadingRequests(false);
    }
  }

  useEffect(() => {
    loadJoinRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [college.collegeId]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.updateCollegeProfile({
        name: collegeName.trim(),
        tagline: tagline.trim(),
        website: website.trim(),
        supportEmail: supportEmail.trim(),
        campusAddress: campusAddress.trim(),
      });
      const msg = 'College profile and details saved.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to save college profile.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Logo must be a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Logo exceeds the 5 MB file size limit.');
      return;
    }
    setUploadingLogo(true);
    setError(null);
    setSuccess(null);
    try {
      await api.uploadCollegeLogo(file);
      const msg = 'College logo uploaded and saved.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to upload college logo.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleDeleteLogo() {
    setUploadingLogo(true);
    setError(null);
    setSuccess(null);
    try {
      await api.deleteCollegeLogo();
      setConfirmDeleteLogo(false);
      const msg = 'College logo removed.';
      setSuccess(msg);
      pushToast(msg, 'info');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to remove logo.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleAddBuilding(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.addBuilding({ name: bldgName, locationDetails: bldgLoc });
      setBldgName('');
      setBldgLoc('');
      const msg = 'Building added to your college.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to add building.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveBuildingEdit(buildingId: string) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.updateBuilding(buildingId, {
        name: editBldgName.trim(),
        locationDetails: editBldgLoc.trim(),
      });
      setEditingBldgId(null);
      const msg = 'Building updated.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update building.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteBuilding() {
    if (!pendingDeleteBuilding) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteBuilding(pendingDeleteBuilding.buildingId);
      setPendingDeleteBuilding(null);
      pushToast('Building removed.', 'info');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to delete building.');
      setError(msg);
      pushToast(msg, 'error');
      setPendingDeleteBuilding(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddDepartment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.addDepartment({ name: deptName, description: deptDesc });
      setDeptName('');
      setDeptDesc('');
      const msg = 'Department added to your college.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to add department.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveDepartmentEdit(departmentId: string) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.updateDepartment(departmentId, {
        name: editDeptName.trim(),
        description: editDeptDesc.trim(),
      });
      setEditingDeptId(null);
      const msg = 'Department updated.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update department.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteDepartment() {
    if (!pendingDeleteDepartment) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteDepartment(pendingDeleteDepartment.departmentId);
      setPendingDeleteDepartment(null);
      pushToast('Department removed.', 'info');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to delete department.');
      setError(msg);
      pushToast(msg, 'error');
      setPendingDeleteDepartment(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCategories(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.updateCollegeCategories(categories);
      const msg = 'Issue category labels, visibility, and default routing saved.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to save issue categories.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddUser(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.createCollegeUser({
        name: uName,
        email: uEmail,
        password: uPassword,
        role: uRole,
        departmentId: uDept || null,
      });
      setUName('');
      setUEmail('');
      setUPassword('');
      const msg = 'User account created within your college.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to create user.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleUserStatus(userId: string, currentStatus: 'ACTIVE' | 'SUSPENDED') {
    setBusy(true);
    setError(null);
    try {
      const nextStatus = currentStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      await api.updateCollegeUserStatus(userId, nextStatus);
      pushToast(`User status updated to ${nextStatus}.`, 'success');
      setPendingSuspendUser(null);
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update user status.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewJoinRequest(requestId: string, decision: 'APPROVED' | 'REJECTED') {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const note = (reviewNotes[requestId] || '').trim();
      await api.reviewCollegeJoinRequest(requestId, { decision, reviewNote: note || undefined });
      const msg =
        decision === 'APPROVED'
          ? 'Join request approved and user account activated.'
          : 'Join request rejected.';
      setSuccess(msg);
      pushToast(msg, 'success');
      await loadJoinRequests();
      if (decision === 'APPROVED') {
        onRefresh();
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to review join request.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const validationError = validatePriorityThresholds(cfg);
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy(true);
    try {
      await api.updatePriorityConfig(cfg);
      const msg = 'College priority thresholds and SLA targets updated.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to save priority settings.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEscalationSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.updateEscalationSettings(escSettings);
      const msg = 'Escalation and college operational policy settings saved.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to save escalation settings.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleEscalateOverdue() {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await api.escalateOverdue();
      const msg =
        res.escalatedCount > 0
          ? `Escalation sweep completed: notified assignees on ${res.escalatedCount} overdue/critical open issue(s).`
          : 'No open overdue or critical issues required escalation.';
      setSuccess(msg);
      pushToast(msg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Escalation sweep failed.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 cp-enter">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
            College Customization &amp; Directory
          </h2>
          <p className="text-sm text-[#718078] dark:text-[#9EB0A6] mt-0.5">
            {college.name} · Institution Code:{' '}
            <span className="font-mono font-semibold text-[#17231D] dark:text-[#F0F5F2]">
              {college.institutionCode}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EDF2EF] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg">
          {(
            [
              { id: 'branding', label: 'Branding & Details' },
              { id: 'structure', label: 'Buildings & Depts' },
              { id: 'categories', label: 'Issue Categories' },
              { id: 'users', label: `Users (${users.length})` },
              {
                id: 'requests',
                label: `Join Requests (${joinRequests.filter((r) => r.status === 'PENDING').length})`,
              },
              { id: 'rules', label: 'Escalation & SLA' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                if (item.id === 'requests') loadJoinRequests();
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                tab === item.id
                  ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}
      {success && <InlineAlert tone="success" message={success} onDismiss={() => setSuccess(null)} />}

      {/* TAB 1: BRANDING & DETAILS */}
      {tab === 'branding' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section className={`${CARD_CLASS} p-6 space-y-4`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <span>College Logo</span>
            </h3>
            <p className="text-xs text-[#718078] dark:text-[#9EB0A6] leading-relaxed">
              Upload your institution crest or logo (PNG, JPEG, or WebP, max 5 MB). Shown in the workspace header for all members of your college.
            </p>

            {college.logoFilename ? (
              <div className="space-y-3">
                <div className="w-32 h-32 rounded-xl overflow-hidden border border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#101815] flex items-center justify-center p-2">
                  <AuthorizedImage
                    filename={college.logoFilename}
                    alt={`${college.name} logo`}
                    className="max-w-full max-h-full object-contain"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#CBD6D0] dark:border-[#2C3E35] rounded-lg text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5 text-[#087B50]" aria-hidden="true" />
                    <span>{uploadingLogo ? 'Uploading...' : 'Replace Logo'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleLogoUpload}
                      disabled={uploadingLogo}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={uploadingLogo}
                    onClick={() => setConfirmDeleteLogo(true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 rounded-lg text-xs font-semibold"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            ) : (
              <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl border border-dashed border-[#CBD6D0] dark:border-[#2C3E35] bg-[#F7F9F8] dark:bg-[#101815] hover:border-[#087B50] cursor-pointer transition-colors text-center">
                {uploadingLogo ? (
                  <Loader2 className="w-6 h-6 animate-spin text-[#087B50]" aria-hidden="true" />
                ) : (
                  <ImagePlus className="w-6 h-6 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                )}
                <span className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  {uploadingLogo ? 'Uploading Logo...' : 'Upload College Logo'}
                </span>
                <span className="text-[11px] text-[#718078] dark:text-[#9EB0A6]">
                  PNG, JPEG, or WebP · Max 5 MB
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleLogoUpload}
                  disabled={uploadingLogo}
                  className="sr-only"
                />
              </label>
            )}
          </section>

          <form onSubmit={handleSaveProfile} className={`lg:col-span-2 ${CARD_CLASS} p-6 space-y-4`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
              Institution Name &amp; Campus Details
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                  College Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={120}
                  value={collegeName}
                  onChange={(e) => setCollegeName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                  Support Email
                </label>
                <input
                  type="email"
                  value={supportEmail}
                  onChange={(e) => setSupportEmail(e.target.value)}
                  placeholder="facilities@college.edu"
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                  Campus Tagline / Operations Note
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="e.g. 24/7 Facilities & IT Support Desk"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                  Website URL
                </label>
                <input
                  type="url"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://www.college.edu"
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-[#718078] dark:text-[#9EB0A6] mb-1">
                Campus Address
              </label>
              <input
                type="text"
                maxLength={240}
                value={campusAddress}
                onChange={(e) => setCampusAddress(e.target.value)}
                placeholder="100 University Ave, Building A"
                className={INPUT_CLASS}
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              {busy ? 'Saving...' : 'Save College Details'}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: BUILDINGS & DEPARTMENTS (ADD / EDIT / DELETE) */}
      {tab === 'structure' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className={`${CARD_CLASS} p-6 space-y-4`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <span>Campus Buildings ({buildings.length})</span>
            </h3>

            <form onSubmit={handleAddBuilding} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={bldgName}
                onChange={(e) => setBldgName(e.target.value)}
                placeholder="Building name"
                className={INPUT_CLASS}
              />
              <input
                type="text"
                value={bldgLoc}
                onChange={(e) => setBldgLoc(e.target.value)}
                placeholder="Floors / zone details"
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Building</span>
              </button>
            </form>

            <ul className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border-t border-[#DDE5E0] dark:border-[#26352E]">
              {buildings.map((b) => (
                <li key={b.buildingId} className="py-2.5">
                  {editingBldgId === b.buildingId ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!busy && editBldgName.trim().length >= 2) {
                          handleSaveBuildingEdit(b.buildingId);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' && !busy) setEditingBldgId(null);
                      }}
                      className="space-y-2"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          minLength={2}
                          value={editBldgName}
                          onChange={(e) => setEditBldgName(e.target.value)}
                          className={INPUT_CLASS}
                        />
                        <input
                          type="text"
                          value={editBldgLoc}
                          onChange={(e) => setEditBldgLoc(e.target.value)}
                          placeholder="Location details"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={busy || editBldgName.trim().length < 2}
                          className="px-2.5 py-1 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors"
                        >
                          {busy ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setEditingBldgId(null)}
                          className="px-2.5 py-1 text-xs text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#17231D] dark:text-[#F0F5F2]">
                          {b.name}
                        </div>
                        <div className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                          {b.locationDetails || 'No location details'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBldgId(b.buildingId);
                            setEditBldgName(b.name);
                            setEditBldgLoc(b.locationDetails || '');
                          }}
                          aria-label={`Edit ${b.name}`}
                          className="p-1.5 text-[#718078] hover:text-[#087B50] rounded-md"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteBuilding(b)}
                          aria-label={`Delete ${b.name}`}
                          className="p-1.5 text-[#718078] hover:text-red-700 dark:hover:text-red-400 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className={`${CARD_CLASS} p-6 space-y-4`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
              Maintenance &amp; Operations Departments ({departments.length})
            </h3>

            <form onSubmit={handleAddDepartment} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                placeholder="Department name"
                className={INPUT_CLASS}
              />
              <input
                type="text"
                value={deptDesc}
                onChange={(e) => setDeptDesc(e.target.value)}
                placeholder="Responsibilities"
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Dept</span>
              </button>
            </form>

            <ul className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] border-t border-[#DDE5E0] dark:border-[#26352E]">
              {departments.map((d) => (
                <li key={d.departmentId} className="py-2.5">
                  {editingDeptId === d.departmentId ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!busy && editDeptName.trim().length >= 2) {
                          handleSaveDepartmentEdit(d.departmentId);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' && !busy) setEditingDeptId(null);
                      }}
                      className="space-y-2"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          minLength={2}
                          value={editDeptName}
                          onChange={(e) => setEditDeptName(e.target.value)}
                          className={INPUT_CLASS}
                        />
                        <input
                          type="text"
                          value={editDeptDesc}
                          onChange={(e) => setEditDeptDesc(e.target.value)}
                          placeholder="Responsibilities"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={busy || editDeptName.trim().length < 2}
                          className="px-2.5 py-1 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors"
                        >
                          {busy ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setEditingDeptId(null)}
                          className="px-2.5 py-1 text-xs text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#17231D] dark:text-[#F0F5F2]">
                          {d.name}
                        </div>
                        <div className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                          {d.description || 'No description'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDeptId(d.departmentId);
                            setEditDeptName(d.name);
                            setEditDeptDesc(d.description || '');
                          }}
                          aria-label={`Edit ${d.name}`}
                          className="p-1.5 text-[#718078] hover:text-[#087B50] rounded-md"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteDepartment(d)}
                          aria-label={`Delete ${d.name}`}
                          className="p-1.5 text-[#718078] hover:text-red-700 dark:hover:text-red-400 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* TAB 3: ISSUE CATEGORIES */}
      {tab === 'categories' && (
        <form onSubmit={handleSaveCategories} className={`${CARD_CLASS} p-6 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
            <div>
              <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                <span>Issue Category Customization</span>
              </h3>
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                Customize display labels shown on complaint forms, enable or disable categories, and configure default department routing.
              </p>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              {busy ? 'Saving...' : 'Save Categories'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#DDE5E0] dark:border-[#26352E] text-[#718078] dark:text-[#9EB0A6]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Enabled</th>
                  <th className="py-2 pr-3 font-medium">Code</th>
                  <th className="py-2 pr-3 font-medium">Custom Display Label</th>
                  <th className="py-2 font-medium">Default Routing Department</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                {categories.map((cat, idx) => (
                  <tr key={cat.code}>
                    <td className="py-2.5 pr-3">
                      <input
                        type="checkbox"
                        checked={cat.enabled}
                        onChange={(e) => {
                          const next = [...categories];
                          next[idx] = { ...cat, enabled: e.target.checked };
                          setCategories(next);
                        }}
                        aria-label={`Enable ${cat.code}`}
                        className="rounded border-[#CBD6D0] text-[#087B50]"
                      />
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[#718078] dark:text-[#9EB0A6]">
                      {cat.code}
                    </td>
                    <td className="py-2.5 pr-3">
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={cat.label}
                        onChange={(e) => {
                          const next = [...categories];
                          next[idx] = { ...cat, label: e.target.value };
                          setCategories(next);
                        }}
                        className={INPUT_CLASS}
                      />
                    </td>
                    <td className="py-2.5">
                      <select
                        value={cat.defaultDepartmentId || ''}
                        onChange={(e) => {
                          const next = [...categories];
                          next[idx] = { ...cat, defaultDepartmentId: e.target.value || null };
                          setCategories(next);
                        }}
                        className={INPUT_CLASS}
                      >
                        <option value="">No default department</option>
                        {departments.map((d) => (
                          <option key={d.departmentId} value={d.departmentId}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </form>
      )}

      {/* TAB 4: COLLEGE USERS */}
      {tab === 'users' && (
        <div className="space-y-6">
          <section className={`${CARD_CLASS} p-6`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] mb-3 inline-flex items-center gap-2">
              <Users className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <span>Add Staff, Faculty, or Student Account</span>
            </h3>
            <form
              onSubmit={handleAddUser}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
            >
              <input
                type="text"
                required
                value={uName}
                onChange={(e) => setUName(e.target.value)}
                placeholder="Full name"
                className={INPUT_CLASS}
              />
              <input
                type="email"
                required
                value={uEmail}
                onChange={(e) => setUEmail(e.target.value)}
                placeholder="Email"
                className={INPUT_CLASS}
              />
              <input
                type="password"
                required
                minLength={8}
                value={uPassword}
                onChange={(e) => setUPassword(e.target.value)}
                placeholder="Temp password (8+)"
                className={INPUT_CLASS}
              />
              <select
                value={uRole}
                onChange={(e) => setURole(e.target.value as 'STUDENT' | 'FACULTY' | 'MAINTENANCE' | 'COLLEGE_ADMIN')}
                aria-label="User role"
                className={INPUT_CLASS}
              >
                <option value="MAINTENANCE">Maintenance Staff</option>
                <option value="FACULTY">Faculty</option>
                <option value="STUDENT">Student</option>
                <option value="COLLEGE_ADMIN">College Admin</option>
              </select>
              <select
                value={uDept}
                onChange={(e) => setUDept(e.target.value)}
                aria-label="User department"
                className={INPUT_CLASS}
              >
                <option value="">No department</option>
                {departments.map((d) => (
                  <option key={d.departmentId} value={d.departmentId}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                Create User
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
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Department</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
                  {users.map((u) => (
                    <tr
                      key={u.userId}
                      className="hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27]/60 transition-colors"
                    >
                      <td className="px-4 py-3 font-medium text-[#17231D] dark:text-[#F0F5F2]">
                        {u.name}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#718078] dark:text-[#9EB0A6]">
                        {u.email}
                      </td>
                      <td className="px-4 py-3 text-[#4B5B53] dark:text-[#A8B9B0]">
                        {formatRole(u.role)}
                      </td>
                      <td className="px-4 py-3 text-[#718078] dark:text-[#9EB0A6]">
                        {u.departmentName || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            u.status === 'ACTIVE'
                              ? 'text-[#087B50] dark:text-emerald-400 font-semibold'
                              : 'text-red-700 dark:text-red-400 font-semibold'
                          }
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (u.status === 'ACTIVE') {
                              setPendingSuspendUser(u);
                            } else {
                              handleToggleUserStatus(u.userId, u.status);
                            }
                          }}
                          className="text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                        >
                          {u.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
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

      {/* TAB 5: JOIN REQUESTS */}
      {tab === 'requests' && (
        <section className={`${CARD_CLASS} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-[#DDE5E0] dark:border-[#26352E] flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                College Membership Join Requests
              </h3>
            </div>
            <button
              type="button"
              disabled={loadingRequests}
              onClick={loadJoinRequests}
              className="text-xs font-semibold text-[#087B50] dark:text-emerald-400 hover:underline disabled:opacity-50"
            >
              {loadingRequests ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
          {joinRequests.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#718078] dark:text-[#9EB0A6]">
              No pending or past join requests for {college.name}.
            </div>
          ) : (
            <div className="divide-y divide-[#DDE5E0] dark:divide-[#26352E]">
              {joinRequests.map((req) => (
                <div key={req.requestId} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                        {req.name}
                      </span>
                      <span className="font-mono text-[#718078] dark:text-[#9EB0A6]">
                        {req.email}
                      </span>
                      <span className="font-semibold text-[#087B50] dark:text-emerald-400">
                        · {formatRole(req.requestedRole)}
                      </span>
                      {req.departmentName && (
                        <span className="text-[#4B5B53] dark:text-[#A8B9B0]">
                          · {req.departmentName}
                        </span>
                      )}
                    </div>
                    <p className="text-[#718078] dark:text-[#9EB0A6]">
                      Submitted {formatDateTime(req.createdAt)} · Status:{' '}
                      <strong
                        className={
                          req.status === 'APPROVED'
                            ? 'text-[#087B50] dark:text-emerald-400'
                            : req.status === 'REJECTED'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }
                      >
                        {req.status}
                      </strong>
                    </p>
                    {req.notes && (
                      <p className="text-[#4B5B53] dark:text-[#B4C4BC]">Applicant note: {req.notes}</p>
                    )}
                    {req.reviewNote && (
                      <p className="text-[#718078] dark:text-[#9EB0A6]">
                        Review note ({req.reviewedByName || 'Admin'}): {req.reviewNote}
                      </p>
                    )}
                  </div>

                  {req.status === 'PENDING' && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 lg:min-w-[340px]">
                      <input
                        type="text"
                        value={reviewNotes[req.requestId] || ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [req.requestId]: e.target.value }))
                        }
                        placeholder="Optional review note..."
                        className={INPUT_CLASS}
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReviewJoinRequest(req.requestId, 'APPROVED')}
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white font-semibold rounded-lg whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReviewJoinRequest(req.requestId, 'REJECTED')}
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

      {/* TAB 6: ESCALATION, POLICIES & PRIORITY RULES */}
      {tab === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <form onSubmit={handleSaveConfig} className={`${CARD_CLASS} p-6 space-y-5`}>
              <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                <span>Deterministic Priority Thresholds &amp; SLA Targets</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Critical Score Threshold
                  </label>
                  <input
                    type="number"
                    value={cfg.criticalThreshold}
                    onChange={(e) => setCfg({ ...cfg, criticalThreshold: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    High Score Threshold
                  </label>
                  <input
                    type="number"
                    value={cfg.highThreshold}
                    onChange={(e) => setCfg({ ...cfg, highThreshold: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Medium Score Threshold
                  </label>
                  <input
                    type="number"
                    value={cfg.mediumThreshold}
                    onChange={(e) => setCfg({ ...cfg, mediumThreshold: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Critical SLA (hrs)
                  </label>
                  <input
                    type="number"
                    value={cfg.criticalSlaHours}
                    onChange={(e) => setCfg({ ...cfg, criticalSlaHours: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    High SLA (hrs)
                  </label>
                  <input
                    type="number"
                    value={cfg.highSlaHours}
                    onChange={(e) => setCfg({ ...cfg, highSlaHours: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Medium SLA (hrs)
                  </label>
                  <input
                    type="number"
                    value={cfg.mediumSlaHours}
                    onChange={(e) => setCfg({ ...cfg, mediumSlaHours: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Low SLA (hrs)
                  </label>
                  <input
                    type="number"
                    value={cfg.lowSlaHours}
                    onChange={(e) => setCfg({ ...cfg, lowSlaHours: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Teaching Impact Bonus
                  </label>
                  <input
                    type="number"
                    value={cfg.teachingImpactBonus}
                    onChange={(e) => setCfg({ ...cfg, teachingImpactBonus: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Recurrence Bonus
                  </label>
                  <input
                    type="number"
                    value={cfg.recurrenceBonus}
                    onChange={(e) => setCfg({ ...cfg, recurrenceBonus: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Overdue SLA Bonus
                  </label>
                  <input
                    type="number"
                    value={cfg.overdueBonus}
                    onChange={(e) => setCfg({ ...cfg, overdueBonus: Number(e.target.value) })}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                Save Priority Configuration
              </button>
            </form>

            {/* College Operational Policies & Escalation Settings */}
            <form onSubmit={handleSaveEscalationSettings} className={`${CARD_CLASS} p-6 space-y-4`}>
              <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                College Escalation &amp; Operational Policies
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-[#718078] dark:text-[#9EB0A6] mb-1">
                    Auto-Escalate Overdue Threshold (hours)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={escSettings.autoEscalateHoursOverdue}
                    onChange={(e) =>
                      setEscSettings({
                        ...escSettings,
                        autoEscalateHoursOverdue: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className={`${INPUT_CLASS} font-mono`}
                  />
                </div>
              </div>
              <div className="space-y-2.5 text-xs">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={escSettings.requirePhotoForResolution}
                    onChange={(e) =>
                      setEscSettings({
                        ...escSettings,
                        requirePhotoForResolution: e.target.checked,
                      })
                    }
                    className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                  />
                  <span>
                    <strong className="block font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      Require resolution photo evidence before marking issues Resolved
                    </strong>
                    <span className="text-[#718078] dark:text-[#9EB0A6]">
                      Enforced on the server — technicians must attach a verification photo before closing work.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={escSettings.notifyAdminOnCritical}
                    onChange={(e) =>
                      setEscSettings({
                        ...escSettings,
                        notifyAdminOnCritical: e.target.checked,
                      })
                    }
                    className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                  />
                  <span>
                    <strong className="block font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      Alert College Admins on Critical &amp; Safety issues
                    </strong>
                    <span className="text-[#718078] dark:text-[#9EB0A6]">
                      Generates immediate escalation notifications when critical complaints are submitted.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={escSettings.allowStudentSelfRegister}
                    onChange={(e) =>
                      setEscSettings({
                        ...escSettings,
                        allowStudentSelfRegister: e.target.checked,
                      })
                    }
                    className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                  />
                  <span>
                    <strong className="block font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      Allow instant self-registration using Institution Code
                    </strong>
                    <span className="text-[#718078] dark:text-[#9EB0A6]">
                      When disabled, new users must submit a Join Request for manual admin approval.
                    </span>
                  </span>
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                Save Operational Policies
              </button>
            </form>
          </div>

          <section className={`${CARD_CLASS} p-6 space-y-3 h-fit`}>
            <h3 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2] inline-flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Overdue &amp; Critical Escalation</span>
            </h3>
            <p className="text-xs text-[#718078] dark:text-[#9EB0A6] leading-relaxed">
              Run an immediate escalation sweep across your college to bump priority on open past-SLA issues and notify assigned maintenance staff.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={handleEscalateOverdue}
              className="w-full py-2.5 px-4 bg-[#17231D] hover:bg-[#064E3B] dark:bg-[#24352D] dark:hover:bg-[#087B50] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              Escalate Overdue &amp; Critical Issues
            </button>
          </section>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingSuspendUser)}
        title="Suspend User Account?"
        description={
          pendingSuspendUser
            ? `Suspending ${pendingSuspendUser.name} (${pendingSuspendUser.email}) will immediately revoke their active sessions and block sign-in until reactivated.`
            : ''
        }
        confirmLabel="Suspend User"
        tone="danger"
        busy={busy}
        onCancel={() => setPendingSuspendUser(null)}
        onConfirm={() => {
          if (pendingSuspendUser) {
            handleToggleUserStatus(pendingSuspendUser.userId, 'ACTIVE');
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteBuilding)}
        title="Delete Campus Building?"
        description={
          pendingDeleteBuilding
            ? `Delete "${pendingDeleteBuilding.name}"? Buildings linked to existing issues or preventive schedules cannot be deleted.`
            : ''
        }
        confirmLabel="Delete Building"
        tone="danger"
        busy={busy}
        onCancel={() => setPendingDeleteBuilding(null)}
        onConfirm={handleDeleteBuilding}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteDepartment)}
        title="Delete Department?"
        description={
          pendingDeleteDepartment
            ? `Delete "${pendingDeleteDepartment.name}"? Departments with assigned staff or issues cannot be deleted.`
            : ''
        }
        confirmLabel="Delete Department"
        tone="danger"
        busy={busy}
        onCancel={() => setPendingDeleteDepartment(null)}
        onConfirm={handleDeleteDepartment}
      />

      <ConfirmDialog
        open={confirmDeleteLogo}
        title="Remove College Logo?"
        description="This removes your institution logo from the workspace header until a new logo is uploaded."
        confirmLabel="Remove Logo"
        tone="danger"
        busy={uploadingLogo}
        onCancel={() => setConfirmDeleteLogo(false)}
        onConfirm={handleDeleteLogo}
      />
    </div>
  );
}
