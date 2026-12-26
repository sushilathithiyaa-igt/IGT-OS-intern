'use client';

import { useEffect, useState } from 'react';
import { X, PlayCircle, StopCircle, PlusCircle } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { Task, PRIORITY_CONFIG, STATUS_CONFIG, CATEGORY_LABELS, isOverdue, calculateTaskProgress } from '@/lib/data';
import StatusChip, { taskStatusTone } from '@/components/ui/StatusChip';
import Avatar from '@/components/ui/Avatar';
import { deadlineText, dueText, openTask } from '@/lib/format';
import { BUSINESS_TZ, dayOf } from '@/lib/taskDates';
import { assignOptions } from '@/lib/assignScope';
import { ALL_STATUSES, isLeadershipRole, isStaffRole, lastNote, moveProblem, taskRights } from '@/lib/taskRights';
import { useApi } from '@/lib/useApi';
import { dayLabel, openContent, type ContentItem } from '@/lib/content';
import { PlatformTags, WhereChips } from '@/components/social/ContentBits';
import { useAuth } from '@/contexts/AuthContext';
import { useTaskMove } from './useTaskMove';
import LiveTimer from '@/components/ui/LiveTimer';
import EditTaskModal from '@/components/tasks/EditTaskModal';
import DateTimePicker from '@/components/ui/DateTimePicker';
import { useProjects, isOpenProject } from '@/lib/useProjects';
import { priorityTone, statusTone } from './taskTokens';
import { useEscapeKey } from './useEscapeKey';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  taskId: string | null;
  onClose: () => void;
  onTaskSelect?: (id: string) => void;
}

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: BUSINESS_TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const HISTORY: Record<string, string> = { task_create: 'created the task', task_status_change: 'moved it', task_priority_change: 'changed the priority', task_deadline_change: 'changed the deadline', task_assign_change: 'changed who does it', task_project_change: 'changed the project', timer_start: 'started the timer', timer_stop: 'stopped the timer', commented: 'commented', time_logged: 'logged time', time_approval_requested: 'asked to log time', approval_approved: 'approved a request', approval_rejected: 'rejected a request' };
const APPROVAL: Record<string, string> = { self_assignment: 'Self-assigned work', time_log: 'Manual time', budget: 'Budget', task_completion: 'Completion' };
interface HistoryEntry { id: string; timestamp: string; actor: string; action: string; meta: string }

/** Everything that happened to this task, from the server. Loaded when the tab is opened. */
function TaskHistory({ taskId }: { taskId: string }) {
  const { data: rows, error, reload } = useApi<HistoryEntry[]>(`/api/tasks/${taskId}/history`);
  const label = (v: string) => v.replace(/\b(todo|in_progress|paused|blocked|in_review|rework|done|cancelled)\b/g, k => STATUS_CONFIG[k as Task['status']].label);
  if (error) return <p role="alert" className="py-12 text-center text-error">The history could not be loaded. <button type="button" className="link-btn" onClick={reload}>Try again</button></p>;
  if (!rows) return <p role="status" className="py-12 text-center text-text-2">Loading…</p>;
  if (!rows.length) return <p className="py-12 text-center text-text-2">No history for this task yet.</p>;
  return (
    <ol>{rows.map(e => (
      <li key={e.id} className="flex gap-3 border-b border-border py-3 last:border-0">
        <Avatar name={e.actor} size={28} />
        <div className="min-w-0 flex-1"><p className="[overflow-wrap:anywhere]"><span className="font-semibold">{e.actor}</span> {HISTORY[e.action] ?? e.action.replace(/_/g, ' ')}</p>
          <p className="text-label text-text-2 [overflow-wrap:anywhere]">{e.meta && `${label(e.meta)} · `}{when(e.timestamp)}</p></div>
      </li>))}</ol>
  );
}

/** The post this task is a step of. Its brief, script and approval live there; the task and the post move together. */
function ContentLink({ id, status, onOpen }: { id: string; status: string; onOpen: () => void }) {
  const { data: c, error, reload } = useApi<ContentItem>(`/api/content/${id}`);
  useEffect(() => { reload(); }, [status, reload]);
  return (
    <section aria-label="Content" className="rounded-[12px] bg-hover p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-label font-semibold">Post in the content plan</p><button type="button" className="btn-secondary btn-sm" onClick={onOpen}>Open post</button></div>
      {c ? <><p className="mt-1.5 flex flex-wrap items-center gap-1.5"><WhereChips item={c} /><PlatformTags item={c} /></p>
        <p className="mt-1.5 text-label text-text-2">Goes live {dayLabel(c.plannedDate)}{c.approverName ? `, approved by ${c.approverName}` : ''}. {c.script ? 'The script is ready on the post.' : c.brief ? 'The brief is on the post.' : 'No brief yet.'}</p></>
        : <p className="mt-1 text-label text-text-2">{error ? 'The post could not be loaded.' : 'Loading…'}</p>}
    </section>
  );
}

export default function TaskDrawer({ taskId, onClose, onTaskSelect }: Props) {
  const { state, updateTask, deleteTask, requestStopTimer, logManualTime, decideApproval, addReviewComment, uploadTaskFile, deleteTaskAsset, taskAssetDownloadUrl, reloadData, createTask } = useApp();
  const { user } = useAuth();
  const move = useTaskMove();
  const confirm = useConfirm();
  const [tab, setTab] = useState<'details' | 'timelog' | 'audit'>('details');
  const [manualHours, setManualHours] = useState('');
  const [manualMins, setManualMins] = useState('');
  const [logNote, setLogNote] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [timeResult, setTimeResult] = useState('');
  const [newAssetUrl, setNewAssetUrl] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [newAssetName, setNewAssetName] = useState('');
  const [reassigning, setReassigning] = useState(false);
  const [reassignTarget, setReassignTarget] = useState('');
  const [editModalOpen, setEditModalOpen] = useState(false);

  const { projects } = useProjects();
  const task = taskId ? state.tasks.find(t => t.id === taskId) : null;
  const projectOptions = task ? projects.filter(p => p.client_id === task.clientId && (isOpenProject(p) || p.id === task.projectId)) : [];
  const client = task ? state.clients.find(c => c.id === task.clientId) : null;
  const assignees = task ? task.assignedTo.map(id => state.teamMembers.find(m => m.id === id)).filter(Boolean) : [];
  const overdue = task ? isOverdue(task) : false;
  const timer = task ? state.activeTimers.find(t => t.taskId === task.id && t.userId === state.currentUserId) ?? state.activeTimers.find(t => t.taskId === task.id) : null;
  const timerRunning = !!timer;

  // Close on Escape
  const dialogRef = useDialogFocus(!!task);
  useEscapeKey(onClose, !!task);

  if (!task) return null;

  
  const currentUser = state.teamMembers.find(m => m.id === state.currentUserId);
  const isLeadership = isLeadershipRole(currentUser?.role);
  const rights = taskRights(state, task);

  // Creates a child task under this goal. Inherits the goal's client, category, priority and
  // deadline so a subtask can be added with nothing but a title, and reloads afterwards so
  // the new row carries its real backend id rather than the local placeholder.
  const handleAddSubtask = async () => {
    const title = newSubtaskTitle.trim();
    if (!title || !task) return;
    setAddingSubtask(true);
    try {
      const saved = await createTask({
        title,
        type: 'subtask',
        parentId: task.id,
        clientId: task.clientId,
        projectId: task.projectId,
        branchId: task.branchId,
        category: task.category,
        priority: task.priority,
        status: 'todo',
        assignedTo: task.assignedTo || [],
        createdBy: state.currentUserId,
        deadline: task.deadline || null,
        estimatedHours: 0,
        description: '',
        tags: [],
      } as any);
      if (saved) setNewSubtaskTitle('');
    } finally {
      setAddingSubtask(false);
    }
  };
  const canEdit = rights.manage;
  const canDelete = isStaffRole(currentUser?.role) && !(task.contentId && task.status !== 'done' && task.status !== 'cancelled'); // an open step belongs to its post
  const handTo = assignOptions(currentUser, user?.canAssignAnywhere, state.teamMembers).filter(m => !task.assignedTo.includes(m.id));
  const nextStatuses = ALL_STATUSES.filter(s => s === task.status || (!moveProblem(task.status, s, rights) && !(task.contentId && s === 'cancelled')));
  const subtasks = state.tasks.filter(t => t.parentId === task.id);
  const parent = task.parentId ? state.tasks.find(t => t.id === task.parentId) : null;
  const waitsFor = (task.dependencies || []).map(id => state.tasks.find(t => t.id === id)).filter((t): t is Task => !!t);
  const canWaitFor = state.tasks.filter(t => t.clientId === task.clientId && t.id !== task.id && t.status !== 'done' && t.status !== 'cancelled' && !(task.dependencies || []).includes(t.id));
  const blockedBy = task.status === 'blocked' ? lastNote(task, /^Blocked: /) : null;
  const correction = task.status === 'rework' ? lastNote(task, /^(Corrections|Rework) requested/) : null;
  const submitted = task.status === 'in_review' ? lastNote(task, /^Sent for review: /) : null;

  const pct = task ? calculateTaskProgress(task, state.tasks) : 0;

  const handleManualLog = async () => {
    const mins = parseInt(manualHours || '0') * 60 + parseInt(manualMins || '0');
    if (mins <= 0) return;
    setBusy(true); setTimeResult('');
    const saved = await logManualTime(task.id, mins, logNote);
    setBusy(false);
    if (!saved) return;
    setTimeResult(saved === 'logged' ? `${mins} min added.` : `${mins} min sent for approval. It counts once it is approved.`);
    setManualHours(''); setManualMins(''); setLogNote('');
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="scrim fixed inset-0 z-[100]"
        onClick={onClose}
      />

      {/* Drawer */}
      <div
        ref={dialogRef} tabIndex={-1} role="dialog"
        aria-modal="true"
        aria-label={`Task: ${task.title}`}
        className="drawer fixed z-[101] flex flex-col"
        style={{ width: 'min(520px, calc(100vw - 20px))' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start gap-3 p-5 pb-4">
          <div className="flex-1 min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <StatusChip tone={taskStatusTone(task.status)}>{STATUS_CONFIG[task.status].label}</StatusChip>
              {overdue && <StatusChip tone="danger">{dueText(dayOf(task.deadline))}</StatusChip>}
              {task.type === 'goal' && <StatusChip>Goal</StatusChip>}
              {task.type === 'subtask' && <StatusChip>Subtask</StatusChip>}
              {task.recurrenceId && <StatusChip>Repeats</StatusChip>}
              {timerRunning && timer && (
                <span className="flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-sm bg-primary-soft text-primary tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full animate-pulse bg-primary" />
                  <LiveTimer startedAt={timer.startedAt} />
                </span>
              )}
            </div>
            <h2 className="text-[19px] font-bold leading-[25px] tracking-[-.015em] text-text [overflow-wrap:anywhere]">
              {task.title}
            </h2>
            {client && (
              <p className="mt-0.5 text-body text-text-2">{client.name}{task.branchName ? `, ${task.branchName}` : ''}</p>
            )}
            {parent && <button type="button" className="link-btn mt-0.5 text-left text-label" onClick={() => openTask(parent.id)}>Part of: {parent.title}</button>}
            {(task.projectId || (canEdit && projectOptions.length > 0)) && (
              <label className="flex items-center gap-2 mt-1.5 text-[11px] text-app-text3">
                Project
                {canEdit ? (
                  <select
                    aria-label="Project"
                    className="input-base !py-1 !text-[12px] !w-auto"
                    value={task.projectId || ''}
                    onChange={e => updateTask(task.id, { projectId: e.target.value || null })}
                  >
                    <option value="">No project</option>
                    {projectOptions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                ) : (
                  <span className="font-semibold text-app-text2">{projects.find(p => p.id === task.projectId)?.name || 'Project'}</span>
                )}
              </label>
            )}
            {/* Action buttons: Edit (creator/leadership) + Delete (admin/ops only) */}
            <div className="flex items-center gap-2 mt-3">
              {canEdit && (
                <button
                  onClick={() => setEditModalOpen(true)}
                  className="btn-secondary btn-sm"
                  title="Edit task details"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 14 }}>edit</span>
                  Edit Task
                </button>
              )}
              {canDelete && (
                <button
                  onClick={async () => {
                    // deleteTask() already confirms internally and calls the backend DELETE
                    // route — dispatching DELETE_TASK directly here (as this used to) only
                    // ever removed the task from local state, never from Postgres, so it
                    // silently reappeared on the next refresh. Only close if the user
                    // actually confirmed — deleteTask() returns false on Cancel.
                    if (await deleteTask(task.id)) {
                      onClose();
                    }
                  }}
                  className="btn-danger btn-sm"
                  title="Delete task (Admin / Ops only)"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 14 }}>delete</span>
                  Delete
                </button>
              )}
            </div>
          </div>
          <button onClick={onClose} aria-label="Close task" className="icon-btn flex-none">
            <X aria-hidden="true" className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex-none px-5 pb-3">
          <div role="tablist" aria-label="Task sections" className="seg">
            {(['details', 'timelog', 'audit'] as const).map(t => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{{ details: 'Details', timelog: 'Time log', audit: 'History' }[t]}</button>
            ))}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto border-t border-border">
          {/* ── DETAILS TAB ── */}
          {tab === 'details' && (
            <div className="p-5 space-y-5">
              {(blockedBy || correction) && (
                <div className={`rounded-[12px] p-3 ${blockedBy ? 'bg-error-soft' : 'bg-warning-soft'}`}>
                  <p className={`text-label font-semibold ${blockedBy ? 'text-error' : 'text-warning'}`}>{blockedBy ? 'Blocked' : 'Corrections requested'}</p>
                  <p className="[overflow-wrap:anywhere]">{blockedBy || correction}</p>
                </div>
              )}

              {task.contentId && <ContentLink id={task.contentId} status={task.status} onOpen={() => { onClose(); openContent(task.contentId!); }} />}

              {/* Status: only the moves this person may make */}
              <div role="group" aria-label="Status">
                <p className="mb-2 text-meta font-semibold text-app-text3">Status</p>
                <div className="flex flex-wrap gap-2">
                  {nextStatuses.map(s => (
                    <button key={s} type="button" onClick={() => move(task, s)} aria-pressed={task.status === s}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-label font-medium transition-colors max-lg:min-h-11"
                      style={{ background: task.status === s ? statusTone(s).bg : 'var(--c-track)', color: task.status === s ? statusTone(s).fg : 'var(--c-text-2)', border: `1px solid ${task.status === s ? statusTone(s).fg : 'transparent'}` }}>
                      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: statusTone(s).fg }} />{STATUS_CONFIG[s].label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Priority */}
              <div role="group" aria-label="Priority">
                <p className="mb-2 text-meta font-semibold text-app-text3">Priority</p>
                {!canEdit ? <p className="font-medium" style={{ color: priorityTone(task.priority).fg }}>{PRIORITY_CONFIG[task.priority].label}</p> : (
                  <div className="flex flex-wrap gap-2">
                    {(['critical', 'high', 'medium', 'low'] as const).map(p => (
                      <button key={p} type="button" onClick={() => updateTask(task.id, { priority: p })} aria-pressed={task.priority === p}
                        className="inline-flex min-h-[34px] items-center rounded-full px-3 text-label font-medium transition-colors max-lg:min-h-11"
                        style={{ background: task.priority === p ? priorityTone(p).bg : 'var(--c-track)', color: task.priority === p ? priorityTone(p).fg : 'var(--c-text-2)', border: `1px solid ${task.priority === p ? priorityTone(p).fg : 'transparent'}` }}>
                        {PRIORITY_CONFIG[p].label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Details grid */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-meta font-semibold mb-1 text-app-text3">Category</label>
                  <p className="text-[13px] text-app-text2">{CATEGORY_LABELS[task.category]}</p>
                </div>
                <div>
                  <label className="block text-meta font-semibold mb-1 text-app-text3">Deadline</label>
                  {canEdit ? <DateTimePicker value={task.deadline || ''} onChange={val => updateTask(task.id, { deadline: val || null })} error={overdue} />
                    : <p className={overdue ? 'text-error' : 'text-text-2'}>{deadlineText(task.deadline)}</p>}
                </div>
                <div>
                  <label className="block text-meta font-semibold mb-1 text-app-text3">Estimate</label>
                  <p className="text-[13px] text-app-text2">{task.estimatedHours}h</p>
                </div>
                <div>
                  <label className="block text-meta font-semibold mb-1 text-app-text3">Logged</label>
                  <div className={`text-[13px] font-semibold flex items-center gap-1 ${pct > 100 ? 'text-error' : 'text-text'}`}>
                    {timer ? <LiveTimer startedAt={timer.startedAt} accumulatedMinutes={task.loggedMinutes} /> : (
                      <span>{Math.floor(task.loggedMinutes/60)}:{String(task.loggedMinutes%60).padStart(2,'0')}</span>
                    )} ({pct}%)
                  </div>
                </div>
              </div>

              {/* Progress */}
              <div>
                <div className="h-2 rounded-full overflow-hidden bg-app-surface3">
                  <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(pct, 100)}%`, background: pct > 100 ? 'var(--c-error)' : 'var(--c-primary)' }} />
                </div>
              </div>

              {/* Assignees */}
              <div>
                <label className="block text-meta font-semibold mb-2 text-app-text3">Assigned To</label>
                <div className="flex flex-wrap gap-2">
                  {assignees.map(m => m && (
                    <div key={m.id} className="flex items-center gap-2 rounded-md px-3 py-1 bg-app-surface2 border border-app-border">
                      <Avatar name={m.name} size={22} />
                      <span className="text-[12px] text-app-text">{m.name}</span>
                    </div>
                  ))}
                </div>

                {/* Hand over: a manager at any time, the assignee once the task is paused. Hours already logged stay with whoever worked them. */}
                {!['done', 'cancelled'].includes(task.status) && handTo.length > 0 && (rights.manage || (rights.assignee && task.status === 'paused')) && (
                  <div className="mt-3">
                    {!reassigning ? (
                      <button
                        onClick={() => setReassigning(true)}
                        className="btn-secondary btn-sm"
                      >
                        Give to someone else
                      </button>
                    ) : (
                      <div className="flex flex-col gap-2 p-3 rounded-md border border-app-border">
                        <select
                          aria-label="New person"
                          className="input-base text-[12px]"
                          value={reassignTarget}
                          onChange={e => setReassignTarget(e.target.value)}
                        >
                          <option value="">Select a person…</option>
                          {handTo.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                        </select>
                        <div className="flex gap-2 justify-end">
                          <button
                            onClick={() => { setReassigning(false); setReassignTarget(''); }}
                            className="btn-ghost btn-sm"
                          >
                            Cancel
                          </button>
                          <button
                            disabled={!reassignTarget}
                            onClick={async () => {
                              if (!(await updateTask(task.id, { assignedTo: [reassignTarget] }))) return;
                              setReassigning(false);
                              setReassignTarget('');
                            }}
                            className="btn-primary btn-sm"
                          >
                            Confirm Reassign
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Description */}
              {task.description && (
                <div>
                  <label className="block text-meta font-semibold mb-2 text-app-text3">Description</label>
                  <p className="text-[13px] leading-relaxed text-app-text2">{task.description}</p>
                </div>
              )}

              {/* Relative Assets (Drive Links + uploaded files) */}
              <div>
                <label className="block text-meta font-semibold mb-2 text-app-text3">Attachments</label>
                <div className="flex flex-col gap-2">
                  {(task.assets || []).map((asset: any, i: number) => (
                    <div key={asset.id || i} className="flex items-center justify-between p-2.5 rounded-md border border-border bg-surface-2 group">
                      <div className="flex items-center gap-2 overflow-hidden">
                        <div className="w-8 h-8 rounded-sm bg-surface flex items-center justify-center flex-shrink-0 text-primary">
                          <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{asset.isFile ? 'attach_file' : 'link'}</span>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[12px] font-semibold text-text truncate">{asset.name}</p>
                          {asset.isFile ? (
                            <a
                              href={taskAssetDownloadUrl(asset.id)}
                              className="text-[11px] text-text-3 hover:text-primary hover:underline truncate block"
                            >
                              Download{asset.sizeBytes ? ` · ${(asset.sizeBytes / 1024).toFixed(0)} KB` : ''}
                            </a>
                          ) : (
                            <a href={asset.url} target="_blank" rel="noreferrer" className="text-[11px] text-text-3 hover:text-primary hover:underline truncate block">
                              {asset.url}
                            </a>
                          )}
                        </div>
                      </div>
                      {asset.id && (
                        <button
                          className="text-error hover:bg-error-soft p-1 rounded-sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity flex-shrink-0"
                          title="Remove attachment"
                          aria-label="Remove attachment"
                          onClick={async () => {
                            if (await confirm(`Remove '${asset.name}'?`, { danger: true, confirmLabel: 'Remove' }) && await deleteTaskAsset(asset.id!)) reloadData();
                          }}
                        >
                          <span aria-hidden="true" className="material-symbols-outlined text-[16px]">delete</span>
                        </button>
                      )}
                    </div>
                  ))}

                  {/* Real file upload — stored in the database, not a placeholder. */}
                  <div className="flex items-center gap-2 mt-1">
                    <label className="btn-outlined text-[12px] border-dashed cursor-pointer">
                      <span aria-hidden="true" className="material-symbols-outlined text-[15px]">upload_file</span>
                      {uploadingFile ? 'Uploading…' : 'Upload file'}
                      <input
                        type="file"
                        className="hidden"
                        disabled={uploadingFile}
                        onChange={async e => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          setFileError(null);
                          setUploadingFile(true);
                          const { error } = await uploadTaskFile(task.id, f);
                          setUploadingFile(false);
                          if (error) setFileError(error);
                          else reloadData();
                        }}
                      />
                    </label>
                    <span className="text-[11px] text-text-3">Max 10 MB</span>
                  </div>
                  {fileError && <p role="alert" className="text-[11px] text-error">{fileError}</p>}

                  {(!task.assets || task.assets.filter((a: any) => !a.isFile).length < 3) ? (
                    <div className="flex gap-2 mt-1">
                      <input 
                        type="text" 
                        placeholder="Name (e.g. Raw Footage)" 
                        className="input-base text-[12px] flex-1" 
                        value={newAssetName}
                        onChange={e => setNewAssetName(e.target.value)}
                      />
                      <input 
                        type="url" 
                        placeholder="Drive/Link URL" 
                        className="input-base text-[12px] flex-1" 
                        value={newAssetUrl}
                        onChange={e => setNewAssetUrl(e.target.value)}
                      />
                      <button 
                        className="btn-secondary"
                        disabled={!newAssetName || !newAssetUrl}
                        onClick={async () => {
                          const updatedAssets = [...(task.assets || []), { name: newAssetName, url: newAssetUrl }];
                          if (!(await updateTask(task.id, { assets: updatedAssets }))) return;
                          setNewAssetName('');
                          setNewAssetUrl('');
                        }}
                      >
                        Add
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-text-3 italic">Maximum 3 assets reached. Please use comments for more links.</p>
                  )}
                </div>
              </div>

              {/* Subtasks */}
              {task.type !== 'subtask' && (subtasks.length > 0 || task.type === 'goal' || canEdit) && (
                <div>
                  <label className="block text-meta font-semibold mb-2 text-app-text3">Subtasks</label>
                  <div className="flex flex-col gap-2">
                    {subtasks.length === 0 && (
                      <p className="text-[12px] text-text-3 italic">No subtasks yet.</p>
                    )}
                    {subtasks.map(st => (
                      <div key={st.id} className="p-3 rounded-md flex items-center justify-between bg-surface-2 border border-border group">
                        <div className="flex-1">
                           <button type="button" className="text-left font-semibold hover:text-primary [overflow-wrap:anywhere]" onClick={() => (onTaskSelect ?? openTask)(st.id)}>{st.title}</button>
                           <div className="text-[11px] text-text-2 mt-0.5 flex items-center gap-2">
                             <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full" style={{ background: statusTone(st.status).fg }}></span>
                             {STATUS_CONFIG[st.status].label}
                           </div>
                        </div>
                        {taskRights(state, st).manage && (
                          <button type="button" className="btn-secondary btn-sm flex-shrink-0" onClick={() => move(st, st.status === 'done' ? 'todo' : 'done')}>{st.status === 'done' ? 'Reopen' : 'Done'}</button>
                        )}
                      </div>
                    ))}

                    {/* Inline add — keeps you inside the goal instead of opening the full
                        New Task modal. Client/category/priority are inherited from the goal,
                        so only a title is needed. */}
                    <div className="flex gap-2 mt-1">
                      <input
                        type="text"
                        className="input-base text-[12px] flex-1"
                        placeholder="Add a subtask…"
                        value={newSubtaskTitle}
                        disabled={addingSubtask}
                        onChange={e => setNewSubtaskTitle(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') handleAddSubtask(); }}
                      />
                      <button
                        className="btn-secondary"
                        disabled={!newSubtaskTitle.trim() || addingSubtask}
                        onClick={handleAddSubtask}
                      >
                        {addingSubtask ? 'Adding…' : 'Add'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Tasks that must be finished first */}
              {(waitsFor.length > 0 || (canEdit && canWaitFor.length > 0)) && (
                <div>
                  <p className="mb-2 text-meta font-semibold text-app-text3">Waits for</p>
                  {waitsFor.length > 0 && <ul className="mb-2">{waitsFor.map(d => (
                    <li key={d.id} className="flex items-center justify-between gap-2 border-b border-border py-1.5 last:border-0">
                      <button type="button" className="min-w-0 text-left hover:text-primary [overflow-wrap:anywhere]" onClick={() => (onTaskSelect ?? openTask)(d.id)}>{d.title} <span className="text-label text-text-2">{STATUS_CONFIG[d.status].label}</span></button>
                      {canEdit && <button type="button" className="icon-btn flex-none" aria-label={`Stop waiting for ${d.title}`} onClick={() => updateTask(task.id, { dependencies: (task.dependencies || []).filter(x => x !== d.id) })}><X className="h-4 w-4" aria-hidden /></button>}
                    </li>))}</ul>}
                  {canEdit && canWaitFor.length > 0 && (
                    <select aria-label="Add a task that must finish first" className="input-base" value="" onChange={e => e.target.value && updateTask(task.id, { dependencies: [...(task.dependencies || []), e.target.value] })}>
                      <option value="">Add a task that must finish first…</option>
                      {canWaitFor.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
                    </select>
                  )}
                </div>
              )}

              {/* Requests: self-assigned work and manual time */}
              {!!task.approvals?.length && (
                <div>
                  <p className="mb-2 text-meta font-semibold text-app-text3">Requests</p>
                  <ul className="flex flex-col gap-2">
                    {task.approvals.map(a => (
                      <li key={a.id} className="rounded-[12px] bg-surface-2 p-3">
                        <div className="flex items-start justify-between gap-3">
                          <p className="font-semibold">{APPROVAL[a.type] ?? 'Request'}{a.meta?.minutes ? `, ${a.meta.minutes} min` : ''}</p>
                          <StatusChip tone={a.status === 'pending' ? 'warning' : a.status === 'approved' ? 'success' : 'danger'}>{a.status === 'pending' ? 'Waiting' : a.status === 'approved' ? 'Approved' : 'Rejected'}</StatusChip>
                        </div>
                        <p className="text-label text-text-2 [overflow-wrap:anywhere]">{state.teamMembers.find(m => m.id === a.requestedBy)?.name ?? 'Someone'}{a.requestMessage ? `: ${a.requestMessage}` : ''}</p>
                        {a.responseMessage && <p className="text-label text-text-2 [overflow-wrap:anywhere]">Answer: {a.responseMessage}</p>}
                        {a.status === 'pending' && isLeadership && a.requestedBy !== state.currentUserId && (
                          <div className="mt-2 flex gap-2">
                            <button type="button" onClick={() => decideApproval(a.id, 'approved')} className="btn-primary btn-sm">Approve</button>
                            <button type="button" onClick={() => decideApproval(a.id, 'rejected')} className="btn-secondary btn-sm">Reject</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Review */}
              {task.status === 'in_review' && (
                <div className="rounded-[14px] bg-surface-2 p-4">
                  <p className="font-semibold">{canEdit ? 'Ready for your review' : 'Waiting for review'}</p>
                  {submitted && <p className="mt-1 text-text-2 [overflow-wrap:anywhere]">{submitted}</p>}
                  {canEdit && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" onClick={() => move(task, 'done')} className="btn-primary flex-1">Approve</button>
                      <button type="button" onClick={() => move(task, 'rework')} className="btn-secondary flex-1">Ask for changes</button>
                    </div>
                  )}
                </div>
              )}

              {/* Comments, reasons and corrections, oldest first */}
              {!!task.reviewComments?.length && (
                <div>
                  <p className="mb-2 text-meta font-semibold text-app-text3">Comments</p>
                  <ul>
                    {task.reviewComments.map(rc => {
                      const name = state.teamMembers.find(m => m.id === rc.authorId)?.name || 'Former colleague';
                      return (
                        <li key={rc.id} className="flex gap-2.5 border-b border-border py-2.5 last:border-0">
                          <Avatar name={name} size={26} />
                          <div className="min-w-0"><p className="text-label text-text-2"><span className="font-semibold text-text">{name}</span> · {when(rc.createdAt)}</p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{rc.text}</p></div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Timer: only for the people doing the work */}
              {rights.assignee && !['done', 'cancelled', 'in_review'].includes(task.status) && (
                <button type="button" onClick={() => (task.status === 'in_progress' ? requestStopTimer(task.id) : move(task, 'in_progress'))}
                  className={`w-full ${task.status === 'in_progress' ? 'btn-secondary' : 'btn-primary'} !min-h-[44px]`}>
                  {task.status === 'in_progress' ? <StopCircle aria-hidden="true" className="h-5 w-5" /> : <PlayCircle aria-hidden="true" className="h-5 w-5" />}
                  {task.status === 'in_progress' ? 'Pause or submit' : task.status === 'rework' ? 'Start the corrections' : task.status === 'paused' || task.loggedMinutes > 0 ? 'Resume task' : 'Start task'}
                </button>
              )}

              {/* Comment box */}
              <div>
                <label htmlFor="task-comment" className="block text-meta font-semibold mb-2 text-app-text3">Add a comment</label>
                <textarea
                  id="task-comment"
                  className="input-base resize-none"
                  rows={3}
                  placeholder="Add a note or update..."
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                />
                <button
                  onClick={async () => {
                    setBusy(true);
                    if (await addReviewComment(task.id, comment.trim())) setComment('');
                    setBusy(false);
                  }}
                  disabled={!comment.trim() || busy}
                  className="btn-secondary mt-2"
                >
                  Post
                </button>
              </div>
            </div>
          )}

          {/* ── TIME LOG TAB ── */}
          {tab === 'timelog' && (
            <div className="p-5 space-y-5">
              {/* Summary */}
              <div className="rounded-lg p-4 flex items-center justify-between bg-app-surface2 border border-app-border">
                <div>
                  <p className="text-[12px] mb-1 text-app-text2">Total Logged</p>
                  <div className="font-semibold text-[18px] tabular-nums">
                    {timer ? <LiveTimer startedAt={timer.startedAt} accumulatedMinutes={task.loggedMinutes} /> : (
                      <span>{Math.floor(task.loggedMinutes/60)}:{String(task.loggedMinutes%60).padStart(2,'0')}</span>
                    )}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <p className="text-[12px] mb-1 text-app-text2">Estimate</p>
                  <p className="text-[22px] num text-app-text">{task.estimatedHours}h</p>
                </div>
              </div>

              {/* Circular progress */}
              <div className="flex justify-center">
                <div className="relative w-28 h-28">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 36 36">
                    <circle cx="18" cy="18" r="15.9" fill="none" stroke="var(--c-surface-3)" strokeWidth="3" />
                    <circle cx="18" cy="18" r="15.9" fill="none"
                      stroke={pct > 100 ? 'var(--c-error)' : 'var(--c-primary)'}
                      strokeWidth="3"
                      strokeDasharray={`${Math.min(pct, 100)} 100`}
                      strokeLinecap="round" />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center flex-col">
                    <span className={`text-[22px] num ${pct > 100 ? 'text-error' : 'text-app-text'}`}>{pct}%</span>
                  </div>
                </div>
              </div>

              {/* Manual log entry */}
              {(rights.assignee || isLeadership) && <div className="rounded-lg p-4 bg-app-surface2 border border-app-border">
                <p className="mb-1 font-semibold">Add time without the timer</p>
                <p className="mb-3 text-label text-text-2">{isLeadership ? 'Counts straight away.' : 'Counts after the CEO or an administrator approves it.'}</p>
                <div className="flex gap-2 mb-3">
                  <div className="flex-1">
                    <input type="number" min="0" max="23" aria-label="Hours" className="input-base tabular-nums" placeholder="0" value={manualHours}
                      onChange={e => setManualHours(e.target.value)} />
                    <p className="text-[11px] mt-1 text-center text-app-text3">Hours</p>
                  </div>
                  <div className="flex-1">
                    <input type="number" min="0" max="59" aria-label="Minutes" className="input-base tabular-nums" placeholder="0" value={manualMins}
                      onChange={e => setManualMins(e.target.value)} />
                    <p className="text-[11px] mt-1 text-center text-app-text3">Minutes</p>
                  </div>
                </div>
                <input className="input-base mb-3" placeholder="Note (optional)" value={logNote}
                  onChange={e => setLogNote(e.target.value)} />
                <button type="button" onClick={handleManualLog} disabled={busy} className="btn-primary w-full justify-center">
                  <PlusCircle className="w-4 h-4" aria-hidden />
                  Add time
                </button>
                {timeResult && <p role="status" className="mt-2 text-label text-text-2">{timeResult}</p>}
              </div>}
            </div>
          )}

          {/* ── AUDIT TAB ── */}
          {tab === 'audit' && <div className="p-5"><TaskHistory taskId={task.id} /></div>}
        </div>
      </div>

      {/* Edit Task Modal */}
      <EditTaskModal
        task={task}
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
      />
    </>
  );
}
