'use client';

import Avatar from '@/components/ui/Avatar';
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import DateTimePicker from '@/components/ui/DateTimePicker';

import { Task, CATEGORY_LABELS, TaskCategory, DEFAULT_BENCHMARKS, TASK_TYPE_LABELS } from '@/lib/data';
import { aiFetch } from '@/lib/aiFetch';
import { useProjects, isOpenProject } from '@/lib/useProjects';
import { canReceiveNewTasks, selectableClients } from '@/lib/clientEngagement';
import { useAuth } from '@/contexts/AuthContext';
import { useApi } from '@/lib/useApi';
import { localDay } from '@/lib/taskDates';
import { assignOptions } from '@/lib/assignScope';
import { isStaffRole } from '@/lib/taskRights';
import { useEscapeKey } from './useEscapeKey';
import { useDialogFocus } from './useDialogFocus';
import { priorityTone } from './taskTokens';

interface Props {
  onCreated?: (taskId: string) => void; isOpen: boolean; onClose: () => void; defaultClientId?: string; defaultTitle?: string; defaultType?: 'goal' | 'task' | 'subtask'; defaultProjectId?: string; }

const PRIORITIES: Task['priority'][] = ['critical', 'high', 'medium', 'low'];
const CATEGORIES = Object.keys(CATEGORY_LABELS) as TaskCategory[];

// Mirrors MAX_UPLOAD_BYTES in backend/src/routes/tasks.ts — checked here too so an
// oversized file is rejected before it's sent rather than after a wasted round trip.
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// Sentinel for the "+ New task type…" entry at the bottom of the Task Type dropdown. Kept
// distinct from any real type so picking it can never be mistaken for a genuine value.
const NEW_TASK_TYPE_OPTION = '__new_task_type__';

// Client dropdown with an inline "+ New Client" quick-add (name + short code only —
// full details like retainer/contact get filled in later from the Clients page).
function ClientPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { state, createClient } = useApp();
  const { user } = useAuth();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState('');

  const handleCreate = async () => {
    if (!newName.trim()) { setAddError('Client name is required'); return; }
    if (newCode.trim().length < 3 || newCode.trim().length > 4) { setAddError('Code must be 3-4 characters'); return; }
    setSaving(true);
    setAddError('');
    const result = await createClient(newName.trim(), newCode.trim());
    setSaving(false);
    if ('error' in result) { setAddError(result.error); return; }
    onChange(result.id);
    setAdding(false);
    setNewName('');
    setNewCode('');
  };

  if (adding) {
    return (
      <div className="flex flex-col gap-2 p-3 rounded-md border border-border bg-surface-2">
        <div className="flex gap-2">
          <input className="input-base flex-1" placeholder="Client name" value={newName} onChange={e => setNewName(e.target.value)} autoFocus />
          <input className="input-base w-20" placeholder="Code" maxLength={4} value={newCode} onChange={e => setNewCode(e.target.value.toUpperCase())} />
        </div>
        {addError && <p className="text-[11px] text-error">{addError}</p>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-ghost" onClick={() => { setAdding(false); setAddError(''); setNewName(''); setNewCode(''); }}>Cancel</button>
          <button type="button" className="btn-primary" disabled={saving} onClick={handleCreate}>{saving ? 'Adding…' : 'Add Client'}</button>
        </div>
      </div>
    );
  }

  return (
    <select
      className="input-base"
      value={value}
      onChange={e => { if (e.target.value === '__new__') setAdding(true); else onChange(e.target.value); }}
    >
      <option value="">Select client…</option>
      {selectableClients(state.clients, user).map(c => <option key={c.id} value={c.id} disabled={!canReceiveNewTasks(c)}>{c.name}{c.engagementStatus === 'Completed / Historical' ? ' (historical: no new tasks)' : c.engagementStatus === 'On Hold' ? ' (on hold)' : ''}</option>)}
      {isStaffRole(user?.role) && <option value="__new__">+ New Client…</option>}
    </select>
  );
}

export default function NewTaskModal({ isOpen, onClose, defaultClientId, defaultTitle, defaultType, defaultProjectId, onCreated }: Props) {
  const { projects } = useProjects();
  const { createTask, createLoopTask, state, uploadTaskFile, reloadData } = useApp();
  const { user } = useAuth();
  const confirm = useConfirm();
  const currentUser = state.teamMembers.find(m => m.id === state.currentUserId);
  const people = assignOptions(currentUser, user?.canAssignAnywhere, state.teamMembers);
  const onlyMe = people.length === 1 && people[0].id === state.currentUserId;

  // Held until the task exists — a file can only be attached to a task that has a real
  // backend id, so the upload happens right after createTask() resolves.
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // True once "+ New task type…" is picked, which swaps in a text box for the custom value.
  const [isCustomTaskType, setIsCustomTaskType] = useState(false);

  const [form, setForm] = useState({
    title: '',
    type: 'task' as 'goal' | 'task' | 'subtask',
    parentId: '',
    clientId: defaultClientId ?? '',
    projectId: defaultProjectId ?? '',
    branchId: '',
    startsOn: '',
    category: 'performance_marketing' as TaskCategory,
    priority: 'high' as Task['priority'],
    assignedTo: onlyMe ? [state.currentUserId] : [],
    deadline: '',
    estimatedHours: '',
    estimatedMinutes: '',
    description: '',
    tags: '',
    driveLink: '',
    subtasksBatch: '',
    fileName: '',
    taskType: '',
    dependencies: [] as string[],
    // 'none' | 'daily' | 'every_15_days' | 'monthly' — a LoopTask template, not a one-off
    // task, when set to anything other than 'none'.
    repeat: 'none' as 'none' | 'daily' | 'every_15_days' | 'monthly',
  });

  // Reset form when opened
  
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [isAssigneeDropdownOpen, setAssigneeDropdownOpen] = useState(false);
  const [assigneeSearch, setAssigneeSearch] = useState('');
  const assigneeTriggerRef = useRef<HTMLDivElement>(null);
  const assigneePortalRef = useRef<HTMLDivElement>(null);
  const assigneeSearchRef = useRef<HTMLInputElement>(null);
  const [assigneeCoords, setAssigneeCoords] = useState({ top: 0, left: 0, width: 0 });
  const [activeTab, setActiveTab] = useState<'manual' | 'ai'>('manual');
  const [isBatchMode, setIsBatchMode] = useState(false);
  const [batchTitles, setBatchTitles] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');

  useEffect(() => {
    if (isOpen) {
      setForm({
        title: defaultTitle || '',
        type: defaultType || 'task',
        parentId: '',
        clientId: defaultClientId ?? '',
        projectId: defaultProjectId ?? '',
    branchId: '',
    startsOn: '',
        category: 'performance_marketing',
        priority: 'high',
        assignedTo: onlyMe ? [state.currentUserId] : [],
        deadline: '',
        estimatedHours: '',
        estimatedMinutes: '',
        description: '',
        tags: '',
        driveLink: '',
            subtasksBatch: '',
        fileName: '',
        taskType: '',
        dependencies: [],
        repeat: 'none',
      });
      setIsBatchMode(false);
      setBatchTitles('');
      setErrors({});
      setIsCustomTaskType(false);
      setAttachedFile(null);
      setUploadError(null);
      setActiveTab('manual');
      setAiPrompt('');
    }
  }, [isOpen, defaultTitle, defaultType, defaultClientId, defaultProjectId, state.currentUserId, state.teamMembers]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAssigneeDropdownOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (
        assigneeTriggerRef.current && !assigneeTriggerRef.current.contains(event.target as Node) &&
        (!assigneePortalRef.current || !assigneePortalRef.current.contains(event.target as Node))
      ) {
        setAssigneeDropdownOpen(false);
      }
    }
    function handleScroll(event: Event) {
      // Scrolling inside the dropdown's own list (or its search box) shouldn't close it —
      // only scrolling of an ancestor (e.g. the modal body moving the trigger) should.
      if (assigneePortalRef.current && event.target instanceof Node && assigneePortalRef.current.contains(event.target)) {
        return;
      }
      setAssigneeDropdownOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isAssigneeDropdownOpen]);

  // Escape asks to close through the same safe path as the backdrop: it closes an open dropdown first, and confirms before discarding typed work.
  const dialogRef = useDialogFocus(isOpen);
  useEscapeKey(async () => {
    if (isAssigneeDropdownOpen) { setAssigneeDropdownOpen(false); return; }
    const dirty = Boolean(form.title.trim() || form.description.trim() || batchTitles.trim() || form.driveLink.trim());
    if (!dirty || await confirm('Discard unsaved task creation?', { confirmLabel: 'Discard', danger: true })) onClose();
  }, isOpen);

  const branches = useApi<{ id: string; name: string; is_active: boolean }[]>(form.clientId ? `/api/clients/${form.clientId}/branches` : null);
  const branchOptions = (branches.data ?? []).filter(b => b.is_active);
  const branchId = branchOptions.some(b => b.id === form.branchId) ? form.branchId : '';

  if (!isOpen) return null;

  const set = (k: string, v: string | string[]) => {
    setForm(p => ({ ...p, [k]: v }));
    if (errors[k]) setErrors(p => { const n = { ...p }; delete n[k]; return n; });
  };

  const toggleAssignee = (id: string) => {
    set('assignedTo', form.assignedTo.includes(id)
      ? form.assignedTo.filter(x => x !== id)
      : [...form.assignedTo, id]);
  };

  const handleAssigneeToggleOpen = () => {
    if (!isAssigneeDropdownOpen && assigneeTriggerRef.current) {
      const rect = assigneeTriggerRef.current.getBoundingClientRect();
      setAssigneeCoords({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX, width: rect.width });
      setAssigneeSearch('');
      setTimeout(() => assigneeSearchRef.current?.focus(), 0);
    }
    setAssigneeDropdownOpen(!isAssigneeDropdownOpen);
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (isBatchMode) {
      if (!batchTitles.trim()) e.batchTitles = 'At least one title is required';
    } else {
      if (!form.title.trim()) e.title = 'Title is required';
    }
    if (!form.clientId) e.clientId = 'Client is required';
    if (!form.deadline && !repeats) e.deadline = 'Deadline is required';
    if (form.type === 'subtask' && !form.parentId) e.parentId = 'Parent Task is required for subtasks';
    if (form.assignedTo.length === 0) {
      e.assignedTo = 'Assign at least one team member';
    } else if (form.assignedTo.some(id => !people.some(m => m.id === id))) {
      e.assignedTo = 'You can assign work only to the people in this list';
    }
    return e;
  };

  const repeats = !isBatchMode && form.type === 'task' && form.repeat !== 'none';

  // Projects of the chosen client only (closed ones hidden unless already chosen). A project picked before the client
  // changed is dropped rather than sent: the server refuses cross-client links.
  const projectOptions = projects.filter(p => p.client_id === form.clientId && (isOpenProject(p) || p.id === form.projectId));
  const effectiveProjectId = projectOptions.some(p => p.id === form.projectId) ? form.projectId : '';

  // Nothing closes until the server has saved it. Titles that failed stay in the form, so nothing typed is lost.
  const handleSubmit = async () => {
    const e = validate();
    if (Object.keys(e).length > 0) { setErrors(e); return; }
    setSubmitting(true);
    setUploadError(null);
    const link = form.driveLink.trim();
    const base = {
      clientId: form.clientId, branchId: branchId || null, projectId: effectiveProjectId || undefined, category: form.category, priority: form.priority, status: 'todo' as const,
      assignedTo: form.assignedTo, createdBy: state.currentUserId, deadline: form.deadline || null, taskType: form.taskType || undefined,
    };
    const full = {
      ...base, type: form.type, parentId: form.type === 'subtask' ? form.parentId : undefined, description: form.description.trim(),
      estimatedHours: (parseFloat(form.estimatedHours) || 0) + (parseFloat(form.estimatedMinutes) || 0) / 60,
      tags: form.tags.split(',').map(t => t.trim()).filter(Boolean), assets: link ? [{ name: 'Drive Link', url: link }] : undefined,
    };
    const createMany = async (titles: string[], make: (title: string) => Parameters<typeof createTask>[0]) => {
      const failed: string[] = [];
      for (const title of titles) if (!(await createTask(make(title)))) failed.push(title);
      return failed;
    };
    let createdId: string | null = null; // one new task, for the caller that wants to link it
    const lines = (v: string) => v.split('\n').map(x => x.trim()).filter(Boolean);
    const stop = (message: string) => { setUploadError(message); setSubmitting(false); };

    if (isBatchMode) {
      const failed = await createMany(lines(batchTitles), title => ({ ...full, title }));
      if (failed.length) { setBatchTitles(failed.join('\n')); return stop(`${failed.length} of these tasks were not created. They are still in the list above.`); }
    } else if (repeats) {
      const { firstOccurrenceId, error } = await createLoopTask({
        title: form.title.trim(), description: form.description.trim(), clientId: form.clientId, category: form.category, priority: form.priority,
        assignedTo: form.assignedTo, frequency: form.repeat as 'daily' | 'every_15_days' | 'monthly', startsOn: form.startsOn || undefined,
      });
      if (error) return stop(`The recurring task was not created: ${error}`);
      const problem = !attachedFile ? null : firstOccurrenceId ? (await uploadTaskFile(firstOccurrenceId, attachedFile)).error : 'the first task is not due yet';
      reloadData();
      if (problem) { set('title', ''); return stop(`Recurring task created, but the file was not attached: ${problem}. Attach it from the task itself.`); }
    } else {
      const id = await createTask({ ...full, title: form.title.trim() });
      createdId = id;
      if (!id) { setSubmitting(false); return; } // the reason is on screen and the form keeps what was typed
      const problems: string[] = [];
      if (attachedFile) { const { error } = await uploadTaskFile(id, attachedFile); if (error) problems.push(`the file was not attached (${error})`); }
      if (form.type === 'goal') {
        const failed = await createMany(lines(form.subtasksBatch), title => ({ ...base, title, type: 'subtask', parentId: id, estimatedHours: 0, description: '', tags: [] }));
        if (failed.length) problems.push(`these subtasks were not created: ${failed.join(', ')}`);
      }
      reloadData();
      if (problems.length) { set('title', ''); return stop(`The task was created, but ${problems.join(' and ')}. Add them from the task itself.`); }
    }

    setSubmitting(false);
    setAttachedFile(null);
    if (createdId) onCreated?.(createdId);
    onClose(); // the form is reset when it opens again
  };

  const handleGenerateAI = async () => {
    if (!aiPrompt.trim()) return;
    setIsGenerating(true);
    setAiError(null);
    try {
      const res = await aiFetch('/api/parse-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: aiPrompt,
          clients: selectableClients(state.clients, user).map(c => ({ id: c.id, name: c.name })), // names only: contacts and money never go to the AI provider
          teamMembers: people.map(m => ({ id: m.id, name: m.name, department: m.department })),
          categories: CATEGORIES
        })
      });
      if (res.ok) {
        const parsed = await res.json();
        setForm(p => ({ ...p, ...parsed }));
        setActiveTab('manual');
      } else {
        const body = await res.json().catch(() => ({}));
        setAiError(body.error || `AI parsing failed (${res.status}). Create the task manually.`);
      }
    } catch (e: any) {
      console.error(e);
      setAiError(e?.message || 'AI parsing failed. Create the task manually.');
    } finally {
      setIsGenerating(false);
    }
  };

  const isFormDirty = Boolean(form.title.trim() || form.description.trim() || batchTitles.trim() || form.driveLink.trim());
  const handleBackdropClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isFormDirty) {
      onClose();
    } else if (await confirm('Discard unsaved task creation?', { confirmLabel: 'Discard', danger: true })) {
      onClose();
    }
  };
  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-[120] scrim" onClick={handleBackdropClick} />

      {/* Modal */}
      <div
        ref={dialogRef} tabIndex={-1} role="dialog"
        aria-modal="true"
        aria-label="New task"
        className="fixed z-[121] left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-[580px] max-h-[90vh] flex flex-col bg-surface border border-[var(--c-border-strong)] rounded-[16px] shadow-[var(--shadow-modal)]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <div className="flex items-center gap-3">
            <h2 className="font-semibold text-[16px] text-text">New Task</h2>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-md p-1.5 transition-colors text-text-2 bg-hover hover:bg-[var(--c-hover-strong)]">
            <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 20 }}>close</span>
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-none flex-wrap gap-2 px-6 pt-4">
          <div role="tablist" aria-label="Task creation mode" className="seg">
            <button type="button" role="tab" aria-selected={activeTab === 'manual'} onClick={() => setActiveTab('manual')}>Fill in</button>
            <button type="button" role="tab" aria-selected={activeTab === 'ai'} onClick={() => setActiveTab('ai')}>Describe to AI</button>
          </div>
          {activeTab === 'manual' && (
            <div role="group" aria-label="How many tasks" className="seg">
              <button type="button" aria-pressed={!isBatchMode} onClick={() => setIsBatchMode(false)}>One task</button>
              <button type="button" aria-pressed={isBatchMode} onClick={() => setIsBatchMode(true)}>Several tasks</button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 p-6 space-y-5">
          {activeTab === 'ai' ? (
            <div className="flex flex-col gap-4">
              <div>
                <label className="block text-meta font-semibold mb-2 text-text-2">Describe the task</label>
                <textarea 
                  className="input-base resize-none h-32" 
                  placeholder="e.g. Create a performance marketing task for WhatsNexus assigned to Aditya due tomorrow at 5pm."
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                />
              </div>
              {aiError && <p role="alert" className="text-[12px] text-error">{aiError}</p>}
              <button 
                type="button"
                onClick={handleGenerateAI}
                disabled={isGenerating || !aiPrompt.trim()}
                className="btn-secondary w-full"
              >
                {isGenerating ? (
                  <>
                    <span aria-hidden="true" className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                    Parsing...
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[18px]">auto_awesome</span>
                    Generate Task Details
                  </>
                )}
              </button>
            </div>
          ) : (
            <>
              {/* Title(s) */}
              {isBatchMode ? (
                <div>
                  <label className="block text-meta font-semibold mb-1.5 flex justify-between text-text-2">
                    <span>Task Titles (One per line) <span className="text-error">*</span></span>
                    <span className="text-[11px] text-text-3 font-normal normal-case">Each line creates a new task</span>
                  </label>
                  <textarea
                    className="input-base resize-y"
                    rows={6}
                    placeholder="e.g. WhatsNexus Lead Tracking Setup&#10;Create Meta Ads Campaign&#10;Design new landing page"
                    value={batchTitles}
                    onChange={e => { setBatchTitles(e.target.value); if (errors.batchTitles) setErrors(p => ({ ...p, batchTitles: '' })) }}
                  />
                  {errors.batchTitles && <p className="text-[11px] mt-1 text-error">{errors.batchTitles}</p>}
                </div>
              ) : (
                <div>
                  <label className="block text-meta font-semibold mb-1.5 text-text-2">
                    Task Title <span className="text-error">*</span>
                  </label>
                  <input
                    className="input-base"
                    placeholder="e.g. WhatsNexus Lead Tracking Setup"
                    value={form.title}
                    onChange={e => set('title', e.target.value)}
                  />
                  {errors.title && <p className="text-[11px] mt-1 text-error">{errors.title}</p>}
                </div>
              )}

          {/* Type + Client + Category */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-meta font-semibold mb-1.5 text-text-2">Task Type</label>
              <select className="input-base" value={form.type} onChange={e => {
                set('type', e.target.value);
                if (e.target.value !== 'subtask') set('parentId', '');
              }}>
                <option value="goal">Goal (Project)</option>
                <option value="task">Standard Task</option>
                <option value="subtask">Subtask</option>
              </select>
            </div>
            {form.type === 'subtask' ? (
              <div>
                <label className="block text-meta font-semibold mb-1.5 text-text-2">
                  Parent Task <span className="text-error">*</span>
                </label>
                <select className="input-base" value={form.parentId} onChange={e => set('parentId', e.target.value)}>
                  <option value="">Select Parent Task…</option>
                  {state.tasks.filter(t => t.type !== 'subtask' && t.status !== 'done' && t.status !== 'cancelled' && (!form.clientId || t.clientId === form.clientId)).map(t => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
                {errors.parentId && <p className="text-[11px] mt-1 text-error">{errors.parentId}</p>}
              </div>
            ) : (
              <div>
                <label className="block text-meta font-semibold mb-1.5 text-text-2">
                  Client <span className="text-error">*</span>
                </label>
                <ClientPicker value={form.clientId} onChange={v => set('clientId', v)} />
                {errors.clientId && <p className="text-[11px] mt-1 text-error">{errors.clientId}</p>}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            {form.type === 'subtask' && (
              <div>
                <label className="block text-meta font-semibold mb-1.5 text-text-2">
                  Client <span className="text-error">*</span>
                </label>
                <ClientPicker value={form.clientId} onChange={v => set('clientId', v)} />
                {errors.clientId && <p className="text-[11px] mt-1 text-error">{errors.clientId}</p>}
              </div>
            )}
            <div className={form.type !== 'subtask' ? "col-span-2" : ""}>
              <label className="block text-meta font-semibold mb-1.5 text-text-2">Category</label>
              <select className="input-base" value={form.category} onChange={e => set('category', e.target.value)}>
                {CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
              </select>
            </div>
          </div>

          {/* Project (optional) — only that client's projects; the project page and this task list stay in step. */}
          {form.clientId && projectOptions.length > 0 && (
            <div>
              <label className="block text-meta font-semibold mb-1.5 text-text-2">Project (Optional)</label>
              <select className="input-base" aria-label="Project" value={effectiveProjectId} onChange={e => set('projectId', e.target.value)}>
                <option value="">No project</option>
                {projectOptions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}

          {/* Branch: only for clients that have more than one */}
          {branchOptions.length > 0 && (
            <div>
              <label htmlFor="task-branch" className="block text-meta font-semibold mb-1.5 text-text-2">Branch (optional)</label>
              <select id="task-branch" className="input-base" value={branchId} onChange={e => set('branchId', e.target.value)}>
                <option value="">All branches</option>
                {branchOptions.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          )}

          {/* Task Type — the usual dropdown, plus a "New task type" entry at the bottom that
              reveals a text box, so the assigner can add a type that isn't on the list yet. */}
          <div>
            <label className="block text-meta font-semibold mb-1.5 text-text-2">Task Type (Optional)</label>
            <select
              className="input-base"
              value={isCustomTaskType ? NEW_TASK_TYPE_OPTION : form.taskType}
              onChange={e => {
                if (e.target.value === NEW_TASK_TYPE_OPTION) {
                  setIsCustomTaskType(true);
                  set('taskType', ''); // start blank so the box below is theirs to fill
                } else {
                  setIsCustomTaskType(false);
                  set('taskType', e.target.value);
                }
              }}
            >
              <option value="">None</option>
              {Object.keys(DEFAULT_BENCHMARKS).map(t => (
                <option key={t} value={t}>{TASK_TYPE_LABELS[t] || t}</option>
              ))}
              <option value={NEW_TASK_TYPE_OPTION}>+ New task type…</option>
            </select>

            {isCustomTaskType && (
              <input
                className="input-base mt-2"
                placeholder="Enter the new task type"
                autoFocus
                value={form.taskType}
                onChange={e => set('taskType', e.target.value)}
              />
            )}
          </div>

          {/* Repeat — a LoopTask template rather than a one-off task. Only offered for a
              single Standard Task; goals/subtasks/batch mode don't have a sensible meaning
              for "this recurs". */}
          {!isBatchMode && form.type === 'task' && (
            <div>
              <label className="block text-meta font-semibold mb-1.5" style={{ color: 'var(--c-text-2)' }}>Repeat</label>
              <select
                className="input-base"
                value={form.repeat}
                onChange={e => set('repeat', e.target.value)}
              >
                <option value="none">Does not repeat</option>
                <option value="daily">Daily</option>
                <option value="every_15_days">Every 15 days</option>
                <option value="monthly">Monthly</option>
              </select>
              {form.repeat !== 'none' && (
                <div className="mt-3">
                  <label htmlFor="task-starts" className="block text-meta font-semibold mb-1.5 text-text-2">Starts on</label>
                  <input id="task-starts" type="date" className="input-base" min={localDay()} value={form.startsOn || localDay()} onChange={e => set('startsOn', e.target.value)} />
                  <p className="mt-1.5 text-label text-text-2">Each task is due on its own day{form.repeat === 'monthly' ? '. In a shorter month it falls on the last day' : ''}. Title, description, client, priority and people are repeated. Pause or stop it under Tasks, Recurring.</p>
                </div>
              )}
            </div>
          )}

          {/* Priority */}
          <div>
            <label className="block text-meta font-semibold mb-1.5 text-text-2">Priority</label>
            <div className="flex gap-2">
              {PRIORITIES.map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => set('priority', p)}
                  aria-pressed={form.priority === p}
                  className="min-h-9 flex-1 rounded-full text-label font-medium capitalize transition-colors max-lg:min-h-11"
                  style={{
                    background: form.priority === p ? priorityTone(p).bg : 'var(--c-track)',
                    color: form.priority === p ? priorityTone(p).fg : 'var(--c-text-2)',
                    border: `1px solid ${form.priority === p ? priorityTone(p).fg : 'transparent'}`,
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Deadline + Estimate */}
          <div className="grid grid-cols-2 gap-4">
            <div className={repeats ? 'hidden' : ''}>
              <label className="block text-meta font-semibold mb-1.5 text-text-2">
                Deadline <span className="text-error">*</span>
              </label>
              <DateTimePicker
                value={form.deadline}
                onChange={v => set('deadline', v)}
                error={!!errors.deadline}
              />
              {errors.deadline && <p className="text-[11px] mt-1 text-error">{errors.deadline}</p>}
            </div>
            <div>
              <label className="block text-meta font-semibold mb-1.5 text-text-2">Estimate</label>
              <div className="grid grid-cols-2 gap-2">
                <input type="number" min="0" step="1" className="input-base" placeholder="Hours" value={form.estimatedHours}
                  onChange={e => set('estimatedHours', e.target.value)} />
                <input type="number" min="0" max="59" step="1" className="input-base" placeholder="Minutes" value={form.estimatedMinutes}
                  onChange={e => set('estimatedMinutes', e.target.value)} />
              </div>
            </div>
          </div>

          {/* Assignees */}
          <div className="relative">
            <label className="block text-meta font-semibold mb-2 text-text-2">Assignees</label>
            {onlyMe ? (
              <div className="input-base min-h-[42px] flex items-center flex-wrap gap-1.5 opacity-70 cursor-not-allowed">
                {form.assignedTo.map(id => {
                  const m = state.teamMembers.find(t => t.id === id);
                  if (!m) return null;
                  return (
                    <div key={m.id} className="flex items-center gap-1.5 px-2 py-1 rounded-sm bg-surface-2 border border-border text-[11px] font-medium text-text">
                      <Avatar name={m.name} size={20} />
                      {m.name.split(' ')[0]}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                ref={assigneeTriggerRef}
                className="input-base min-h-[42px] flex items-center flex-wrap gap-1.5 cursor-pointer"
                onClick={handleAssigneeToggleOpen}
              >
                {form.assignedTo.length === 0 && (
                  <span className="text-text-3 text-[13px]">Select team members...</span>
                )}
                {form.assignedTo.map(id => {
                  const m = state.teamMembers.find(t => t.id === id);
                  if (!m) return null;
                  return (
                    <div key={m.id} className="flex items-center gap-1.5 px-2 py-1 rounded-sm bg-surface-2 border border-border text-[11px] font-medium text-text">
                      <Avatar name={m.name} size={20} />
                      {m.name.split(' ')[0]}
                      <button type="button" onClick={(e) => { e.stopPropagation(); toggleAssignee(m.id); }} aria-label={`Remove ${m.name}`} className="text-text-3 hover:text-error ml-1">
                        <span aria-hidden="true" className="material-symbols-outlined text-[14px]">close</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {errors.assignedTo && <p className="text-[11px] mt-1 text-error">{errors.assignedTo}</p>}

            {!onlyMe && isAssigneeDropdownOpen && typeof document !== 'undefined' && createPortal(
              <div
                ref={assigneePortalRef}
                className="fixed z-[130] mt-1 bg-surface border border-border rounded-md shadow-[var(--shadow-glass)] flex flex-col"
                style={{ top: assigneeCoords.top, left: assigneeCoords.left, width: assigneeCoords.width, maxHeight: 260 }}
              >
                <div className="p-2 border-b border-border flex-shrink-0">
                  <input
                    ref={assigneeSearchRef}
                    type="text"
                    value={assigneeSearch}
                    onChange={e => setAssigneeSearch(e.target.value)}
                    onClick={e => e.stopPropagation()}
                    placeholder="Search team members..."
                    className="input-base text-[12px] py-1.5"
                  />
                </div>
                <div className="overflow-y-auto custom-scrollbar" style={{ maxHeight: 212 }}>
                  {people
                    .filter(m => m.name.toLowerCase().includes(assigneeSearch.trim().toLowerCase()))
                    .map(m => {
                    const selected = form.assignedTo.includes(m.id);
                    return (
                      <div
                        key={m.id}
                        className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-hover transition-colors"
                        onClick={() => {
                          toggleAssignee(m.id);
                        }}
                      >
                        <Avatar name={m.name} size={24} />
                        <div className="flex-1 text-[13px] text-text font-medium">{m.name}</div>
                        {selected && <span className="material-symbols-outlined text-primary text-[18px]">check</span>}
                      </div>
                    );
                  })}
                  {people.length === 0 && (
                    <div className="px-3 py-2.5 text-[12px] text-text-3">No team members available.</div>
                  )}
                  {people.length > 0 && people.filter(m => m.name.toLowerCase().includes(assigneeSearch.trim().toLowerCase())).length === 0 && (
                    <div className="px-3 py-2.5 text-[12px] text-text-3">No matches for &quot;{assigneeSearch}&quot;.</div>
                  )}
                </div>
              </div>,
              document.body
            )}
          </div>
          
          {/* Subtasks Batch for Goals */}
          {!isBatchMode && form.type === 'goal' && (
            <div>
              <label className="block text-meta font-semibold mb-1.5 flex items-center gap-1 text-text-2">
                <span className="material-symbols-outlined text-[14px]">format_list_bulleted</span> Batch Create Subtasks
              </label>
              <textarea 
                className="input-base resize-y" 
                rows={6} 
                placeholder="Enter subtask titles, one per line..."
                value={form.subtasksBatch} 
                onChange={e => set('subtasksBatch', e.target.value)} 
              />
              <p className="text-[11px] text-text-3 mt-1">Each line will be created as a separate subtask under this goal, assigned to the same team.</p>
            </div>
          )}

          {/* Description */}
          <div>
            <label className="block text-meta font-semibold mb-1.5 text-text-2">Description</label>
            <textarea className="input-base resize-y" rows={6} placeholder="What needs to be done?"
              value={form.description} onChange={e => set('description', e.target.value)} />
          </div>

          {/* Drive Link & Tags */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-meta font-semibold mb-1.5 text-text-2">Drive / Asset Link</label>
              <div className="flex flex-col gap-2">
                <input className="input-base" placeholder="https://drive.google.com/..." value={form.driveLink}
                  onChange={e => set('driveLink', e.target.value)} />
                <div className="flex items-center gap-2">
                  <label className="btn-outlined text-[11px] flex-1 border-dashed cursor-pointer flex items-center justify-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">upload_file</span>
                    <span className="truncate">{attachedFile ? attachedFile.name : 'Attach File'}</span>
                    <input
                      type="file"
                      className="hidden"
                      onChange={e => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = ''; // let the same file be re-picked after removing it
                        setUploadError(null);
                        if (f && f.size > MAX_UPLOAD_BYTES) {
                          setUploadError(`"${f.name}" is ${(f.size / 1024 / 1024).toFixed(1)} MB — the limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
                          return;
                        }
                        setAttachedFile(f);
                      }}
                    />
                  </label>
                  {attachedFile && (
                    <button type="button" aria-label="Remove attached file" className="text-error hover:bg-error-soft p-1 rounded-sm" onClick={() => { setAttachedFile(null); setUploadError(null); }}>
                      <span aria-hidden="true" className="material-symbols-outlined text-[16px]">close</span>
                    </button>
                  )}
                </div>
                {attachedFile && !uploadError && (
                  <p className="text-[11px] text-text-3">{(attachedFile.size / 1024).toFixed(0)} KB · uploaded when the task is created</p>
                )}

              </div>
            </div>
            <div>
              <label className="block text-meta font-semibold mb-1.5 text-text-2">Tags (comma-separated)</label>
              <input className="input-base" placeholder="meta, campaign, design" value={form.tags}
                onChange={e => set('tags', e.target.value)} />
            </div>
          </div>
          
          </>
          )}
        </div>

        {uploadError && <p role="alert" className="flex-none px-6 pb-3 text-label text-error">{uploadError}</p>}

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-border">
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="btn-primary"
            style={{ opacity: submitting ? 0.7 : 1 }}
          >
            <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 16 }}>add_task</span>
            {submitting ? 'Creating…' : 'Create Task'}
          </button>
        </div>
      </div>
    </>
  );
}
