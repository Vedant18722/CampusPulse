import React, { useEffect, useState } from 'react';
import { Bell, Eye, EyeOff, KeyRound, Loader2, Palette, ShieldCheck, User as UserIcon } from 'lucide-react';
import type { Department, NotificationPreferences, PublicUser } from '../shared/types';
import { validatePasswordStrength } from '../shared/validation';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { ThemeToggle } from '../lib/theme';
import { useToast } from './ToastProvider';
import { formatRole, InlineAlert } from './UiPrimitives';

interface ProfileSettingsViewProps {
  user: PublicUser & { isDemoAccount: boolean };
  departments: Department[];
  notificationPreferences: NotificationPreferences;
  onUserUpdated: (user: PublicUser & { isDemoAccount: boolean }) => void;
  onNotificationPreferencesUpdated: (prefs: NotificationPreferences) => void;
}

const CARD_CLASS =
  'bg-white dark:bg-[#18221D] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl';

const INPUT_CLASS =
  'w-full px-3 py-2 text-sm rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#8E9F96] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50] transition-colors';

export function ProfileSettingsView({
  user,
  departments,
  notificationPreferences,
  onUserUpdated,
  onNotificationPreferencesUpdated,
}: ProfileSettingsViewProps) {
  const { pushToast } = useToast();

  // Account Profile Form
  const [name, setName] = useState(user.name);
  const [departmentId, setDepartmentId] = useState(user.departmentId || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);

  // Password Change Form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  // Notification Preferences Form
  const [prefs, setPrefs] = useState<NotificationPreferences>(notificationPreferences);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  useEffect(() => {
    setName(user.name);
    setDepartmentId(user.departmentId || '');
  }, [user]);

  useEffect(() => {
    setPrefs(notificationPreferences);
  }, [notificationPreferences]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);
    if (name.trim().length < 2) {
      setProfileError('Full name must be at least 2 characters.');
      return;
    }

    setSavingProfile(true);
    try {
      const payload: { name: string; departmentId?: string | null } = {
        name: name.trim(),
      };
      if (user.role !== 'SUPER_ADMIN') {
        payload.departmentId = departmentId || null;
      }
      const res = await api.updateProfile(payload);
      onUserUpdated(res.user);
      const msg = 'Account profile updated and saved.';
      setProfileSuccess(msg);
      pushToast(msg, 'success');
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to update profile.');
      setProfileError(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    const strengthCheck = validatePasswordStrength(newPassword);
    if (!strengthCheck.valid) {
      setPasswordError(strengthCheck.message);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await api.changePassword({
        currentPassword,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess(res.message);
      pushToast('Password changed successfully.', 'success');
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Unable to change password.');
      setPasswordError(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSavePrefs(e: React.FormEvent) {
    e.preventDefault();
    setPrefsError(null);
    setSavingPrefs(true);
    try {
      const res = await api.updateNotificationPreferences(prefs);
      onNotificationPreferencesUpdated(res.preferences);
      pushToast('Notification preferences saved.', 'success');
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Unable to save notification preferences.');
      setPrefsError(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingPrefs(false);
    }
  }

  const profileUnchanged =
    name.trim() === user.name &&
    (user.role === 'SUPER_ADMIN' || (departmentId || '') === (user.departmentId || ''));

  return (
    <div className="space-y-6 cp-enter">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[#17231D] dark:text-[#F0F5F2]">
          Profile &amp; Account Settings
        </h1>
        <p className="text-sm text-[#718078] dark:text-[#9EB0A6] mt-0.5">
          Manage your account profile, security password, display theme, and alert preferences.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column: Account Details + Security */}
        <div className="lg:col-span-2 space-y-6">
          <form onSubmit={handleSaveProfile} className={`${CARD_CLASS} p-6 space-y-4`}>
            <div className="flex items-center gap-2 pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <UserIcon className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Personal Information
              </h2>
            </div>

            {profileError && (
              <InlineAlert
                tone="error"
                message={profileError}
                onDismiss={() => setProfileError(null)}
              />
            )}
            {profileSuccess && (
              <InlineAlert
                tone="success"
                message={profileSuccess}
                onDismiss={() => setProfileSuccess(null)}
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="profile-name"
                  className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1"
                >
                  Full Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="profile-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="profile-email"
                  className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1"
                >
                  Email Address
                </label>
                <input
                  id="profile-email"
                  type="email"
                  value={user.email}
                  disabled
                  className={`${INPUT_CLASS} opacity-65 cursor-not-allowed font-mono`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="profile-role"
                  className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1"
                >
                  Assigned Role
                </label>
                <input
                  id="profile-role"
                  type="text"
                  value={`${formatRole(user.role)}${user.collegeName ? ` · ${user.collegeName}` : ''}`}
                  disabled
                  className={`${INPUT_CLASS} opacity-65 cursor-not-allowed`}
                />
              </div>

              {user.role !== 'SUPER_ADMIN' && (
                <div>
                  <label
                    htmlFor="profile-department"
                    className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1"
                  >
                    Department
                  </label>
                  <select
                    id="profile-department"
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="">No department selected</option>
                    {departments.map((d) => (
                      <option key={d.departmentId} value={d.departmentId}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="pt-1 flex items-center justify-between gap-3">
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                Changes take effect immediately across your workspace and submitted tickets.
              </p>
              <button
                type="submit"
                disabled={savingProfile || profileUnchanged || name.trim().length < 2}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
              </button>
            </div>
          </form>

          {/* Security & Password Section */}
          <form onSubmit={handleChangePassword} className={`${CARD_CLASS} p-6 space-y-4`}>
            <div className="flex items-center gap-2 pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <KeyRound className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Password &amp; Session Security
              </h2>
            </div>

            {user.isDemoAccount ? (
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 px-4 py-3 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Demo Sandbox Account Protection</p>
                  <p className="mt-0.5 leading-relaxed">
                    You are signed into an isolated Demo Sandbox persona. Password updates are disabled for demo personas; register or sign into a real institutional account to manage credentials.
                  </p>
                </div>
              </div>
            ) : (
              <>
                {passwordError && (
                  <InlineAlert
                    tone="error"
                    message={passwordError}
                    onDismiss={() => setPasswordError(null)}
                  />
                )}
                {passwordSuccess && (
                  <InlineAlert
                    tone="success"
                    message={passwordSuccess}
                    onDismiss={() => setPasswordSuccess(null)}
                  />
                )}

                <div>
                  <label
                    htmlFor="current-password"
                    className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1"
                  >
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      id="current-password"
                      type={showCurrentPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className={`${INPUT_CLASS} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPassword((v) => !v)}
                      aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
                    >
                      {showCurrentPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="new-password"
                      className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1"
                    >
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="8+ chars, uppercase, lowercase, number"
                        className={`${INPUT_CLASS} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((v) => !v)}
                        aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718078] hover:text-[#17231D] dark:hover:text-[#F0F5F2]"
                      >
                        {showNewPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="confirm-password"
                      className="block text-xs font-medium text-[#4B5B53] dark:text-[#B4C4BC] mb-1"
                    >
                      Confirm New Password
                    </label>
                    <input
                      id="confirm-password"
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between gap-3">
                  <p className="text-xs text-[#718078] dark:text-[#9EB0A6]">
                    Updating your password signs out other active sessions automatically.
                  </p>
                  <button
                    type="submit"
                    disabled={savingPassword || !currentPassword || newPassword.length < 8}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#17231D] hover:bg-[#064E3B] dark:bg-[#087B50] dark:hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                  >
                    {savingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                    <span>{savingPassword ? 'Updating...' : 'Update Password'}</span>
                  </button>
                </div>
              </>
            )}
          </form>
        </div>

        {/* Right column: Theme + Notification Preferences */}
        <div className="space-y-6">
          <section className={`${CARD_CLASS} p-6 space-y-4`}>
            <div className="flex items-center gap-2 pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <Palette className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Display Appearance
              </h2>
            </div>
            <p className="text-xs text-[#718078] dark:text-[#9EB0A6] leading-relaxed">
              Choose Light, Dark, or System appearance. Your theme preference is saved automatically.
            </p>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#17231D] dark:text-[#D5E1DA]">Theme Mode</span>
              <ThemeToggle variant="segmented" />
            </div>
          </section>

          <form onSubmit={handleSavePrefs} className={`${CARD_CLASS} p-6 space-y-4`}>
            <div className="flex items-center gap-2 pb-3 border-b border-[#DDE5E0] dark:border-[#26352E]">
              <Bell className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Notification Preferences
              </h2>
            </div>

            {prefsError && (
              <InlineAlert
                tone="error"
                message={prefsError}
                onDismiss={() => setPrefsError(null)}
              />
            )}

            <div className="space-y-2.5 text-xs">
              {(
                [
                  { key: 'statusUpdates', label: 'Issue status changes & updates' },
                  { key: 'assignments', label: 'New task assignments & dispatches' },
                  { key: 'escalations', label: 'Overdue SLA & critical escalations' },
                  { key: 'maintenanceReminders', label: 'Preventive maintenance reminders' },
                  { key: 'feedbackUpdates', label: 'Resolution feedback & ratings' },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-3 py-1 cursor-pointer"
                >
                  <span className="text-[#17231D] dark:text-[#D5E1DA]">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={prefs[item.key]}
                    onChange={(e) =>
                      setPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="accent-[#087B50] h-4 w-4"
                  />
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={savingPrefs}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              {savingPrefs && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>{savingPrefs ? 'Saving Preferences...' : 'Save Preferences'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
