// The one place that says who may see what. Roles stay admin / ops / team / viewer / super_admin; Finance and HR are departments.
import type { Pool } from 'pg';

export interface Actor { id: string; role: string; department?: string; isHead?: boolean; email?: string }

export const STAFF_ROLES = ['admin', 'ops', 'super_admin'];
export const isStaffRole = (role?: string) => STAFF_ROLES.includes(role || '');
export const isLeadershipRole = (role?: string) => role === 'admin' || role === 'super_admin';

/** Retainers, invoices, collections and company revenue: CEO / administrators and the Finance department only (approved 2026-12-25). */
export const canSeeFinance = (u: Actor) => isLeadershipRole(u.role) || (u.department === 'finance' && u.role !== 'viewer');
/** Attendance and leave of other employees: leadership, operations and the HR department. */
export const canSeePeople = (u: Actor) => isStaffRole(u.role) || (u.department === 'hr' && u.role !== 'viewer');
/** Employee records, documents, balances and recruitment: leadership and the HR department. Operations is not included. */
export const canManageHr = (u: Actor) => isLeadershipRole(u.role) || (u.department === 'hr' && u.role !== 'viewer');
/** The access register (which outside accounts exist and who can open them): leadership and operations. Everybody else reads only a short summary of what concerns them. */
export const canManageAccess = (u: Actor) => isStaffRole(u.role);
/** Offboarding: HR and leadership run it; operations sees and settles the client, task and access parts. */
export const canSeeOffboarding = (u: Actor) => canManageHr(u) || u.role === 'ops';
/** Whose attendance and absences someone may open: everyone's, their department's (heads), or only their own. */
export type PeopleScope = 'all' | 'department' | 'self';
export const peopleScope = (u: Actor): PeopleScope => (canSeePeople(u) ? 'all' : u.isHead && u.department && u.role !== 'viewer' ? 'department' : 'self');
/** SQL for "this user row is inside my scope". Binds: scope, my id, my department, my demo group. Demo accounts and real staff never see each other. */
export const scopeSql = (alias: string, i: number) =>
  `(${alias}.id = $${i + 1} OR (${alias}.demo_group IS NOT DISTINCT FROM $${i + 3}::text AND ($${i}::text = 'all' OR ($${i}::text = 'department' AND ${alias}.department::text = $${i + 2}::text))))`;
export const scopeArgs = (u: Actor & { demoGroup?: string | null }) => [peopleScope(u), u.id, u.department || '', u.demoGroup ?? null];
/** Paid-media records of the clients they are assigned to. */
export const isMarketer = (u: Actor) => u.department === 'performance_marketing' && u.role !== 'viewer';

/** Removes client money from a row unless the caller may see it. The key disappears, so nothing downstream can mistake it for zero. */
export function withoutFinance<T extends Record<string, any>>(u: Actor, row: T): Partial<T> {
  if (canSeeFinance(u)) return row;
  const { monthly_retainer_inr, ...rest } = row;
  return rest as Partial<T>;
}

// `idx` is the bind position of the user id. A task is visible to its assignees, its creator, and the head of a department one of its assignees is in.
const headOfSql = (alias: string, idx: number) =>
  `EXISTS (SELECT 1 FROM public.users h JOIN public.users m ON m.department = h.department AND m.id = ANY(${alias}.assigned_to)
           WHERE h.id = $${idx} AND h.is_head_of_department AND h.role <> 'viewer')`;
export const taskVisibleSql = (alias: string, idx: number) =>
  `($${idx} = ANY(${alias}.assigned_to) OR ${alias}.created_by = $${idx} OR ${headOfSql(alias, idx)})`;

export interface TaskRights { exists: boolean; view: boolean; manage: boolean; assignee: boolean }
/** manage = approve, ask for corrections, reassign, edit. Heads may not approve work they did themselves unless they created it. */
export async function taskRights(pool: Pool, user: Actor, taskId: string): Promise<TaskRights> {
  const r = await pool.query(
    `SELECT $2 = ANY(t.assigned_to) AS assignee, t.created_by = $2 AS creator, ${headOfSql('t', 2)} AS head FROM public.tasks t WHERE t.id = $1`, [taskId, user.id]);
  const t = r.rows[0];
  if (!t) return { exists: false, view: false, manage: false, assignee: false };
  const staff = isStaffRole(user.role), assignee = !!t.assignee, creator = !!t.creator;
  return { exists: true, assignee, view: staff || assignee || creator || t.head, manage: staff || creator || (t.head && !assignee) };
}

// Mirrors the assignment hierarchy already used by the New Task form: this account (CTO) may assign across departments, with CEO approval.
const ASSIGN_ANYWHERE_EMAILS: string[] = [];
export const canAssignAnywhere = (u: Actor) => isStaffRole(u.role) || ASSIGN_ANYWHERE_EMAILS.includes((u.email || '').toLowerCase());

/** Employees hand work to themselves or their own department, never to leadership. Returns the reason when refused. */
export async function checkAssignScope(pool: Pool, user: Actor, ids: string[]): Promise<string | null> {
  const others = ids.filter(i => i !== user.id);
  if (!others.length || canAssignAnywhere(user)) return null;
  const r = await pool.query('SELECT id FROM public.users WHERE id = ANY($1) AND department::text = $2 AND role NOT IN (\'admin\', \'super_admin\')', [others, user.department || '']);
  return r.rows.length === new Set(others).size ? null : 'You can assign work only to yourself or people in your department';
}

/** The CEO (or an administrator) who decides approvals. A demo account is only ever routed to its own demo group. */
export async function approverFor(pool: Pool, userId: string): Promise<string | null> {
  const r = await pool.query(
    `SELECT a.id FROM public.users a, public.users me WHERE me.id = $1 AND a.id <> me.id AND a.is_active AND a.role IN ('admin', 'super_admin')
     ORDER BY (a.demo_group IS NOT DISTINCT FROM me.demo_group) DESC, (a.role = 'super_admin') DESC, a.id LIMIT 1`, [userId]);
  return r.rows[0]?.id ?? null;
}
