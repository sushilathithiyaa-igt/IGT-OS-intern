'use client';

import { isOverdue as taskIsOverdue } from '@/lib/taskDates';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Search, Folder, CheckSquare, Users, Target, Zap, Layers, AlignLeft, X, LayoutDashboard } from 'lucide-react';
import { useApp } from '@/contexts/AppContext';
import { SCRIM_CLASS } from '@/components/ui/scrim';

// Status/priority tones use semantic tokens only; the text label always accompanies the colour.
const STATUS_COLORS: Record<string, string> = {
  todo: 'var(--c-text-2)', in_progress: 'var(--c-info)', in_review: 'var(--c-warning)',
  blocked: 'var(--c-error)', done: 'var(--c-success)', paused: 'var(--c-warning)', rework: 'var(--c-error)',
};

const PRIORITY_COLORS: Record<string, string> = {
  critical: 'var(--c-error)', high: 'var(--c-warning)', medium: 'var(--c-info)', low: 'var(--c-text-2)',
};

const tint = (c: string, pct = 14) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

const QUICK_CREATE_OPTIONS = [
  { label: 'Goal', action: 'create_goal', icon: Target, color: '#7C3AED', desc: 'Project or milestone', type: 'goal' },
  { label: 'Task', action: 'create_task', icon: CheckSquare, color: 'var(--c-primary)', desc: 'A specific work item', type: 'task' },
  { label: 'Subtask', action: 'create_subtask', icon: Layers, color: '#3B82F6', desc: 'Part of a task', type: 'subtask' },
];

const STATIC_ROUTES = [
  { label: 'My Day', icon: Zap, url: '/my-workspace' },
  { label: 'Dashboard', icon: LayoutDashboard, url: '/dashboard' },
  { label: 'Task Board', icon: CheckSquare, url: '/tasks' },
  { label: 'Clients', icon: Folder, url: '/clients' },
  { label: 'Team Directory', icon: Users, url: '/team' },
  { label: 'Calendar', icon: AlignLeft, url: '/calendar' },
];

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { state } = useApp();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(o => !o);
      }
    };
    const openEvent = () => setOpen(true);
    document.addEventListener('keydown', down);
    window.addEventListener('open-command-palette', openEvent);
    return () => {
      document.removeEventListener('keydown', down);
      window.removeEventListener('open-command-palette', openEvent);
    };
  }, []);

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  const close = () => setOpen(false);

  if (!open) return null;

  const q = query.toLowerCase().trim();

  const taskResults = q.length > 0
    ? state.tasks
        .filter(t =>
          (t.title || '').toLowerCase().includes(q) ||
          (t.id || '').toLowerCase().includes(q) ||
          (t.description || '').toLowerCase().includes(q)
        )
        .slice(0, 6)
    : [];

  const clientResults = q.length > 0
    ? state.clients
        .filter(c => (c.name || '').toLowerCase().includes(q) || (c.code || (c as any).short_code || '').toLowerCase().includes(q))
        .slice(0, 3)
    : [];

  const pageResults = q.length > 0
    ? STATIC_ROUTES.filter(r => r.label.toLowerCase().includes(q))
    : STATIC_ROUTES;

  const handleNavigate = (url: string) => {
    close();
    router.push(url);
  };

  const handleOpenTask = (taskId: string) => {
    close();
    window.dispatchEvent(new CustomEvent('open-task-drawer', { detail: { taskId } }));
  };

  const handleQuickCreate = (type: string) => {
    close();
    window.dispatchEvent(new CustomEvent('open-new-task-modal', {
      detail: { title: query.trim(), type }
    }));
  };


  return (
    <div
      className={`fixed inset-0 z-[300] flex items-start justify-center px-3 pt-[10vh] ${SCRIM_CLASS}`}
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="glass-strong w-full max-w-2xl rounded-2xl overflow-hidden"
        style={{
          boxShadow: 'var(--shadow-modal)',
          animation: 'paletteIn 0.16s ease-out',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <Search className="w-5 h-5 mr-3 flex-shrink-0" style={{ color: 'var(--c-primary)' }} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search tasks, clients, or pages"
            className="flex-1 bg-transparent outline-none text-[15px] placeholder:text-[color:var(--c-text-3)]"
            style={{ color: 'var(--c-text)' }}
            placeholder="Search tasks, clients, or type to create…"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') close(); }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors duration-100 hover:bg-[var(--c-hover)] active:bg-[var(--c-hover-strong)]"
              style={{ color: 'var(--c-text-2)' }}
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <kbd
            className="ml-2 px-1.5 py-0.5 rounded-sm text-[11px] font-mono font-bold"
            style={{ background: 'var(--c-surface-3)', color: 'var(--c-text-2)', border: '1px solid var(--c-border)' }}
          >
            esc
          </kbd>
        </div>

        <div className="max-h-[480px] overflow-y-auto custom-scrollbar" style={{ paddingBottom: 8 }}>

          {/* ── Quick Create (always shown when query has text) ── */}
          {q.length > 0 && (
            <div className="px-3 pt-4 pb-2">
              <div
                className="text-meta font-semibold mb-2 px-1"
                style={{ color: 'var(--c-text-2)' }}
              >
                Quick Create
              </div>
              <div className="flex flex-col gap-1">
                {QUICK_CREATE_OPTIONS.map(opt => {
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.action}
                      onClick={() => handleQuickCreate(opt.type)}
                      type="button"
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-left w-full transition-colors duration-100 hover:bg-[var(--c-hover)] active:bg-[var(--c-hover-strong)]"
                      style={{
                        background: tint(opt.color, 8),
                        border: `1px solid ${tint(opt.color, 25)}`,
                      }}
                    >
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                        style={{ background: tint(opt.color, 14) }}
                      >
                        <Icon className="w-4 h-4" style={{ color: opt.color }} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[11px] font-semibold" style={{ color: 'var(--c-text-2)' }}>
                          Create {opt.label}
                        </div>
                        <div
                          className="text-[13px] font-semibold truncate"
                          style={{ color: 'var(--c-text)' }}
                        >
                          &ldquo;{query.trim()}&rdquo;
                        </div>
                      </div>
                      <div
                        className="text-meta font-semibold flex-shrink-0"
                        style={{ color: 'var(--c-text-2)' }}
                      >
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Task Results ── */}
          {taskResults.length > 0 && (
            <div className="px-3 pt-4 pb-2">
              <div
                className="text-meta font-semibold mb-2 px-1"
                style={{ color: 'var(--c-text-3)' }}
              >
                Tasks — {taskResults.length} found
              </div>
              <div className="flex flex-col gap-1">
                {taskResults.map(task => {
                  const client = state.clients.find(c => c.id === task.clientId);
                  const statusColor = STATUS_COLORS[task.status] || 'var(--c-text-2)';
                  const priorityColor = PRIORITY_COLORS[task.priority] || 'var(--c-text-2)';
                  const isOverdue = taskIsOverdue(task);
                  return (
                    <button
                      key={task.id}
                      onClick={() => handleOpenTask(task.id)}
                      type="button"
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-left w-full transition-colors duration-100 hover:bg-[var(--c-hover)] active:bg-[var(--c-hover-strong)]"
                    >
                      <div
                        className="w-2 h-2 rounded-full flex-shrink-0 mt-0.5"
                        style={{ background: statusColor }}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="text-[13px] font-semibold truncate"
                            style={{ color: 'var(--c-text)' }}
                          >
                            {task.title}
                          </span>
                          <span
                            className="text-[11px] font-mono flex-shrink-0"
                            style={{ color: 'var(--c-text-3)' }}
                          >
                            {task.id}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          {client && (
                            <span className="text-[11px] font-semibold" style={{ color: 'var(--c-primary)' }}>
                              {client.code}
                            </span>
                          )}
                          <span
                            className="px-1.5 py-0.5 rounded-sm text-meta font-semibold "
                            style={{ background: tint(priorityColor), color: priorityColor }}
                          >
                            {task.priority}
                          </span>
                          <span
                            className="px-1.5 py-0.5 rounded-sm text-[11px] font-semibold"
                            style={{ background: tint(statusColor), color: statusColor }}
                          >
                            {task.status.replace(/_/g, ' ')}
                          </span>
                          {task.deadline && (
                            <span
                              className="text-[11px]"
                              style={{ color: isOverdue ? 'var(--c-error)' : 'var(--c-text-2)' }}
                            >
                              {isOverdue ? '⚠ ' : ''}
                              {new Date(task.deadline).toLocaleDateString('en-IN', {
                                day: 'numeric',
                                month: 'short',
                              })}
                            </span>
                          )}
                        </div>
                      </div>
                      <div
                        className="text-[11px] font-semibold flex-shrink-0 self-center px-2 py-1 rounded-md"
                        style={{ background: 'var(--c-surface-3)', color: 'var(--c-text-2)' }}
                      >
                        Open ↗
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Client Results ── */}
          {clientResults.length > 0 && (
            <div className="px-3 pt-4 pb-2">
              <div
                className="text-meta font-semibold mb-2 px-1"
                style={{ color: 'var(--c-text-3)' }}
              >
                Clients
              </div>
              <div className="flex flex-col gap-1">
                {clientResults.map(client => {
                  const clientTasks = state.tasks.filter(
                    t => t.clientId === client.id && t.status !== 'done'
                  );
                  return (
                    <button
                      key={client.id}
                      onClick={() => handleNavigate(`/clients/${client.id}`)}
                      type="button"
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-left w-full transition-colors duration-100 hover:bg-[var(--c-hover)] active:bg-[var(--c-hover-strong)]"
                    >
                      <div
                        className="w-8 h-8 rounded-md flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                        style={{ background: tint(client.color || 'var(--c-primary)', 18), color: 'var(--c-text)' }}
                      >
                        {(client.code || (client as any).short_code || 'CL').slice(0, 2)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div
                          className="text-[13px] font-semibold"
                          style={{ color: 'var(--c-text)' }}
                        >
                          {client.name}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--c-text-2)' }}>
                          {clientTasks.length} active tasks · {client.category}
                        </div>
                      </div>
                      <Folder className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--c-text-2)' }} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Pages / Navigate ── */}
          {pageResults.length > 0 && (
            <div className="px-3 pt-4 pb-2">
              <div
                className="text-meta font-semibold mb-2 px-1"
                style={{ color: 'var(--c-text-3)' }}
              >
                {q ? 'Pages' : 'Navigate'}
              </div>
              <div className="flex flex-col gap-1">
                {pageResults.map(page => {
                  const Icon = page.icon;
                  return (
                    <button
                      key={page.url}
                      onClick={() => handleNavigate(page.url)}
                      type="button"
                      className="flex items-center gap-3 px-3 py-2 rounded-xl text-left w-full transition-colors duration-100 hover:bg-[var(--c-hover)] active:bg-[var(--c-hover-strong)]"
                    >
                      <Icon className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--c-text-2)' }} />
                      <span
                        className="text-[13px] font-medium"
                        style={{ color: 'var(--c-text-2)' }}
                      >
                        {page.label}
                      </span>
                      <span className="ml-auto text-[11px]" style={{ color: 'var(--c-text-2)' }}>
                        {page.url}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── No Results ── */}
          {q.length > 0 &&
            taskResults.length === 0 &&
            clientResults.length === 0 &&
            pageResults.length === 0 && (
              <div className="p-8 text-center" style={{ color: 'var(--c-text-3)' }}>
                <Search className="w-8 h-8 mx-auto mb-3 opacity-30" />
                <p className="text-[13px]">No results for &ldquo;{query}&rdquo;</p>
                <p className="text-[11px] mt-1">
                  Use the Quick Create options above to create a new task
                </p>
              </div>
            )}
        </div>

        {/* Footer */}
        <div
          className="px-4 py-2.5 flex items-center justify-between text-[11px] font-medium"
          style={{
            borderTop: '1px solid var(--c-border)',
            background: 'var(--c-surface-2)',
            color: 'var(--c-text-2)',
          }}
        >
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1">
              <kbd
                className="rounded px-1"
                style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)' }}
              >
                ↵
              </kbd>{' '}
              open / create
            </span>
            <span className="flex items-center gap-1">
              <kbd
                className="rounded px-1"
                style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)' }}
              >
                esc
              </kbd>{' '}
              close
            </span>
          </div>
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
            Invictus Command Palette
          </span>
        </div>
      </div>
    </div>
  );
}
