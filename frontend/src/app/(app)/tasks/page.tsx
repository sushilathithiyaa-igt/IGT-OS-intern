'use client';
import Avatar from '@/components/ui/Avatar';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import { useApp } from '@/contexts/AppContext';
import { useWorkload } from '@/lib/useWorkload';
import TaskCard from '@/components/tasks/TaskCard';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import NewTaskModal from '@/components/tasks/NewTaskModal';
import RecurringTasks from '@/components/tasks/RecurringTasks';
import { useTaskMove } from '@/components/tasks/useTaskMove';
import dynamic from 'next/dynamic';
const GanttView = dynamic(() => import('@/components/tasks/GanttView'), {
  loading: () => (
    <div className="flex items-center justify-center h-64 text-app-text2 text-sm animate-pulse">
      Loading Gantt chart...
    </div>
  ),
  ssr: false,
});
import { Task, STATUS_CONFIG, PRIORITY_CONFIG, isOverdue, isDueToday } from '@/lib/data';
import { priorityTone, statusTone } from '@/components/tasks/taskTokens';

import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { deadlineText } from '@/lib/format';
import { dayOf, localDay } from '@/lib/taskDates';
import StatusChip, { taskStatusTone } from '@/components/ui/StatusChip';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useProjects } from '@/lib/useProjects';

const STATUSES: Task['status'][] = ['todo', 'in_progress', 'paused', 'blocked', 'in_review', 'rework', 'done'];

// How long a completed task stays on the boards before being archived out of view.
const DONE_VISIBLE_DAYS = 7;

// A done task counts as archived once it's been finished for more than DONE_VISIBLE_DAYS.
// Tasks completed before completed_at existed fall back to updatedAt; if neither is present
// the task is kept visible rather than being hidden on a guess.
function isArchivedDone(t: Task): boolean {
  const finishedAt = t.completedAt || t.updatedAt;
  if (!finishedAt) return false;
  const ms = new Date(finishedAt).getTime();
  if (Number.isNaN(ms)) return false;
  return Date.now() - ms > DONE_VISIBLE_DAYS * 24 * 60 * 60 * 1000;
}

function TasksPageInner() {
  const { state } = useApp();
  const move = useTaskMove();
  const searchParams = useSearchParams();
  const defaultView = (searchParams.get('view') as any) || 'board';
  const [view, setView] = useState<'board' | 'list' | 'calendar' | 'gantt' | 'team' | 'goals' | 'recurring'>(defaultView);
  const [calendarView, setCalendarView] = useState<'month' | 'year'>('month');
  // Which task type the New Task modal should open on. "Create Goal" has to preset this —
  // without it the button opened a form defaulted to Standard Task, so unless you noticed
  // the Type dropdown you'd create an ordinary task that never showed up under Goals.
  const [modalDefaultType, setModalDefaultType] = useState<'goal' | 'task' | 'subtask' | undefined>(undefined);

  // Update view when URL changes
  useEffect(() => {
    const v = searchParams.get('view') as any;
    if (v) setView(v);
  }, [searchParams]);
  const [isBrowser, setIsBrowser] = useState(false);
  const [currentMonth, setCurrentMonth] = useState(new Date());

  useEffect(() => {
    setIsBrowser(true);
  }, []);
  const [clientFilter, setClientFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const { projects } = useProjects();
  const clientOf = useCallback((id: string) => state.clients.find(c => c.id === id), [state.clients]);
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false); // phones only
  const projectName = (id?: string | null) => (id ? projects.find(p => p.id === id)?.name : undefined);
  const [priorityFilter, setPriorityFilter] = useState('');
  const [memberFilter, setMemberFilter] = useState('');
  // Drill-down from the dashboard's Tasks Overview tiles (?status=active|due-today|overdue|in-review)
  // ?scope=active|other narrows to active clients, or to everything else (on hold, historical), so a dashboard figure opens exactly the tasks it counted
  const [scopeFilter, setScopeFilter] = useState(() => searchParams.get('scope') || '');
  const { tasks: scoped } = useWorkload();
  const inScope = useMemo(() => new Set(scoped.map(t => t.id)), [scoped]);
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') || '');
  useEffect(() => {
    const s = searchParams.get('status');
    if (s) { setStatusFilter(s); setScopeFilter(searchParams.get('scope') || ''); }
  }, [searchParams]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [ganttModalDate, setGanttModalDate] = useState<Date | null>(null);

  useEffect(() => {
    if (!ganttModalDate) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setGanttModalDate(null); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [ganttModalDate]);

  // Sorting state for list view. Defaults to newest-created first so a task you've just
  // added is always the top row — sorting by deadline (the old default) buried it wherever
  // its due date happened to fall, which in a long list meant it looked like nothing happened.
  const [sortField, setSortField] = useState<'title'|'client'|'status'|'priority'|'deadline'|'created'>('created');
  const [sortOrder, setSortOrder] = useState<'asc'|'desc'>('desc');
  // Opt-in escape hatch so archived-out completed work is still reachable from the UI,
  // not just from the database.
  const [showArchivedDone, setShowArchivedDone] = useState(false);

  // Counted off the unfiltered list so the toggle reports the true total, independent of
  // whichever client/priority/member filters happen to be applied.
  const archivedDoneCount = useMemo(
    () => state.tasks.filter(t => t.type !== 'goal' && t.status === 'done' && isArchivedDone(t)).length,
    [state.tasks]
  );

  const q = query.trim().toLowerCase();
  const tasks = useMemo(() => state.tasks.filter(t => {
    // Exclude goals from standard views, only show in "goals" view
    if (view === 'goals' && t.type !== 'goal') return false;
    if (view !== 'goals' && t.type === 'goal') return false;

    // Completed work drops off the boards a week after it was finished, so the list stays
    // about what's live. Nothing is deleted — the rows remain in Postgres and still count
    // towards dashboards, analytics and the audit trail; they're only hidden here. Ticking
    // "Show archived" below brings them back into view.
    if (!showArchivedDone && t.status === 'done' && isArchivedDone(t)) return false;

    if (q && ![t.title, clientOf(t.clientId)?.name, ...(t.tags || [])].join(' ').toLowerCase().includes(q)) return false;
    if (clientFilter && t.clientId !== clientFilter) return false;
    if (projectFilter && t.projectId !== projectFilter) return false;
    if (priorityFilter && t.priority !== priorityFilter) return false;
    if (memberFilter && !t.assignedTo.includes(memberFilter)) return false;

    if (statusFilter === 'active' && (t.status === 'done' || t.status === 'cancelled')) return false;
    if (statusFilter === 'overdue' && !isOverdue(t)) return false;
    if (statusFilter === 'in-review' && t.status !== 'in_review') return false;
    if (statusFilter === 'due-today' && !isDueToday(t)) return false;
    if (scopeFilter && inScope.has(t.id) !== (scopeFilter === 'active')) return false;

    // Which tasks a person may see is decided by the server.
    return true;
  }), [state.tasks, view, q, clientOf, clientFilter, projectFilter, priorityFilter, memberFilter, statusFilter, scopeFilter, inScope, showArchivedDone]);

  const sortedTasks = useMemo(() => [...tasks].sort((a, b) => {
    let cmp = 0;
    if (sortField === 'title') cmp = a.title.localeCompare(b.title);
    else if (sortField === 'status') cmp = a.status.localeCompare(b.status);
    else if (sortField === 'priority') cmp = a.priority.localeCompare(b.priority);
    else if (sortField === 'deadline') {
      const da = a.deadline ? new Date(a.deadline).getTime() : 0;
      const db = b.deadline ? new Date(b.deadline).getTime() : 0;
      cmp = da - db;
    } else if (sortField === 'created') {
      // Optimistically-created tasks carry a client-side createdAt until the backend row
      // comes back, so a brand new task sorts to the top immediately rather than after a refetch.
      const ca2 = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const cb2 = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      cmp = ca2 - cb2;
    } else if (sortField === 'client') {
      const ca = clientOf(a.clientId)?.name || '';
      const cb = clientOf(b.clientId)?.name || '';
      cmp = ca.localeCompare(cb);
    }
    return sortOrder === 'asc' ? cmp : -cmp;
  }), [tasks, sortField, sortOrder, clientOf]);

  const onDragEnd = useCallback((result: DropResult) => {
    const { destination, source, draggableId } = result;
    if (!destination) return;
    if (destination.droppableId === source.droppableId && destination.index === source.index) return;
    
    const task = state.tasks.find(t => t.id === draggableId);
    if (task) move(task, destination.droppableId as Task['status']);
  }, [state.tasks, move]);

  const activeFilters = [statusFilter, clientFilter, projectFilter, priorityFilter, memberFilter].filter(Boolean).length;

  if (!isBrowser) return null; // Prevent hydration mismatch with DND

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="mb-4 flex flex-none flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="page-title">Tasks</h1>
        <div role="group" aria-label="Task view" className="seg">
          {([['board', 'Board'], ['list', 'List'], ['calendar', 'Calendar'], ['gantt', 'Gantt'], ['goals', 'Goals'], ['recurring', 'Recurring']] as const).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}>{label}</button>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div hidden={view === 'recurring'} className="mb-4 flex flex-none flex-wrap items-center gap-2 [&_select]:!w-auto max-sm:[&_select]:!w-full max-sm:[&_select]:!max-w-none [&_select]:max-w-[190px]">
        <input type="search" aria-label="Search these tasks" placeholder="Search these tasks" className="input-base min-w-0 max-sm:flex-1 sm:!w-[210px]" value={query} onChange={e => setQuery(e.target.value)} />
        <button type="button" className="btn-secondary sm:!hidden" aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)}>Filters{activeFilters ? ` (${activeFilters})` : ''}</button>
        <div className={`${showFilters ? 'max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:gap-2' : 'max-sm:hidden'} sm:contents`}>
        <select aria-label="Filter by status" className="input-base" value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setScopeFilter(''); }}>
          <option value="">Any status</option><option value="active">Open</option><option value="overdue">Late</option><option value="due-today">Due today</option><option value="in-review">In review</option>
        </select>
        <select aria-label="Filter by client" className="input-base" value={clientFilter} onChange={e => setClientFilter(e.target.value)}>
          <option value="">All clients</option>
          {state.clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {projects.length > 0 && (
          <select aria-label="Filter by project" className="input-base" value={projectFilter} onChange={e => setProjectFilter(e.target.value)}>
            <option value="">All projects</option>
            {projects.filter(p => !clientFilter || p.client_id === clientFilter).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <select aria-label="Filter by priority" className="input-base" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)}>
          <option value="">All priorities</option>
          {Object.keys(PRIORITY_CONFIG).map(p => <option key={p} value={p}>{PRIORITY_CONFIG[p as Task['priority']].label}</option>)}
        </select>
        <select aria-label="Filter by team member" className="input-base" value={memberFilter} onChange={e => setMemberFilter(e.target.value)}>
          <option value="">Everyone</option>
          {state.teamMembers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        </div>
        {scopeFilter && (
          <span className="inline-flex min-h-[34px] items-center gap-1 rounded-full bg-primary-soft pl-3 text-label font-medium text-primary">
            {scopeFilter === 'active' ? 'Active clients only' : 'On-hold, past or test clients only'}
            <button type="button" onClick={() => setScopeFilter('')} className="icon-btn !h-8 !w-8" aria-label="Show all clients"><X className="h-4 w-4" aria-hidden /></button>
          </span>
        )}

        {/* Completed work older than a week is hidden by default; this brings it back. Only
            offered when there's actually something archived to show. */}
        {archivedDoneCount > 0 && (
          <label
            className="inline-flex min-h-[34px] cursor-pointer select-none items-center gap-2 px-1.5 text-label text-text-2 max-lg:min-h-11"
            title={`${archivedDoneCount} completed task(s) finished more than ${DONE_VISIBLE_DAYS} days ago`}
          >
            <input
              type="checkbox"
              className="accent-[var(--c-primary)]"
              checked={showArchivedDone}
              onChange={e => setShowArchivedDone(e.target.checked)}
            />
            Show archived ({archivedDoneCount})
          </label>
        )}
      </div>

      {/* Board View */}
      {view === 'board' && (
        <DragDropContext onDragEnd={onDragEnd}>
          <div className="custom-scrollbar flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2 max-sm:snap-x max-sm:snap-mandatory max-sm:[&>section]:snap-start">
            {STATUSES.map(s => {
              const sc = { label: STATUS_CONFIG[s].label, color: statusTone(s).fg, bg: statusTone(s).bg };
              const colTasks = tasks.filter(t => t.status === s);
              return (
                <section key={s} aria-label={`${sc.label}, ${colTasks.length} tasks`} className="flex h-full max-h-full w-[304px] flex-none flex-col overflow-hidden rounded-[var(--radius-card)] bg-[color-mix(in_srgb,var(--c-track)_70%,var(--c-bg))] max-sm:w-[calc(100vw-56px)]">
                  <div className="flex items-center gap-2 px-4 pb-2 pt-3.5">
                    <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: sc.color }} />
                    <h2 className="text-body font-semibold text-text">{sc.label}</h2>
                    <span className="tabular text-label text-text-2">{colTasks.length}</span>
                  </div>
                  {/* Tasks List */}
                  <Droppable droppableId={s}>
                    {(provided) => (
                      <div 
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className="custom-scrollbar flex flex-1 flex-col gap-2 overflow-y-auto p-2.5 pt-1"
                      >
                        {colTasks.length === 0 && (
                          <p className="px-1.5 py-3 text-label text-text-2">No tasks here.</p>
                        )}
                        {colTasks.map((t, index) => (
                          <Draggable key={t.id} draggableId={t.id} index={index} disableInteractiveElementBlocking>
                            {(provided, snapshot) => (
                              <div
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                {...provided.dragHandleProps}
                                style={{
                                  ...provided.draggableProps.style,
                                  opacity: snapshot.isDragging ? 0.8 : 1,
                                }}
                              >
                                <TaskCard task={t} projectName={projectName(t.projectId)} onClick={() => setSelectedTaskId(t.id)} />
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                        {s === 'todo' && (
                          <button type="button" onClick={() => { setModalDefaultType(undefined); setModalOpen(true); }} className="btn-ghost justify-start"><Plus className="h-4 w-4" aria-hidden />Add task</button>
                        )}
                      </div>
                    )}
                  </Droppable>
                </section>
              );
            })}
          </div>
        </DragDropContext>
      )}

      {/* List View */}
      {view === 'list' && (
        <div className="card custom-scrollbar min-h-0 flex-1 overflow-auto hover:!border-transparent" tabIndex={0} role="region" aria-label="Task list">
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-border-strong">
                {([['title', 'Task', ''], ['client', 'Client', 'max-md:hidden'], ['status', 'Status', 'max-sm:hidden'], ['priority', 'Priority', 'max-lg:hidden'], ['deadline', 'Deadline', ''], ['created', 'Created', 'max-xl:hidden']] as const).map(([id, label, hide]) => {
                  const on = sortField === id, Icon = on && sortOrder === 'desc' ? ArrowDown : ArrowUp;
                  return (
                    <th key={id} scope="col" aria-sort={on ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'} className={`px-1.5 py-1.5 first:pl-3 ${hide}`}>
                      <button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-label font-medium text-text-2 hover:bg-hover hover:text-text max-lg:min-h-11"
                        onClick={() => { if (on) setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc'); else { setSortField(id); setSortOrder(id === 'created' ? 'desc' : 'asc'); } }}>
                        {label}{on && <Icon className="h-3.5 w-3.5" aria-hidden />}
                      </button>
                    </th>);
                })}
              </tr>
            </thead>
            <tbody>
              {sortedTasks.map(t => {
                const client = clientOf(t.clientId), project = projectName(t.projectId), late = isOverdue(t);
                return (
                  <tr key={t.id} onClick={() => setSelectedTaskId(t.id)} className="cursor-pointer border-b border-border last:border-0 hover:bg-hover [&>td]:px-3.5 [&>td]:py-2.5 [&>td:first-child]:pl-5">
                    <td className="[overflow-wrap:anywhere]">
                      <button type="button" className={`text-left font-semibold ${t.status === 'done' || t.status === 'cancelled' ? 'text-text-2 line-through' : 'text-text'}`}>{t.title}</button>
                      <span className="block text-label text-text-2 md:hidden">{[client?.name, STATUS_CONFIG[t.status].label].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className="text-text-2 [overflow-wrap:anywhere] max-md:hidden">{client?.name}{project && <span className="block text-label">{project}</span>}</td>
                    <td className="max-sm:hidden"><StatusChip tone={taskStatusTone(t.status)}>{STATUS_CONFIG[t.status].label}</StatusChip></td>
                    <td className="max-lg:hidden" style={{ color: priorityTone(t.priority).fg }}>{PRIORITY_CONFIG[t.priority].label}</td>
                    <td className={`tabular whitespace-nowrap ${late ? 'font-medium text-error' : 'text-text-2'}`}>{t.deadline ? deadlineText(t.deadline) : 'No date'}{late && <span className="sr-only"> (late)</span>}</td>
                    <td className="tabular whitespace-nowrap text-text-2 max-xl:hidden">{t.createdAt ? deadlineText(t.createdAt.slice(0, 10)) : ''}</td>
                  </tr>
                );
              })}
              {sortedTasks.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-text-2">No tasks match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {/* Calendar View */}
      {view === 'calendar' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-hidden rounded-lg bg-surface p-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-[16px] font-semibold text-text">
              {calendarView === 'month' 
                ? currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
                : currentMonth.getFullYear()
              }
            </h3>
            <div className="flex items-center gap-4">
              {/* Toggle Month/Year */}
              <div className="seg" role="group" aria-label="Calendar range">
                <button 
                  onClick={() => setCalendarView('month')}
                  aria-pressed={calendarView === 'month'}
                >Month</button>
                <button 
                  onClick={() => setCalendarView('year')}
                  aria-pressed={calendarView === 'year'}
                >Year</button>
              </div>

              {/* Navigation */}
              <div className="seg">
                <button 
                  onClick={() => setCurrentMonth(calendarView === 'month' 
                    ? new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1)
                    : new Date(currentMonth.getFullYear() - 1, currentMonth.getMonth(), 1)
                  )}
                  aria-label={calendarView === 'month' ? 'Previous month' : 'Previous year'}
                  className="px-2 py-1 hover:text-text transition-colors text-text-2 flex items-center"
                >
                  <span aria-hidden="true" className="material-symbols-outlined text-[20px]">chevron_left</span>
                </button>
                <button 
                  onClick={() => {
                    setCurrentMonth(new Date());
                    setCalendarView('month');
                  }}
                  className="px-3 text-[12px] font-semibold text-text-2 hover:text-text transition-colors"
                >
                  Today
                </button>
                <button 
                  onClick={() => setCurrentMonth(calendarView === 'month'
                    ? new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1)
                    : new Date(currentMonth.getFullYear() + 1, currentMonth.getMonth(), 1)
                  )}
                  aria-label={calendarView === 'month' ? 'Next month' : 'Next year'}
                  className="px-2 py-1 hover:text-text transition-colors text-text-2 flex items-center"
                >
                  <span aria-hidden="true" className="material-symbols-outlined text-[20px]">chevron_right</span>
                </button>
              </div>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto custom-scrollbar pr-2">
            {calendarView === 'month' ? (
              <div className="grid grid-cols-7 gap-1.5 max-md:min-w-[640px]">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                  <div key={day} className="text-center font-semibold text-[12px] text-text-3 mb-2">{day}</div>
                ))}
                {(() => {
                  const firstDayOfMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();
                  const todayCalStr = localDay();
                  return Array.from({ length: 42 }).map((_, i) => {
                    const d = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), i - firstDayOfMonth + 1);
                    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                    const dayTasks = tasks.filter(t => dayOf(t.deadline) === dateStr);
                    const isToday = dateStr === todayCalStr;
                    const isCurrentMonth = d.getMonth() === currentMonth.getMonth();
                    return (
                      <div
                        key={i}
                        onClick={() => setGanttModalDate(d)}
                        className={`min-h-[104px] p-2 flex flex-col rounded-lg border cursor-pointer ${isToday ? 'border-primary bg-primary-soft' : 'border-border bg-surface-2 hover:border-[var(--c-border-strong)] transition-colors'} ${!isCurrentMonth ? 'opacity-40' : ''}`}
                      >
                        <div className="flex justify-between items-start mb-2">
                          <div className={`text-[12px] font-semibold w-6 h-6 flex items-center justify-center rounded-full tabular-nums ${isToday ? 'bg-primary text-on-primary' : 'text-text-2'}`}>
                            {d.getDate()}
                          </div>
                        </div>
                        <div className="flex flex-col gap-1.5 flex-1">
                          {dayTasks.slice(0, 3).map(t => (
                            <div
                              key={t.id}
                              onClick={(e) => { e.stopPropagation(); setSelectedTaskId(t.id); }}
                              className="text-[11px] font-semibold truncate p-1.5 rounded-sm cursor-pointer hover:opacity-80 transition-opacity"
                              style={{ background: priorityTone(t.priority).bg, color: priorityTone(t.priority).fg }}
                              title={`${t.title} · ${PRIORITY_CONFIG[t.priority].label}`}
                            >
                              {t.title}
                            </div>
                          ))}
                          {dayTasks.length > 3 && (
                            <div className="text-[11px] font-semibold text-text-3 text-center mt-1">
                              +{dayTasks.length - 3} more
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-6 pb-4">
                {Array.from({ length: 12 }).map((_, i) => {
                  const monthDate = new Date(currentMonth.getFullYear(), i, 1);
                  const monthTasks = tasks.filter(t => dayOf(t.deadline).startsWith(`${currentMonth.getFullYear()}-${String(i + 1).padStart(2, '0')}`));
                  
                  return (
                    <div 
                      key={i} 
                      onClick={() => {
                        setCurrentMonth(monthDate);
                        setCalendarView('month');
                      }}
                      className="p-5 rounded-lg border border-border bg-surface-2 hover:bg-[var(--c-hover)] cursor-pointer transition-colors flex flex-col h-[180px]"
                    >
                      <h4 className="text-[15px] font-semibold text-text mb-3">{monthDate.toLocaleDateString('en-US', { month: 'long' })}</h4>
                      <div className="flex-1 flex flex-col items-center justify-center">
                        {monthTasks.length > 0 ? (
                          <>
                            <span className="text-[40px] font-bold text-primary leading-none mb-1 tabular-nums">{monthTasks.length}</span>
                            <span className="text-meta font-semibold text-text-3 ">Tasks Due</span>
                          </>
                        ) : (
                          <span className="text-[13px] font-semibold text-text-3">No tasks</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Team View */}
      {view === 'team' && (
        <div className="flex-1 min-h-0 overflow-y-auto rounded-lg custom-scrollbar bg-surface">
          {state.teamMembers.map(member => {
            const memberTasks = tasks.filter(t => t.assignedTo.includes(member.id));
            if (memberTasks.length === 0) return null;
            return (
              <div key={member.id} className="mb-4 last:mb-0 border-b border-app-border last:border-0 pb-4 last:pb-0">
                <div className="px-4 py-2 bg-surface-2 flex items-center gap-3 sticky top-0 z-10 border-b border-border">
                  <Avatar name={member.name} size={24} />
                  <span className="font-semibold text-[14px] text-text">{member.name}</span>
                  <span className="text-[11px] font-semibold bg-surface border border-border px-1.5 py-0.5 rounded-sm text-text-2 tabular-nums">{memberTasks.length} tasks</span>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-surface-3 border-b border-border">
                      <th className="p-2 px-4 text-meta font-semibold text-text-2">Task</th>
                      <th className="p-2 px-4 text-meta font-semibold text-text-2">Client</th>
                      <th className="p-2 px-4 text-meta font-semibold text-text-2">Status</th>
                      <th className="p-2 px-4 text-meta font-semibold text-text-2">Deadline</th>
                    </tr>
                  </thead>
                  <tbody>
                    {memberTasks.map(t => {
                      const client = clientOf(t.clientId);
                      return (
                        <tr key={t.id} onClick={() => setSelectedTaskId(t.id)} className="cursor-pointer hover:bg-[var(--c-hover)] transition-colors border-b border-[var(--c-border)] group">
                          <td className="p-3 px-4">
                            <p className={`text-[13px] font-semibold ${t.status === 'done' ? 'text-text-3 line-through' : 'text-text'}`}>{t.title}</p>
                          </td>
                          <td className="p-3 px-4 text-[12px] font-medium text-text-2">{client?.name}{projectName(t.projectId) && <span className="block text-[11px] font-normal text-text-3">{projectName(t.projectId)}</span>}</td>
                          <td className="p-3 px-4">
                            <span className="flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-sm w-fit" style={{ background: statusTone(t.status).bg, color: statusTone(t.status).fg }}>
                              <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full" style={{ background: statusTone(t.status).fg }} />
                              {STATUS_CONFIG[t.status].label}
                            </span>
                          </td>
                          <td className="p-3 px-4 text-[12px] font-medium text-text-2 tabular-nums">
                            {deadlineText(t.deadline)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
          {state.teamMembers.every(m => tasks.filter(t => t.assignedTo.includes(m.id)).length === 0) && (
            <div className="p-8 text-center text-[14px] text-text-3">No tasks found for any team member.</div>
          )}
        </div>
      )}

      {/* Goals View */}
      {view === 'goals' && (
        <div className="flex-1 min-h-0 overflow-y-auto rounded-lg custom-scrollbar bg-surface">
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-semibold tracking-tight text-[var(--c-text)]">Project Goals</h2>
              <button
                onClick={() => { setModalDefaultType('goal'); setModalOpen(true); }}
                className="btn-secondary"
              >
                <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 18 }}>add</span> Create Goal
              </button>
            </div>
            
            {tasks.length === 0 ? (
              <div className="text-center py-12 rounded-lg border border-dashed border-[var(--c-border)]">
                <span className="material-symbols-outlined text-[var(--c-text-3)] mb-2" style={{ fontSize: 32 }}>target</span>
                <p className="text-[var(--c-text-2)] font-medium text-[14px]">No goals found.</p>
                <p className="text-[var(--c-text-3)] text-[13px]">Create a task with "Goal" type to see it here.</p>
              </div>
            ) : (
              <div className="grid gap-4">
                {tasks.map(t => {
                  const goalSubtasks = state.tasks.filter(st => st.parentId === t.id);
                  const totalSubtasks = goalSubtasks.length;
                  const completedSubtasks = goalSubtasks.filter(st => st.status === 'done').length;
                  const progress = totalSubtasks > 0 ? Math.round((completedSubtasks / totalSubtasks) * 100) : 0;
                  
                  return (
                  <div key={t.id} className="p-5 rounded-lg border border-border bg-surface-2">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-3">
                        <span className="material-symbols-outlined text-[var(--c-text-3)]" style={{ fontSize: 24 }}>flag</span>
                        <h3 className="font-semibold text-[16px] text-[var(--c-text)]">{t.title}</h3>
                      </div>
                      <span className="text-[12px] font-semibold px-2.5 py-1 rounded-sm" style={{ background: statusTone(t.status).bg, color: statusTone(t.status).fg }}>{STATUS_CONFIG[t.status].label}</span>
                    </div>
                    {t.description && <p className="text-[14px] text-[var(--c-text-2)] mb-4 ml-9">{t.description}</p>}
                    
                    {/* Progress Bar */}
                    <div className="mb-4 ml-9 max-w-md">
                      <div className="flex justify-between items-center mb-1.5">
                        <span className="text-[12px] font-semibold text-[var(--c-text-2)]">Project Progress</span>
                        <span className="text-[12px] font-semibold text-[var(--c-text)] tabular-nums">{progress}%</span>
                      </div>
                      <div className="h-2 w-full bg-[var(--c-surface)] rounded-full overflow-hidden border border-[var(--c-border)]">
                        <div 
                          className="h-full bg-primary rounded-full transition-all duration-200" 
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                      {totalSubtasks > 0 ? (
                        <div className="text-[11px] font-semibold text-[var(--c-text-3)] mt-1.5">
                          {completedSubtasks} of {totalSubtasks} tasks completed
                        </div>
                      ) : (
                        <div className="text-[11px] font-semibold text-[var(--c-text-3)] mt-1.5">
                          No subtasks assigned
                        </div>
                      )}
                    </div>
                    
                    <div className="flex items-center gap-4 text-[12px] font-semibold text-[var(--c-text-3)] ml-9 flex-wrap">
                      {t.deadline && (
                        <span className="flex items-center gap-1.5 bg-[var(--c-surface-3)] px-2.5 py-1 rounded-sm text-[var(--c-text-2)]">
                          <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 14 }}>event</span>
                          {deadlineText(t.deadline)}
                        </span>
                      )}
                      {t.clientId && (() => {
                        const client = clientOf(t.clientId);
                        return client ? (
                          <span className="flex items-center gap-1.5 bg-[var(--c-surface-3)] px-2.5 py-1 rounded-sm text-[var(--c-text-2)]">
                            <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 14 }}>domain</span>
                            {client.name}
                          </span>
                        ) : null;
                      })()}
                      {projectName(t.projectId) && (
                        <span className="flex items-center gap-1.5 bg-[var(--c-surface-3)] px-2.5 py-1 rounded-sm text-[var(--c-text-2)]">
                          <span aria-hidden="true" className="material-symbols-outlined" style={{ fontSize: 14 }}>view_timeline</span>
                          {projectName(t.projectId)}
                        </span>
                      )}
                    </div>

                    {/* Subtask preview on the card itself, so opening "View Details" isn't
                        required just to see what's inside the goal. */}
                    {totalSubtasks > 0 && (
                      <div className="ml-9 mb-1 flex flex-col gap-1.5">
                        {goalSubtasks.slice(0, 4).map(st => (
                          <div
                            key={st.id}
                            className="flex items-center gap-2 text-[12px] cursor-pointer hover:text-[var(--c-primary)] transition-colors"
                            style={{ color: st.status === 'done' ? 'var(--c-text-3)' : 'var(--c-text-2)' }}
                            onClick={() => setSelectedTaskId(st.id)}
                          >
                            <span
                              className="material-symbols-outlined flex-shrink-0"
                              style={{ fontSize: 16, color: st.status === 'done' ? 'var(--c-success)' : 'var(--c-text-3)' }}
                            >
                              {st.status === 'done' ? 'check_circle' : 'radio_button_unchecked'}
                            </span>
                            <span style={{ textDecoration: st.status === 'done' ? 'line-through' : 'none' }}>{st.title}</span>
                          </div>
                        ))}
                        {totalSubtasks > 4 && (
                          <button
                            onClick={() => setSelectedTaskId(t.id)}
                            className="text-[11px] font-semibold text-left"
                            style={{ color: 'var(--c-text-3)' }}
                          >
                            +{totalSubtasks - 4} more
                          </button>
                        )}
                      </div>
                    )}

                    <div className="mt-5 ml-9 border-t border-[var(--c-border)] pt-4 flex justify-between items-center">
                      <div className="flex -space-x-2">
                         {t.assignedTo.map((memberId, i) => {
                           const member = state.teamMembers.find(m => m.id === memberId);
                           if (!member) return null;
                           return (
                             <div key={memberId} className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-semibold border-2" style={{ background: 'var(--c-surface-3)', color: 'var(--c-text)', borderColor: 'var(--c-surface-2)', zIndex: 10 - i }}>
                               {member.initials}
                             </div>
                           );
                         })}
                      </div>
                      <button onClick={() => setSelectedTaskId(t.id)} className="btn-secondary !text-[13px]">
                        View Details
                      </button>
                    </div>
                  </div>
                )})}
              </div>
            )}
          </div>
        </div>
      )}

      {view === 'recurring' && <div className="min-h-0 flex-1 overflow-y-auto"><RecurringTasks /></div>}

      {/* Gantt View */}
      {view === 'gantt' && (
        <GanttView 
          selectedTaskId={selectedTaskId}
          setSelectedTaskId={setSelectedTaskId}
          clientFilter={clientFilter}
          memberFilter={memberFilter}
          priorityFilter={priorityFilter}
        />
      )}

      {/* Day-click Gantt popup */}
      {ganttModalDate && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 scrim animate-in fade-in duration-200"
          onClick={() => setGanttModalDate(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="gantt-day-title"
            className="bg-surface-2 border border-border rounded-xl shadow-[var(--shadow-modal)] w-full max-w-6xl h-[85vh] overflow-hidden flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface flex-shrink-0">
              <h3 id="gantt-day-title" className="font-semibold text-[16px] text-text flex items-center gap-2">
                <span aria-hidden="true" className="material-symbols-outlined text-primary" style={{ fontSize: 20 }}>calendar_month</span>
                {ganttModalDate.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
              </h3>
              <button
                onClick={() => setGanttModalDate(null)}
                aria-label="Close"
                className="text-text-2 hover:text-text transition-colors p-1 rounded-sm"
              >
                <span aria-hidden="true" className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="flex-1 min-h-0 p-4 overflow-hidden">
              <GanttView
                selectedTaskId={selectedTaskId}
                setSelectedTaskId={setSelectedTaskId}
                clientFilter={clientFilter}
                memberFilter={memberFilter}
                priorityFilter={priorityFilter}
                initialDate={ganttModalDate}
              />
            </div>
          </div>
        </div>
      )}

      <TaskDrawer taskId={selectedTaskId} onClose={() => setSelectedTaskId(null)} onTaskSelect={setSelectedTaskId} />
      <NewTaskModal isOpen={modalOpen} onClose={() => setModalOpen(false)} defaultType={modalDefaultType} />
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={<div className="p-8">Loading tasks...</div>}>
      <TasksPageInner />
    </Suspense>
  );
}
