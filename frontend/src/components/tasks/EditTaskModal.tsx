'use client';

import Avatar from '@/components/ui/Avatar';
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { Task, CATEGORY_LABELS, TaskCategory } from '@/lib/data';
import DateTimePicker from '@/components/ui/DateTimePicker';
import { assignOptions } from '@/lib/assignScope';
import { useAuth } from '@/contexts/AuthContext';
import { priorityTone } from './taskTokens';
import { useEscapeKey } from './useEscapeKey';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  task: Task | null;
  isOpen: boolean;
  onClose: () => void;
}

const PRIORITIES: Task['priority'][] = ['critical', 'high', 'medium', 'low'];
const CATEGORIES = Object.keys(CATEGORY_LABELS) as TaskCategory[];

export default function EditTaskModal({ task, isOpen, onClose }: Props) {
  const { state, updateTask } = useApp();
  const confirm = useConfirm();
  const currentUser = state.teamMembers.find((m) => m.id === state.currentUserId);
  const { user } = useAuth();
  const people = assignOptions(currentUser, user?.canAssignAnywhere, state.teamMembers);

  const [form, setForm] = useState({
    title: '',
    description: '',
    priority: 'medium' as Task['priority'],
    category: 'operations' as TaskCategory,
    estimatedHours: 1,
    deadline: '',
    assignedTo: [] as string[],
    tags: [] as string[],
  });

  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);

  // Escape follows the same discard-confirmation path as a backdrop click.
  const dialogRef = useDialogFocus(isOpen);
  useEscapeKey(async () => {
    if (!task) return;
    const isDirty = form.title !== task.title || form.description !== (task.description || '');
    if (!isDirty || (await confirm('Discard unsaved edits?', { confirmLabel: 'Discard', danger: true }))) onClose();
  }, isOpen && !!task);

  useEffect(() => {
    if (task) {
      setForm({
        title: task.title,
        description: task.description || '',
        priority: task.priority,
        category: task.category,
        estimatedHours: task.estimatedHours,
        deadline: task.deadline || '',
        assignedTo: task.assignedTo || [],
        tags: task.tags || [],
      });
      setTagInput('');
    }
  }, [task]);

  if (!isOpen || !task) return null;

  const toggleAssignee = (memberId: string) => {
    setForm((prev) => ({
      ...prev,
      assignedTo: prev.assignedTo.includes(memberId)
        ? prev.assignedTo.filter((id) => id !== memberId)
        : [...prev.assignedTo, memberId],
    }));
  };

  const addTag = () => {
    const tag = tagInput.trim().toLowerCase().replace(/\s+/g, '-');
    if (tag && !form.tags.includes(tag)) {
      setForm((prev) => ({ ...prev, tags: [...prev.tags, tag] }));
    }
    setTagInput('');
  };

  const removeTag = (tag: string) => {
    setForm((prev) => ({ ...prev, tags: prev.tags.filter((t) => t !== tag) }));
  };

  const handleSave = async () => {
    if (!form.title.trim()) return;
    setSaving(true);

    const updates: Partial<Task> = {
      title: form.title.trim(),
      description: form.description.trim(),
      priority: form.priority,
      category: form.category,
      estimatedHours: Number(form.estimatedHours) || 1,
      deadline: form.deadline || null,
      assignedTo: form.assignedTo,
      tags: form.tags,
    };

    const saved = await updateTask(task.id, updates);
    setSaving(false);
    if (saved) onClose(); // otherwise the reason is shown and the edits stay here
  };

  const handleBackdropClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const isDirty = form.title !== task.title || form.description !== (task.description || '');
    if (!isDirty) {
      onClose();
    } else if (await confirm('Discard unsaved edits?', { confirmLabel: 'Discard', danger: true })) {
      onClose();
    }
  };

  const content = (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 scrim"
      onClick={handleBackdropClick}
    >
      <div
        ref={dialogRef} tabIndex={-1} role="dialog"
        aria-modal="true"
        aria-labelledby="edit-task-title"
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl shadow-[var(--shadow-modal)] flex flex-col custom-scrollbar bg-surface border border-border"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-6 py-4 border-b flex-shrink-0"
          style={{ borderColor: 'var(--c-border)' }}
        >
          <div className="flex items-center gap-2">
            <h2
              id="edit-task-title"
              className="font-semibold text-[16px] text-text"
            >
              Edit Task
            </h2>
          </div>
          <button
            onClick={handleBackdropClick}
            aria-label="Close"
            className="w-8 h-8 flex items-center justify-center rounded-md transition-colors text-text-2 bg-surface-2 hover:bg-hover"
          >
            <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 18 }}>
              close
            </span>
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 flex-1">
          {/* Title */}
          <div>
            <label
              htmlFor="edit-task-title-input"
              className="block text-meta font-semibold text-text-3 mb-1.5"
            >
              Task Title <span className="text-error">*</span>
            </label>
            <input
              id="edit-task-title-input"
              className="input-base w-full"
              placeholder="Enter task title..."
              value={form.title}
              onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
              data-autofocus
            />
          </div>

          {/* Description */}
          <div>
            <label
              htmlFor="edit-task-desc"
              className="block text-meta font-semibold text-text-3 mb-1.5"
            >
              Description
            </label>
            <textarea
              id="edit-task-desc"
              className="input-base w-full resize-none"
              rows={3}
              placeholder="Describe what needs to be done..."
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            />
          </div>

          {/* Priority + Category row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                className="block text-meta font-semibold text-text-3 mb-1.5"
              >
                Priority
              </label>
              <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Priority">
                {PRIORITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={form.priority === p}
                    onClick={() => setForm((prev) => ({ ...prev, priority: p }))}
                    className="text-[12px] font-semibold px-2.5 py-1 rounded-sm transition-colors border"
                    style={{
                      background:
                        form.priority === p
                          ? priorityTone(p).bg
                          : 'var(--c-surface-2)',
                      color:
                        form.priority === p
                          ? priorityTone(p).fg
                          : 'var(--c-text-2)',
                      borderColor:
                        form.priority === p
                          ? priorityTone(p).fg
                          : 'var(--c-border)',
                    }}
                  >
                    {p.charAt(0).toUpperCase() + p.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="edit-task-category"
                className="block text-meta font-semibold text-text-3 mb-1.5"
              >
                Category
              </label>
              <select
                id="edit-task-category"
                className="input-base w-full text-[13px]"
                value={form.category}
                onChange={(e) =>
                  setForm((p) => ({ ...p, category: e.target.value as TaskCategory }))
                }
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Deadline + Estimated Hours */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                className="block text-meta font-semibold text-text-3 mb-1.5"
              >
                Deadline
              </label>
              <DateTimePicker
                value={form.deadline}
                onChange={(v) => setForm((p) => ({ ...p, deadline: v }))}
              />
            </div>

            <div>
              <label
                htmlFor="edit-task-hours"
                className="block text-meta font-semibold text-text-3 mb-1.5"
              >
                Estimated Hours
              </label>
              <input
                id="edit-task-hours"
                type="number"
                min={0.5}
                step={0.5}
                className="input-base w-full text-[13px] tabular-nums"
                value={form.estimatedHours}
                onChange={(e) =>
                  setForm((p) => ({ ...p, estimatedHours: parseFloat(e.target.value) || 1 }))
                }
              />
            </div>
          </div>

          {/* Assignees */}
          {people.length > 0 && (
            <div>
              <label
                className="block text-meta font-semibold text-text-3 mb-2"
              >
                Assigned To
              </label>
              <div className="grid grid-cols-2 gap-1.5 max-h-[160px] overflow-y-auto custom-scrollbar pr-1">
                {people.map((m) => {
                  const selected = form.assignedTo.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleAssignee(m.id)}
                      aria-pressed={selected}
                      className="flex items-center gap-2 p-2 rounded-md text-left transition-colors border"
                      style={{
                        background: selected
                          ? 'var(--c-primary-soft)'
                          : 'var(--c-surface-2)',
                        borderColor: selected ? 'var(--c-primary)' : 'var(--c-border)',
                      }}
                    >
                      <Avatar name={m.name} size={24} />
                      <div className="min-w-0">
                        <p
                          className="text-[12px] font-semibold truncate"
                          style={{ color: selected ? 'var(--c-primary)' : 'var(--c-text)' }}
                        >
                          {m.name}
                        </p>
                        <p
                          className="text-[11px] truncate text-text-3"
                        >
                          {m.department}
                        </p>
                      </div>
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="material-symbols-outlined ml-auto flex-shrink-0 text-primary"
                          style={{ fontSize: 16 }}
                        >
                          check_circle
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tags */}
          <div>
            <label
              className="block text-meta font-semibold text-text-3 mb-1.5"
            >
              Tags
            </label>
            <div className="flex gap-2">
              <input
                className="input-base flex-1 text-[13px]"
                placeholder="Add a tag and press Enter..."
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTag();
                  }
                }}
              />
              <button
                type="button"
                onClick={addTag}
                className="btn-secondary !text-[12px]"
              >
                Add
              </button>
            </div>
            {form.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {form.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-sm bg-surface-2 text-text-2 border border-border"
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() => removeTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="ml-0.5 hover:text-error transition-colors"
                    >
                      <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 12 }}>
                        close
                      </span>
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border bg-surface-2 flex-shrink-0"
        >
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!form.title.trim() || saving}
            onClick={handleSave}
            className="btn-primary"
          >
            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>
              {saving ? 'hourglass_empty' : 'save'}
            </span>
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof window === 'undefined') return null;
  return createPortal(content, document.body);
}
