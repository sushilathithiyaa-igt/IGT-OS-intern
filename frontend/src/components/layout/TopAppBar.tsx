'use client';

import { useState, useEffect, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useTheme } from '@/contexts/ThemeContext';
import { useApp } from '@/contexts/AppContext';
import { Search, StopCircle, ChevronDown, Plus, Sun, Moon, Bell, X, AlertTriangle, Menu, PanelLeft } from 'lucide-react';
import NewTaskModal from '@/components/tasks/NewTaskModal';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import LiveTimer from '@/components/ui/LiveTimer';
import { computeAlerts } from '@/lib/alerts';
import { SCRIM_CLASS } from '@/components/ui/scrim';
import { useEscapeKey } from '@/components/tasks/useEscapeKey';
import AccountMenu from '@/components/layout/AccountMenu';
import { titleFor } from '@/lib/navigation';
import { useAuth } from '@/contexts/AuthContext';

export default function TopAppBar({ collapsed, onToggleSidebar, onMenuClick }: { collapsed: boolean; onToggleSidebar: () => void; onMenuClick: () => void }) {
  const { theme, toggle } = useTheme();
  const pathname = usePathname();
  const { user } = useAuth();
  const { state, dispatch, requestStopTimer, getTimerElapsed } = useApp();
  const [modalOpen, setModalOpen] = useState(false);
  const [timersDropdownOpen, setTimersDropdownOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [newTaskDefaults, setNewTaskDefaults] = useState<{title?: string, type?: string}>({});
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);

  const myNotifications = useMemo(
    () => state.notifications
      .filter(n => n.userId === state.currentUserId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [state.notifications, state.currentUserId]
  );
  const systemAlerts = useMemo(() => computeAlerts(state, user), [state, user]);
  const unreadCount = useMemo(
    () => myNotifications.filter(n => !n.read).length + systemAlerts.length,
    [myNotifications, systemAlerts]
  );

  const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

  const handleClearNotifications = () => {
    dispatch({ type: 'CLEAR_ALL_NOTIFICATIONS', payload: { userId: state.currentUserId } });
    fetch(`${baseUrl}/api/notifications`, {
      method: 'DELETE',
      credentials: 'include',
    }).catch(err => console.error('Failed to clear notifications on backend:', err));
  };

  // Both of these previously only ever updated the local reducer — the backend row's `read`
  // column never changed, so the very next fetchData() (next login, next page load) pulled
  // the same notification back in as unread again. That's why a dismissed warning kept
  // reappearing every login even after being "marked read".
  const handleMarkOneRead = (id: string) => {
    dispatch({ type: 'MARK_NOTIFICATION_READ', payload: { id } });
    fetch(`${baseUrl}/api/notifications/${id}/read`, {
      method: 'PATCH',
      credentials: 'include',
    }).catch(err => console.error('Failed to mark notification read on backend:', err));
  };

  const handleMarkAllRead = () => {
    dispatch({ type: 'MARK_ALL_NOTIFICATIONS_READ', payload: { userId: state.currentUserId } });
    fetch(`${baseUrl}/api/notifications/read-all`, {
      method: 'PATCH',
      credentials: 'include',
    }).catch(err => console.error('Failed to mark all notifications read on backend:', err));
  };

  useEffect(() => {
    const handleOpenModal = (e: Event) => {
      const evt = e as CustomEvent;
      setNewTaskDefaults(evt.detail || {});
      setModalOpen(true);
    };
    const handleOpenDrawer = (e: Event) => {
      const evt = e as CustomEvent;
      setDrawerTaskId(evt.detail?.taskId || null);
    };
    window.addEventListener('open-new-task-modal', handleOpenModal);
    window.addEventListener('open-task-drawer', handleOpenDrawer);
    return () => {
      window.removeEventListener('open-new-task-modal', handleOpenModal);
      window.removeEventListener('open-task-drawer', handleOpenDrawer);
    };
  }, []);

  useEscapeKey(() => setNotificationsOpen(false), notificationsOpen);

  const firstTimer = state.activeTimers[0] ?? null;
  const firstTimerTask = useMemo(
    () => firstTimer ? state.tasks.find(t => t.id === firstTimer.taskId) ?? null : null,
    [firstTimer, state.tasks]
  );
  const firstTimerClient = useMemo(
    () => firstTimerTask ? state.clients.find(c => c.id === firstTimerTask.clientId) ?? null : null,
    [firstTimerTask, state.clients]
  );

  return (
    <>
      <header className="glass shell-top flex items-center gap-1 sm:gap-2">
        <button type="button" id="open-nav" onClick={onMenuClick} aria-label="Open navigation menu" className="icon-btn lg:!hidden"><Menu className="w-5 h-5" aria-hidden /></button>
        <button type="button" onClick={onToggleSidebar} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} className="icon-btn !hidden lg:!inline-grid"><PanelLeft className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden /></button>
        <span className="mr-auto min-w-0 truncate text-lead font-semibold text-text">{titleFor(pathname)}</span>
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('open-command-palette'))}
          className="icon-btn md:!flex md:items-center md:gap-2 md:!w-[clamp(110px,20vw-60px,260px)] md:!h-[34px] md:px-3 md:bg-[color-mix(in_srgb,var(--c-text)_7%,transparent)]">
          <Search className="w-[18px] h-[18px] md:w-4 md:h-4 shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="sr-only">Search tasks and clients</span><span aria-hidden className="hidden md:inline text-body">Search</span><kbd aria-hidden className="ml-auto hidden md:inline text-meta font-ui">⌘K</kbd>
        </button>

        {/* Right: Controls */}
        <div className="flex items-center gap-0.5 sm:gap-1.5">
          {/* Active Timer(s) */}
          {state.activeTimers.length === 1 && firstTimerTask && (
            <div className="hide-mobile flex h-[34px] items-center gap-2 rounded-full bg-primary-soft px-3">
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse flex-shrink-0"></span>
              <LiveTimer 
                startedAt={firstTimer.startedAt} 
                className="font-semibold text-[13px] text-primary font-grotesk" 
              />
              <span className="text-[11px] truncate max-w-[120px] hide-mobile text-app-text2 font-grotesk">
                {firstTimerClient?.name?.split(' ')[0]}
              </span>
              <button
                onClick={() => requestStopTimer(firstTimer.taskId)}
                className="rounded p-0.5 hover:opacity-80 transition-opacity text-[var(--c-error)]"
                title="Complete Task" aria-label="Complete task"
              >
                <StopCircle className="w-4 h-4" />
              </button>
            </div>
          )}

          {state.activeTimers.length > 1 && (
            <div className="relative">
              <button 
                onClick={() => setTimersDropdownOpen(!timersDropdownOpen)}
                aria-expanded={timersDropdownOpen}
                aria-haspopup="true"
                className="hide-mobile flex h-[34px] items-center gap-2 rounded-full bg-primary-soft px-3 text-label font-semibold text-primary">
                <span className="w-2 h-2 rounded-full bg-primary animate-pulse flex-shrink-0"></span>
                <span>
                  {state.activeTimers.length} Active Tasks
                </span>
                <ChevronDown className="w-4 h-4 text-primary" />
              </button>

              {timersDropdownOpen && (
                <div className="absolute right-0 top-full floating mt-2 w-64 overflow-hidden z-50">
                  <div className="px-3 py-2 bg-surface-2 border-b border-border font-semibold text-meta text-text-3">
                    Active Timers
                  </div>
                  {state.activeTimers.map((timer) => {
                    const task = state.tasks.find(t => t.id === timer.taskId);
                    const client = state.clients.find(c => c.id === task?.clientId);
                    return (
                      <div key={timer.taskId} className="px-3 py-2 border-b border-border hover:bg-surface-2 flex items-center justify-between">
                        <div className="flex flex-col min-w-0 pr-2">
                          <span className="font-semibold text-[12px] truncate text-text">{task?.title || 'Unknown Task'}</span>
                          <span className="text-meta text-text-2">{client?.name || '—'}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <LiveTimer startedAt={timer.startedAt} className="font-semibold text-[12px] font-mono text-primary" />
                          <button
                            onClick={() => requestStopTimer(timer.taskId)}
                            className="rounded hover:opacity-80 transition-opacity text-error"
                            title="Complete Task" aria-label="Complete task"
                          >
                            <StopCircle className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* New Task */}
          <button
            onClick={() => setModalOpen(true)}
            className="btn-primary hide-mobile"
          >
            <Plus className="w-4 h-4" />
            New Task
          </button>

          <button type="button" onClick={toggle} className="icon-btn hide-mobile" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
            {theme === 'dark' ? <Sun className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden /> : <Moon className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden />}
          </button>

          <button 
            onClick={() => setNotificationsOpen(!notificationsOpen)}
            aria-expanded={notificationsOpen}
            aria-haspopup="dialog"
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            className="icon-btn relative">
            <Bell className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden />
            {/* Dot only: a count this small would sit under the 12px text floor; the number is in the accessible name */}
            {unreadCount > 0 && (
              <span aria-hidden className="absolute top-2 right-2 h-2 w-2 rounded-full bg-error" />
            )}
          </button>

          <AccountMenu />
        </div>
      </header>

      <NewTaskModal 
        isOpen={modalOpen} 
        onClose={() => { setModalOpen(false); setNewTaskDefaults({}); }} 
        defaultTitle={newTaskDefaults.title}
        defaultType={newTaskDefaults.type as any}
      />
      <TaskDrawer taskId={drawerTaskId} onClose={() => setDrawerTaskId(null)} />

      {/* Notifications Slider */}
      {notificationsOpen && (
        <>
          <div className={`fixed inset-0 z-[90] ${SCRIM_CLASS}`} onClick={() => setNotificationsOpen(false)} />
          <div role="dialog" aria-modal="true" aria-label="Notifications" className="drawer fixed z-[100] flex w-[380px] max-w-[calc(100vw-20px)] flex-col">
            <div className="flex items-center justify-between border-b border-border py-2 pl-5 pr-2">
              <h2 className="text-panel font-semibold text-text">Notifications</h2>
              <div className="flex gap-2 items-center">
                {unreadCount > 0 && (
                  <button onClick={handleMarkAllRead} className="min-h-8 px-2 text-label font-medium text-primary hover:underline">Mark all read</button>
                )}
                {myNotifications.length > 0 && (
                  <button onClick={handleClearNotifications} className="min-h-8 px-2 text-label font-medium text-text-2 hover:text-error hover:underline">Clear</button>
                )}
                <button onClick={() => setNotificationsOpen(false)} aria-label="Close notifications" className="icon-btn">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-1">
              {systemAlerts.length > 0 && (
                <div className="mb-2">
                  <div className="px-3 pb-1 pt-3 text-label font-semibold text-text-2">System Alerts</div>
                  {systemAlerts.map((alert, i) => (
                    <div 
                      key={`alert-${i}`}
                      onClick={() => {
                        setNotificationsOpen(false);
                        if ((alert as any).actionUrl) window.location.href = (alert as any).actionUrl;
                      }}
                      className={`p-3 rounded-[var(--radius-control)] cursor-pointer transition-colors border mb-1 bg-error-soft border-transparent`}
                    >
                      <div className="flex justify-between items-start mb-1">
                        <span className="text-label font-semibold text-error flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> System
                        </span>
                      </div>
                      <p className="text-[13px] font-semibold text-text mb-0.5">{alert.title}</p>
                      <p className="text-[12px] text-text-2 leading-snug">{alert.message}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="px-3 pb-1 pt-3 text-label font-semibold text-text-2">Activity</div>
              {myNotifications.length === 0 ? (
                <div className="text-center text-text-3 text-[13px] py-6 font-medium">No activity notifications.</div>
              ) : (
                myNotifications.map(n => {
                  const actor = state.teamMembers.find(m => m.id === n.actorId);
                  return (
                    <div 
                      key={n.id} 
                      onClick={() => {
                        handleMarkOneRead(n.id);
                        setNotificationsOpen(false);
                        if (n.taskId) window.dispatchEvent(new CustomEvent('open-task-drawer', { detail: { taskId: n.taskId } }));
                      }}
                      className={`p-3 rounded-[var(--radius-control)] cursor-pointer transition-colors border ${!n.read ? 'bg-primary-soft border-transparent' : 'bg-transparent border-transparent hover:bg-hover'} mb-1`}
                    >
                      <div className="flex justify-between items-start mb-1">
                        <span className="font-semibold text-[12px] text-text">{actor?.name || 'System'}</span>
                        <span className="text-meta text-text-3">{new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                      <p className="text-[13px] text-text-2 leading-snug">{n.message}</p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
