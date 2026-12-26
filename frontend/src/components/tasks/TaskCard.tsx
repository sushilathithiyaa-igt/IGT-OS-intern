'use client';

import { memo, useMemo, useCallback } from 'react';
import { Pause, Play } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import { deadlineText, dueText } from '@/lib/format';
import { dayOf } from '@/lib/taskDates';
import { useTaskMove } from './useTaskMove';
import { Task, PRIORITY_CONFIG, STATUS_CONFIG, CATEGORY_LABELS, isOverdue, calculateTaskProgress } from '@/lib/data';
import { useApp } from '@/contexts/AppContext';
import LiveTimer from '@/components/ui/LiveTimer';
import { useTick } from '@/lib/hooks';
import { priorityTone, statusTone } from './taskTokens';

interface TaskCardProps {
  task: Task;
  onClick?: () => void;
  showClient?: boolean;
  projectName?: string; // passed down by pages that already know the user's projects (avoids a fetch per card)
  compact?: boolean;
}

export default memo(function TaskCard({ task, onClick, showClient = true, compact = false, projectName }: TaskCardProps) {
  const { state, getTaskLoggedMinutes } = useApp();
  const client = useMemo(() => state.clients.find(c => c.id === task.clientId), [state.clients, task.clientId]);
  const assignees = useMemo(
    () => task.assignedTo.map(id => state.teamMembers.find(m => m.id === id)).filter(Boolean),
    [task.assignedTo, state.teamMembers]
  );
  const overdue = isOverdue(task);
  const timer = useMemo(() => state.activeTimers.find(t => t.taskId === task.id), [state.activeTimers, task.id]);
  const timerRunning = !!timer;

  const pc = PRIORITY_CONFIG[task.priority];
  const sc = { label: STATUS_CONFIG[task.status].label, color: statusTone(task.status).fg, bg: statusTone(task.status).bg };
  const pt = priorityTone(task.priority);

  // Recompute every second while the timer runs so the bar fills in real time
  // instead of jumping only when the timer is stopped.
  useTick(timerRunning);
  const liveLoggedMinutes = timerRunning ? getTaskLoggedMinutes(task.id) : task.loggedMinutes;
  const pct = calculateTaskProgress({ ...task, loggedMinutes: liveLoggedMinutes }, state.tasks);

  const move = useTaskMove();
  const mine = task.assignedTo.includes(state.currentUserId);
  const handleTimer = (e: React.MouseEvent) => { e.stopPropagation(); move(task, task.status === 'in_progress' ? 'paused' : 'in_progress'); };
  // The next step in the workflow: start, submit for review, approve.
  const next = task.status === 'in_progress' ? 'in_review' : task.status === 'in_review' ? 'done' : task.status === 'done' || task.status === 'cancelled' ? 'todo' : 'in_progress';
  const handleStatus = (e: React.MouseEvent) => { e.stopPropagation(); move(task, next); };

  if (compact) {
    return (
      <div
        onClick={onClick}
        className="flex items-center gap-3 p-3 rounded-md cursor-pointer transition duration-150 group bg-app-surface2 border border-app-border hover:border-[var(--c-border-strong)]"
      >
        {/* Status dot button */}
        <button
          onClick={handleStatus}
          className="w-4 h-4 rounded-full border-2 flex-shrink-0 transition"
          title={`${sc.label} → click to advance`}
          aria-label={`${sc.label}. Click to advance status`}
          style={{ borderColor: sc.color, background: task.status === 'done' ? sc.color : 'transparent' }}
        />

        <div className="flex-1 min-w-0">
          <p className={`text-[13px] font-medium truncate text-app-text ${task.status === 'done' ? 'line-through opacity-50' : ''}`}>
            {task.title}
          </p>
        </div>

        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-sm" style={{ background: pt.bg, color: pt.fg }}>
          {pc.label}
        </span>
      </div>
    );
  }

  const working = task.status === 'in_progress';
  const loud = task.priority === 'critical' || task.priority === 'high';
  return (
    <article onClick={onClick} className="card cursor-pointer !rounded-[14px] p-3.5">
      {onClick ? <button type="button" className="block w-full text-left font-semibold leading-5 text-text [overflow-wrap:anywhere]">{task.title}</button> : <p className="font-semibold leading-5 text-text [overflow-wrap:anywhere]">{task.title}</p>}
      <p className="mt-0.5 text-label text-text-2 [overflow-wrap:anywhere]">{[showClient && client?.name, projectName ?? CATEGORY_LABELS[task.category]].filter(Boolean).join(' · ')}</p>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-label">
        <button type="button" onClick={handleStatus} title={`${sc.label}. Click to move to ${STATUS_CONFIG[next].label}`} className="inline-flex min-h-6 items-center gap-1.5 rounded-full px-2.5 font-medium hover:brightness-95" style={{ background: sc.bg, color: sc.color }}>
          <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: sc.color }} />{sc.label}
        </button>
        <span className={loud ? 'font-medium' : ''} style={{ color: loud ? pt.fg : 'var(--c-text-2)' }}>{pc.label}</span>
        {task.deadline && <span className={`tabular ${overdue ? 'font-medium text-error' : 'text-text-2'}`}>{overdue ? dueText(dayOf(task.deadline)) : `Due ${deadlineText(task.deadline)}`}</span>}
      </div>

      {task.estimatedHours > 0 && (
        <div className="mt-3 flex items-center gap-2.5 text-meta text-text-2">
          <span className="meter flex-1" aria-hidden><i style={{ width: `${Math.min(pct, 100)}%`, background: pct > 100 ? 'var(--c-error)' : undefined }} /></span>
          <span className={`tabular ${pct > 100 ? 'text-error' : ''}`}>{timer ? <LiveTimer startedAt={timer.startedAt} accumulatedMinutes={task.loggedMinutes} format="hm" /> : <>{Math.floor(task.loggedMinutes / 60)}h {task.loggedMinutes % 60}m</>} of {task.estimatedHours}h</span>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-label text-text-2">
          {assignees.slice(0, 3).map(m => m && <span key={m.id} title={m.name}><Avatar name={m.name} size={24} /></span>)}
          <span className="truncate">{!assignees.length ? 'No owner' : assignees.length === 1 ? assignees[0]!.name : assignees.length > 3 ? `+${assignees.length - 3}` : <span className="sr-only">{assignees.map(m => m!.name).join(', ')}</span>}</span>
        </span>
        {mine && !['done', 'in_review', 'cancelled'].includes(task.status) && (
          <button type="button" onClick={handleTimer} className="btn-secondary btn-sm flex-none">
            {working ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}{working ? 'Pause' : task.status === 'paused' || task.loggedMinutes > 0 ? 'Resume' : 'Start'}
          </button>
        )}
      </div>
    </article>
  );
});
