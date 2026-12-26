import { useMemo } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import type { Client, Task } from '@/lib/data';
import { inWorkload } from '@/lib/clientEngagement';
import { isOpenTask, isOverdue, localDay } from '@/lib/taskDates';

const STAFF = ['admin', 'super_admin', 'ops'];

/** Tasks split by client scope. `tasks` belong to active clients (or to no client, as on the server); `other` is on-hold, historical or test work. */
export function splitWorkload(tasks: Task[], clients: Client[], user?: { demoGroup?: string } | null) {
  const scope = new Map(clients.map(c => [c.id, inWorkload(c, user)]));
  const inside: Task[] = [], other: Task[] = [];
  for (const t of tasks) (!t.clientId || scope.get(t.clientId) ? inside : other).push(t);
  return { tasks: inside, other };
}

/** The shared source for every headline work figure, so the sidebar, dashboard and alerts can never disagree. */
export function useWorkload() {
  const { state } = useApp();
  const { user } = useAuth();
  const staff = !!user && STAFF.includes(user.role);
  const today = localDay();
  return useMemo(() => {
    const { tasks, other } = splitWorkload(state.tasks || [], state.clients || [], user);
    const mine = (state.tasks || []).filter(t => isOpenTask(t) && t.assignedTo?.includes(state.currentUserId));
    const open = tasks.filter(isOpenTask);
    const overdue = open.filter(t => isOverdue(t, today));
    return {
      today, staff, tasks, open, overdue, mine,
      otherOverdue: other.filter(t => isOverdue(t, today)),
      /** Badge on Tasks: active clients for leadership and operations, own work for everyone else. */
      badge: staff ? { n: overdue.length, label: `${overdue.length} late for active clients` } : (() => { const n = mine.filter(t => isOverdue(t, today)).length; return { n, label: `${n} of your tasks late` }; })(),
    };
  }, [state.tasks, state.clients, state.currentUserId, user, staff, today]);
}
