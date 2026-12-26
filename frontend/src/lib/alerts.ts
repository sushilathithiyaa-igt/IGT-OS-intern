import { AppState } from '@/contexts/AppContext';
import { splitWorkload } from '@/lib/useWorkload';
import { isOverdue } from '@/lib/taskDates';

export interface SystemAlert {
  title: string;
  message: string;
  type: string;
  actionUrl?: string;
  userId: string;
}

/**
 * Computes system alerts based on the current state and returns an array of alerts.
 * These are strictly derived rules.
 */
export function computeAlerts(state: AppState, user?: { role: string; demoGroup?: string } | null): SystemAlert[] {
  const alerts: SystemAlert[] = [];
  
  // Rule 2: High CPL in Campaigns
  const highCPL = state.campaignWeeklyLogs?.filter(c => c.status === 'high') || [];
  for (const cmp of highCPL) {
    alerts.push({
      userId: state.currentUserId,
      title: `High CPL Alert: ${cmp.clientName}`,
      message: `CPL is ₹${cmp.cpl}, above target. Review campaign immediately.`,
      type: 'error',
      actionUrl: '/dashboard',
    });
  }

  // Rule 3: People not clocked in (after 10 AM)
  const afterCutoff = new Date().getHours() >= 10;
  const notClocked = afterCutoff ? (state.attendanceLogs?.filter(a => a.clockIn === null) || []) : [];
  if (notClocked.length > 0) {
    alerts.push({
      userId: state.currentUserId,
      title: `Team Attendance Alert`,
      message: `${notClocked.length} members have not clocked in today.`,
      type: 'warning',
      actionUrl: '/team',
    });
  }

  // Rule 4: overdue tasks. Same scope and definition as the sidebar and dashboard: active clients for leadership and operations, own work for everyone else.
  const staff = !!user && ['admin', 'super_admin', 'ops'].includes(user.role);
  const pool = staff ? splitWorkload(state.tasks || [], state.clients || [], user).tasks : (state.tasks || []).filter(t => t.assignedTo?.includes(state.currentUserId));
  const late = pool.filter(t => isOverdue(t)).length;
  if (late > 0) {
    alerts.push({
      userId: state.currentUserId,
      title: 'Overdue tasks',
      message: staff ? `${late} ${late === 1 ? 'task is' : 'tasks are'} late for active clients.` : `${late} of your tasks ${late === 1 ? 'is' : 'are'} late.`,
      type: 'error',
      actionUrl: staff ? '/tasks?view=list&status=overdue&scope=active' : '/my-workspace',
    });
  }

  return alerts;
}
