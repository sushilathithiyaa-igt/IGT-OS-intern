'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, PauseCircle, RotateCcw, Undo2, X, XCircle, type LucideIcon } from 'lucide-react';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useApp } from '@/contexts/AppContext';
import { STATUS_CONFIG } from '@/lib/data';
import type { ReasonStatus } from '@/lib/taskRights';
import { useEscapeKey } from './useEscapeKey';
import { useDialogFocus } from './useDialogFocus';

const ACTIONS: Record<ReasonStatus, { title: string; label: string; help: string; ask: string; icon: LucideIcon; tone: string }> = {
  in_review: { title: 'Complete / Stop Task', label: 'Submit for review', help: 'The work is ready to be checked', ask: 'Say what was done and where to find it', icon: CheckCircle2, tone: 'success' },
  paused: { title: 'Complete / Stop Task', label: 'Pause for later', help: 'You will continue this later', ask: 'Where did you stop?', icon: PauseCircle, tone: 'warning' },
  blocked: { title: 'Complete / Stop Task', label: 'Mark as blocked', help: 'Waiting for the client, files or another person', ask: 'What are you waiting for, and from whom?', icon: AlertTriangle, tone: 'error' },
  rework: { title: 'Ask for corrections', label: 'Send back for corrections', help: 'The assignee is told what to change', ask: 'What needs to change?', icon: RotateCcw, tone: 'warning' },
  cancelled: { title: 'Cancel this task', label: 'Cancel task', help: 'It stays in the history and can be reopened', ask: 'Why is this no longer needed?', icon: XCircle, tone: 'error' },
  todo: { title: 'Move back to To do', label: 'Move to To do', help: 'The assignee is told why', ask: 'Why is it going back?', icon: Undo2, tone: 'primary' },
};

/** Asks for the reason a task is stopped, submitted, sent back, cancelled or reopened. The server saves the reason with the status. */
export default function StopTimerModal({ taskId, targetStatus, onClose }: { taskId: string | null; targetStatus?: ReasonStatus | null; onClose: () => void }) {
  const { state, setTaskStatus, getTimerElapsed, updateTask } = useApp();
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();
  const dialogRef = useDialogFocus(!!taskId);
  const close = async () => { if (!(note.trim() || link.trim()) || (await confirm('Discard this note?', { confirmLabel: 'Discard', danger: true }))) onClose(); };
  useEscapeKey(close, !!taskId);

  const task = taskId ? state.tasks.find(t => t.id === taskId) : null;
  if (!taskId || !task) return null;
  const timer = state.activeTimers.find(t => t.taskId === taskId && t.userId === state.currentUserId);
  const targets: ReasonStatus[] = targetStatus ? [targetStatus] : ['in_review', 'paused', 'blocked'];
  const { title, ask } = targetStatus ? ACTIONS[targetStatus] : { title: 'Complete / Stop Task', ask: 'What was done, or why are you stopping?' };

  const save = async (status: ReasonStatus) => {
    if (!note.trim()) return setError(`Write a short note first: ${ACTIONS[status].ask.toLowerCase()}`);
    if (link.trim() && !/^https?:\/\/\S+$/i.test(link.trim())) return setError('The link must start with http:// or https://');
    setSaving(true);
    const linked = !link.trim() || await updateTask(taskId, { assets: [...(task.assets || []), { name: 'Submitted work', url: link.trim() }] });
    const saved = linked && await setTaskStatus(taskId, status, note);
    setSaving(false);
    if (saved) onClose(); // otherwise the note stays here and the reason is shown
  };

  return (
    <div className="scrim fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="stop-timer-title" className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-modal)]">
        <div className="flex items-center justify-between gap-3 border-b border-border p-4">
          <h2 id="stop-timer-title" className="text-lg font-semibold text-text">{title}</h2>
          <button type="button" onClick={close} aria-label="Close" className="icon-btn"><X className="h-5 w-5" aria-hidden /></button>
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto p-5">
          <p className="text-text-2 [overflow-wrap:anywhere]">{task.title}{timer && <span className="block text-label">This session: {Math.floor(getTimerElapsed(taskId) / 60)} min. The timer stops when you save.</span>}</p>
          {error && <p role="alert" className="flex items-center gap-2 rounded-md bg-error-soft p-3 text-label font-medium text-error"><AlertTriangle aria-hidden className="h-4 w-4 flex-none" />{error}</p>}
          <div>
            <label htmlFor="stop-note" className="mb-1.5 block text-label font-medium text-text-2">Feedback / Reason</label>
            <textarea id="stop-note" className="input-base min-h-24 w-full resize-y" placeholder={ask} value={note} onChange={e => { setNote(e.target.value); setError(''); }} />
          </div>
          {targets.includes('in_review') && (
            <div>
              <label htmlFor="stop-link" className="mb-1.5 block text-label font-medium text-text-2">Link to the work (optional)</label>
              <input id="stop-link" type="url" className="input-base w-full" placeholder="https://drive.google.com/..." value={link} onChange={e => { setLink(e.target.value); setError(''); }} />
            </div>
          )}
          <div className="flex flex-col gap-2">
            {targets.map(s => {
              const { icon: Icon, label, help, tone } = ACTIONS[s];
              return (
                <button key={s} type="button" disabled={saving} onClick={() => save(s)} className="flex min-h-14 items-center gap-3 rounded-[12px] border border-border bg-surface-2 p-3 text-left hover:border-border-strong disabled:opacity-60">
                  <Icon className="h-5 w-5 flex-none" style={{ color: `var(--c-${tone})` }} aria-hidden />
                  <span><span className="block font-semibold text-text">{saving ? 'Saving…' : label}</span><span className="block text-label text-text-2">{help}{task.status !== s && targetStatus === 'todo' ? ` (now ${STATUS_CONFIG[task.status].label})` : ''}</span></span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
