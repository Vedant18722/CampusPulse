import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  ExternalLink,
  Loader2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationCategory,
  type NotificationPreferences,
  type NotificationRecord,
  type UserRole,
} from '../shared/types';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import { formatDateTime, InlineAlert } from './UiPrimitives';

interface NotificationCenterProps {
  open: boolean;
  onClose: () => void;
  userRole: UserRole;
  notifications: NotificationRecord[];
  unreadCount: number;
  preferences: NotificationPreferences;
  onOpenIssue: (issueId: string) => void;
  onOpenPreventive?: () => void;
  onUpdated: (next: {
    notifications: NotificationRecord[];
    unreadCount: number;
    preferences: NotificationPreferences;
  }) => void;
}

const CATEGORY_LABELS: Record<NotificationCategory | 'ALL', string> = {
  ALL: 'All Types',
  STATUS_UPDATE: 'Status Updates',
  ASSIGNMENT: 'Assignments',
  ESCALATION: 'Escalations',
  MAINTENANCE: 'Preventive Maintenance',
  FEEDBACK: 'Feedback',
  SYSTEM: 'System',
};

const CATEGORY_TEXT_CLASS: Record<NotificationCategory, string> = {
  STATUS_UPDATE: 'text-[#087B50] dark:text-emerald-400',
  ASSIGNMENT: 'text-sky-700 dark:text-sky-400',
  ESCALATION: 'text-red-700 dark:text-red-400',
  MAINTENANCE: 'text-amber-700 dark:text-amber-400',
  FEEDBACK: 'text-violet-700 dark:text-violet-400',
  SYSTEM: 'text-[#4B5B53] dark:text-[#A8B9B0]',
};

export function NotificationCenter({
  open,
  onClose,
  userRole,
  notifications,
  unreadCount,
  preferences,
  onOpenIssue,
  onOpenPreventive,
  onUpdated,
}: NotificationCenterProps) {
  const { pushToast } = useToast();
  const [activeTab, setActiveTab] = useState<'feed' | 'preferences'>('feed');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<NotificationCategory | 'ALL'>('ALL');
  const [filteredItems, setFilteredItems] = useState<NotificationRecord[]>(notifications);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [localPrefs, setLocalPrefs] = useState<NotificationPreferences>(
    preferences || DEFAULT_NOTIFICATION_PREFERENCES
  );
  const [error, setError] = useState<string | null>(null);
  const lastHydratedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    setLocalPrefs(preferences || DEFAULT_NOTIFICATION_PREFERENCES);
  }, [preferences]);

  useEffect(() => {
    lastHydratedAtRef.current = Date.now();
    if (!unreadOnly && categoryFilter === 'ALL') {
      setFilteredItems(notifications);
    }
  }, [notifications, unreadOnly, categoryFilter]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const isDefaultFilter = !unreadOnly && categoryFilter === 'ALL';
    // Skip redundant fetch if workspace just hydrated default notifications within 15s
    if (isDefaultFilter && Date.now() - lastHydratedAtRef.current < 15_000) {
      setFilteredItems(notifications);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getNotifications(
        {
          unreadOnly,
          category: categoryFilter,
        },
        controller.signal
      )
      .then((res) => {
        if (!active) return;
        setFilteredItems(res.notifications);
        if (isDefaultFilter) {
          lastHydratedAtRef.current = Date.now();
          onUpdated({
            notifications: res.notifications,
            unreadCount: res.unreadCount,
            preferences: res.preferences,
          });
        }
      })
      .catch((err: unknown) => {
        if (active && !controller.signal.aborted) {
          setError(getErrorMessage(err, 'Unable to load notifications.'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, unreadOnly, categoryFilter]);

  if (!open) return null;

  async function refreshAll() {
    try {
      const [allRes, filteredRes] = await Promise.all([
        api.getNotifications(),
        unreadOnly || categoryFilter !== 'ALL'
          ? api.getNotifications({ unreadOnly, category: categoryFilter })
          : Promise.resolve(null),
      ]);
      onUpdated({
        notifications: allRes.notifications,
        unreadCount: allRes.unreadCount,
        preferences: allRes.preferences,
      });
      setFilteredItems(filteredRes ? filteredRes.notifications : allRes.notifications);
    } catch {
      // ignore secondary refresh error
    }
  }

  async function handleMarkRead(notificationId: string) {
    if (markingId === notificationId) return;
    setMarkingId(notificationId);
    try {
      await api.markNotificationRead(notificationId);
      await refreshAll();
    } catch (err: unknown) {
      pushToast(getErrorMessage(err, 'Unable to mark notification as read.'), 'error');
    } finally {
      setMarkingId((prev) => (prev === notificationId ? null : prev));
    }
  }

  async function handleMarkAllRead() {
    if (markingAll) return;
    setMarkingAll(true);
    try {
      await api.markAllNotificationsRead();
      await refreshAll();
      pushToast('All notifications marked as read.', 'info');
    } catch (err: unknown) {
      pushToast(getErrorMessage(err, 'Unable to update notifications.'), 'error');
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setSavingPrefs(true);
    setError(null);
    try {
      const res = await api.updateNotificationPreferences(localPrefs);
      onUpdated({
        notifications,
        unreadCount,
        preferences: res.preferences,
      });
      pushToast('Notification preferences saved.', 'success');
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to save notification preferences.');
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingPrefs(false);
    }
  }

  return (
    <div className="bg-white dark:bg-[#18221D] border-b border-[#DDE5E0] dark:border-[#26352E] px-4 sm:px-6 py-4">
      <div className="max-w-5xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#17231D] dark:text-[#F0F5F2]">
              Notification Center
            </h2>
            <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
              {unreadCount} unread
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-[#EDF2EF] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('feed')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  activeTab === 'feed'
                    ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                    : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                }`}
              >
                Activity
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('preferences')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  activeTab === 'preferences'
                    ? 'bg-white dark:bg-[#18221D] text-[#087B50] dark:text-emerald-400 shadow-xs'
                    : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                <span>Preferences</span>
              </button>
            </div>

            {activeTab === 'feed' && unreadCount > 0 && (
              <button
                type="button"
                disabled={markingAll}
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#087B50] dark:text-emerald-400 hover:bg-[#E8F5EE] dark:hover:bg-[#087B50]/20 disabled:opacity-50 rounded-lg transition-colors"
              >
                {markingAll ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{markingAll ? 'Updating...' : 'Mark all read'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Notification Center"
              className="p-1.5 text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] rounded-lg"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}

        {activeTab === 'feed' ? (
          <div className="space-y-3">
            {/* Filter Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter notifications by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as NotificationCategory | 'ALL')}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2]"
                >
                  {(Object.keys(CATEGORY_LABELS) as (NotificationCategory | 'ALL')[]).map((key) => (
                    <option key={key} value={key}>
                      {CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1.5 text-xs text-[#4B5B53] dark:text-[#A8B9B0] cursor-pointer px-2 py-1">
                  <input
                    type="checkbox"
                    checked={unreadOnly}
                    onChange={(e) => setUnreadOnly(e.target.checked)}
                    className="rounded border-[#CBD6D0] text-[#087B50]"
                  />
                  <span>Unread only</span>
                </label>
              </div>

              <span className="text-xs font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
                Showing {filteredItems.length} notification{filteredItems.length === 1 ? '' : 's'}
              </span>
            </div>

            {loading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#718078] dark:text-[#9EB0A6]">
                <Loader2 className="w-4 h-4 animate-spin text-[#087B50]" aria-hidden="true" />
                <span>Loading notifications...</span>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#718078] dark:text-[#9EB0A6] border border-[#DDE5E0] dark:border-[#26352E] rounded-xl bg-[#F7F9F8] dark:bg-[#101815]">
                {unreadOnly || categoryFilter !== 'ALL'
                  ? 'No notifications match your current filter.'
                  : 'No notifications yet. Activity updates will appear here.'}
              </div>
            ) : (
              <ul className="divide-y divide-[#DDE5E0] dark:divide-[#26352E] max-h-72 overflow-y-auto border border-[#DDE5E0] dark:border-[#26352E] rounded-xl">
                {filteredItems.map((n) => (
                  <li
                    key={n.notificationId}
                    className={`px-4 py-3 flex items-start justify-between gap-3 text-xs ${
                      n.read
                        ? 'bg-white dark:bg-[#18221D] text-[#718078] dark:text-[#9EB0A6]'
                        : 'bg-[#E8F5EE]/45 dark:bg-[#087B50]/15 text-[#17231D] dark:text-[#F0F5F2]'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className={`font-semibold ${CATEGORY_TEXT_CLASS[n.category]}`}>
                          {CATEGORY_LABELS[n.category]}
                        </span>
                        <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">·</span>
                        <span className="font-mono text-[#718078] dark:text-[#9EB0A6] tabular-nums">
                          {formatDateTime(n.createdAt)}
                        </span>
                        {n.issueId && (
                          <>
                            <span className="text-[#CBD6D0] dark:text-[#2C3E35]" aria-hidden="true">·</span>
                            <span className="font-mono text-[#4B5B53] dark:text-[#B4C4BC]">
                              {n.issueId}
                            </span>
                          </>
                        )}
                      </div>
                      <p className={n.read ? 'font-normal leading-relaxed' : 'font-semibold leading-relaxed'}>
                        {n.message}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
                      {n.issueId && userRole !== 'SUPER_ADMIN' && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!n.read) {
                              await handleMarkRead(n.notificationId);
                            }
                            onOpenIssue(n.issueId!);
                          }}
                          className="inline-flex items-center gap-1 text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                        >
                          <span>Open Issue</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                      {!n.issueId &&
                        n.category === 'MAINTENANCE' &&
                        onOpenPreventive &&
                        (userRole === 'COLLEGE_ADMIN' || userRole === 'MAINTENANCE') && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!n.read) {
                                await handleMarkRead(n.notificationId);
                              }
                              onOpenPreventive();
                            }}
                            className="inline-flex items-center gap-1 text-[#087B50] dark:text-emerald-400 hover:underline font-semibold"
                          >
                            <span>View Schedule</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                      {!n.read && (
                        <button
                          type="button"
                          disabled={markingId === n.notificationId || markingAll}
                          onClick={() => handleMarkRead(n.notificationId)}
                          className="inline-flex items-center gap-1 text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] disabled:opacity-50"
                        >
                          {markingId === n.notificationId ? (
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>{markingId === n.notificationId ? 'Saving...' : 'Mark read'}</span>
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <form
            onSubmit={handleSavePreferences}
            className="border border-[#DDE5E0] dark:border-[#26352E] rounded-xl p-4 bg-[#F7F9F8] dark:bg-[#101815] space-y-4"
          >
            <div>
              <h3 className="text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                Delivery Preferences
              </h3>
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6] mt-0.5">
                Choose which event categories generate in-app notifications for your account. System alerts remain enabled.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {(
                [
                  {
                    key: 'statusUpdates',
                    label: 'Issue Status Updates',
                    desc: 'Progress changes, info requests, and resolution confirmations.',
                  },
                  {
                    key: 'assignments',
                    label: 'Task Assignments',
                    desc: 'New technician dispatches and department assignments.',
                  },
                  {
                    key: 'escalations',
                    label: 'Critical & SLA Escalations',
                    desc: 'Safety hazards and overdue SLA escalation alerts.',
                  },
                  {
                    key: 'maintenanceReminders',
                    label: 'Preventive Maintenance',
                    desc: 'Scheduled inspections, due reminders, and completions.',
                  },
                  {
                    key: 'feedbackUpdates',
                    label: 'Resolution Feedback',
                    desc: 'Reporter satisfaction ratings and written reviews.',
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 p-3 rounded-lg border border-[#DDE5E0] dark:border-[#26352E] bg-white dark:bg-[#18221D] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={localPrefs[item.key]}
                    onChange={(e) =>
                      setLocalPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="mt-0.5 rounded border-[#CBD6D0] text-[#087B50]"
                  />
                  <span>
                    <strong className="block font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                      {item.label}
                    </strong>
                    <span className="text-[#718078] dark:text-[#9EB0A6]">{item.desc}</span>
                  </span>
                </label>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={savingPrefs}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {savingPrefs && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                <span>{savingPrefs ? 'Saving...' : 'Save Preferences'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
