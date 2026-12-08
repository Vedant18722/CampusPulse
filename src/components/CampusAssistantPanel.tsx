import React, { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, Send, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import type { AssistantMessage, PublicUser } from '../shared/types';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useToast } from './ToastProvider';
import { ConfirmDialog, formatDateTime, formatRole, InlineAlert } from './UiPrimitives';

interface CampusAssistantPanelProps {
  open: boolean;
  onClose: () => void;
  user: PublicUser;
}

function getQuickPrompts(role: PublicUser['role']): string[] {
  if (role === 'STUDENT') {
    return [
      'How do I submit a campus issue and what happens next?',
      'What is the current status of my submitted issues?',
      'What do the issue statuses and SLA targets mean?',
      'How do I confirm or reopen a resolved issue?',
    ];
  }
  if (role === 'FACULTY') {
    return [
      'How are classroom and lab issues prioritized?',
      'Summarize the status of my reported issues.',
      'Which buildings and departments are available at my college?',
      'What should I include when reporting an urgent AV failure?',
    ];
  }
  if (role === 'MAINTENANCE') {
    return [
      'Summarize my current active tasks and due dates.',
      'Which preventive maintenance inspections are assigned to me?',
      'What evidence or notes are required before marking an issue resolved?',
      'How are SLA targets configured at this college?',
    ];
  }
  if (role === 'COLLEGE_ADMIN') {
    return [
      'Give me an operational summary of our current backlog and hotspots.',
      'Which recurring campus infrastructure issues need preventive schedules?',
      'Explain how escalation thresholds and SLA rules work.',
      'How do I export filtered CSV or PDF operations reports?',
    ];
  }
  return [
    'Summarize the institutions currently registered on the platform.',
    'How does multi-college isolation work in CampusPulse?',
    'How do I review and approve an institution onboarding request?',
  ];
}

export function CampusAssistantPanel({ open, onClose, user }: CampusAssistantPanelProps) {
  const { pushToast } = useToast();
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || confirmClearOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, confirmClearOpen, onClose]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingHistory(true);
    setError(null);
    api
      .getAssistantMessages()
      .then((res) => {
        if (active) setMessages(res.messages);
      })
      .catch((err: unknown) => {
        if (active) setError(getErrorMessage(err, 'Unable to load conversation history.'));
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [open, user.userId]);

  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending, open]);

  if (!open) return null;

  const quickPrompts = getQuickPrompts(user.role);

  async function handleSend(textToSend?: string) {
    const trimmed = (textToSend ?? input).trim();
    if (trimmed.length < 2 || sending) return;
    setSending(true);
    setError(null);
    if (!textToSend) setInput('');
    try {
      const res = await api.sendAssistantMessage(trimmed);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Campus AI Assistant could not respond right now.');
      setError(msg);
      if (!textToSend) setInput(trimmed);
    } finally {
      setSending(false);
    }
  }

  async function handleClear() {
    if (clearing || messages.length === 0) return;
    setClearing(true);
    setError(null);
    try {
      await api.clearAssistantMessages();
      setMessages([]);
      setConfirmClearOpen(false);
      pushToast('Assistant conversation history cleared.', 'info');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to clear conversation history.'));
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label="Campus AI Assistant">
      <div
        className="fixed inset-0 bg-[#101815]/50 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <aside className="relative z-50 w-full max-w-md bg-white dark:bg-[#18221D] border-l border-[#DDE5E0] dark:border-[#26352E] h-full flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#DDE5E0] dark:border-[#26352E] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#E8F5EE] dark:bg-[#087B50]/25 text-[#087B50] dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#17231D] dark:text-[#F0F5F2] truncate">
                Campus AI Assistant
              </h2>
              <p className="text-xs text-[#718078] dark:text-[#9EB0A6] truncate">
                {formatRole(user.role)}
                {user.collegeName ? ` · ${user.collegeName}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                disabled={clearing || sending}
                onClick={() => setConfirmClearOpen(true)}
                aria-label="Clear conversation history"
                title="Clear conversation history"
                className="p-1.5 text-[#718078] dark:text-[#9EB0A6] hover:text-red-700 dark:hover:text-red-400 rounded-lg hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Campus AI Assistant"
              className="p-1.5 text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2] rounded-lg hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Access Scope Bar */}
        <div className="px-5 py-2.5 bg-[#F7F9F8] dark:bg-[#131C18] border-b border-[#DDE5E0] dark:border-[#26352E] flex items-center gap-2 text-xs text-[#4B5B53] dark:text-[#A8B9B0]">
          <ShieldCheck className="w-3.5 h-3.5 text-[#087B50] dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <span>
            Scoped strictly to your role &amp; college. Private complaints of other users are never accessible.
          </span>
        </div>

        {/* Message List */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && <InlineAlert tone="error" message={error} onDismiss={() => setError(null)} />}

          {loadingHistory ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#718078] dark:text-[#9EB0A6] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#087B50]" aria-hidden="true" />
              <span>Loading conversation...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="space-y-4 py-2">
              <div className="p-4 rounded-xl border border-[#DDE5E0] dark:border-[#26352E] bg-[#F7F9F8] dark:bg-[#101815]">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#17231D] dark:text-[#F0F5F2]">
                  <Bot className="w-4 h-4 text-[#087B50] dark:text-emerald-400" aria-hidden="true" />
                  <span>Ask CampusPulse Support</span>
                </div>
                <p className="mt-1.5 text-xs text-[#4B5B53] dark:text-[#A8B9B0] leading-relaxed">
                  Ask about how to submit a complaint, check the status of your issues, review college SLA targets, or get help with campus workflows.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#718078] dark:text-[#9EB0A6]">
                  Suggested Questions
                </p>
                <div className="space-y-1.5">
                  {quickPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending}
                      onClick={() => handleSend(prompt)}
                      className="w-full text-left px-3 py-2 text-xs rounded-lg border border-[#DDE5E0] dark:border-[#26352E] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#D5E1DA] hover:border-[#087B50] hover:bg-[#F7F9F8] dark:hover:bg-[#1F2D27] transition-colors disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {messages.map((m) => {
                const isUser = m.sender === 'USER';
                return (
                  <div
                    key={m.messageId}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        isUser
                          ? 'bg-[#087B50] text-white'
                          : 'bg-[#F7F9F8] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] text-[#17231D] dark:text-[#E2ECE6]'
                      }`}
                    >
                      {m.content}
                    </div>
                    <span className="mt-1 text-[11px] font-mono text-[#718078] dark:text-[#8E9F96] tabular-nums">
                      {isUser ? 'You' : 'Campus AI'} · {formatDateTime(m.createdAt)}
                    </span>
                  </div>
                );
              })}

              {sending && (
                <div className="flex items-start">
                  <div className="rounded-xl px-3.5 py-2.5 text-xs bg-[#F7F9F8] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E] text-[#4B5B53] dark:text-[#A8B9B0] inline-flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087B50]" aria-hidden="true" />
                    <span>Checking authorized campus context...</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-4 border-t border-[#DDE5E0] dark:border-[#26352E] bg-white dark:bg-[#18221D]"
        >
          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Ask about issue statuses, SLAs, or campus workflows..."
              maxLength={1200}
              disabled={sending}
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-[#CBD6D0] dark:border-[#2C3E35] bg-white dark:bg-[#101815] text-[#17231D] dark:text-[#F0F5F2] placeholder:text-[#718078] dark:placeholder:text-[#8E9F96] focus:outline-none focus:ring-2 focus:ring-[#087B50]/30 focus:border-[#087B50] resize-none"
            />
            <button
              type="submit"
              disabled={sending || input.trim().length < 2}
              aria-label="Send message"
              className="px-3.5 py-2.5 bg-[#087B50] hover:bg-[#064E3B] disabled:opacity-50 text-white rounded-lg inline-flex items-center justify-center transition-colors shrink-0"
            >
              {sending ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-[#718078] dark:text-[#8E9F96]">
            Powered by Gemini via CampusPulse backend. Press Enter to send.
          </p>
        </form>
      </aside>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear Conversation History?"
        description="This permanently removes your Campus AI Assistant conversation history for this account."
        confirmLabel="Clear History"
        tone="danger"
        busy={clearing}
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={handleClear}
      />
    </div>
  );
}
