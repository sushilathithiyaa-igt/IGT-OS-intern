import type { Task, TaskStatus } from '@/lib/data';

// What the signed-in person may do with a task. Mirrors backend/src/lib/access.ts and statusProblem() in routes/tasks.ts, so the screen
// offers only what the server accepts. The server decides; this only avoids dead buttons.
interface Member { id: string; role?: string; department?: string; isHeadOfDepartment?: boolean }
interface People { teamMembers: Member[]; currentUserId: string }
export interface TaskRights { manage: boolean; assignee: boolean; accept: boolean }

export const isStaffRole = (role?: string) => ['admin', 'ops', 'super_admin'].includes(role || '');
export const isLeadershipRole = (role?: string) => role === 'admin' || role === 'super_admin';

/** Whose tasks the server sends to this person in full: operations and leadership everyone's, a department head their department's, everyone else only their own.
 *  A count for anyone outside this would be a false zero, so screens leave it out. */
export const seesWorkOf = (me: Member | undefined, m: Member) => !!me && (isStaffRole(me.role) || m.id === me.id || (!!me.isHeadOfDepartment && !!me.department && m.department === me.department));
/** The same for attendance: operations, leadership and HR see everyone's. */
export const seesAttendanceOf = (me: Member | undefined, m: Member & { departmentKey?: string }, myDepartment?: string) => !!me && (isStaffRole(me.role) || myDepartment === 'hr' || m.id === me.id);

/** manage = edit, assign, approve, ask for corrections, cancel, reopen: the creator, operations, leadership and the head of an assignee's department.
 *  accept = mark it done: the same people, but nobody accepts work they did themselves for somebody else, except the CEO. */
export function taskRights({ teamMembers, currentUserId }: People, task: Pick<Task, 'assignedTo' | 'createdBy'>): TaskRights {
  const me = teamMembers.find(m => m.id === currentUserId);
  const assignee = task.assignedTo.includes(currentUserId);
  const head = !!me?.isHeadOfDepartment && !assignee && task.assignedTo.some(id => teamMembers.some(m => m.id === id && m.department === me.department));
  const manage = isStaffRole(me?.role) || task.createdBy === currentUserId || head;
  return { assignee, manage, accept: manage && (!assignee || task.createdBy === currentUserId || me?.role === 'super_admin') };
}

/** Why this person cannot move the task there, or null when they can. */
export function moveProblem(from: TaskStatus, to: TaskStatus, r: TaskRights): string | null {
  if (from === to) return null;
  if (to === 'in_progress' && !r.assignee) return 'Only someone assigned to this task can start it.';
  if (to === 'done' && r.manage && !r.accept) return 'Somebody else has to accept your work. Submit it for review.';
  if (r.manage) return null;
  if (!r.assignee) return 'You can see this task, but only the people assigned to it can move it.';
  if (from === 'done' || from === 'cancelled') return 'Only the person who assigned this task or a manager can reopen it.';
  if (to === 'done') return 'Submit this task for review. The person who assigned it or a manager marks it done.';
  if (to === 'cancelled') return 'Only the person who assigned this task or a manager can cancel it.';
  if (to === 'rework') return 'Only the reviewer can ask for corrections.';
  if (to === 'todo' && from !== 'in_progress') return 'Only the person who assigned this task or a manager can move it back to To do.';
  return null;
}

export const ALL_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'paused', 'blocked', 'in_review', 'rework', 'done', 'cancelled'];
/** Moves that ask for a reason, which is saved with the task. */
export type ReasonStatus = 'paused' | 'blocked' | 'in_review' | 'rework' | 'cancelled' | 'todo';
export const needsReason = (from: TaskStatus, to: TaskStatus) => ['paused', 'blocked', 'in_review', 'rework', 'cancelled'].includes(to) || (to === 'todo' && from !== 'in_progress');
/** Correction and blocker notes are stored as comments with these labels. */
export const lastNote = (task: Pick<Task, 'reviewComments'>, label: RegExp) => {
  const c = [...(task.reviewComments || [])].reverse().find(x => label.test(x.text));
  return c ? c.text.replace(/^[^:]+:?\s*/, '') : null;
};
