import { Actor, isStaffRole } from './access';
import { addDays, businessDay, daysBetween, indiaInstant } from './businessDate';
import { involvedClientSql } from './clientAccess';
import type { Db } from './hrPolicy';
import { ableSql, needsOwnerSql } from './ownership';

// Commitments made to clients. A commitment says who is accountable and until when; the work itself stays in the linked task or project and is never copied.
export type State = 'done' | 'cancelled' | 'unconfirmed' | 'late' | 'today' | 'soon' | 'planned';
export interface Commitment {
  id: string; number: number; clientId: string; clientName: string; branchId: string | null; branchName: string | null; title: string; details: string | null;
  owner: { id: string; name: string; able: boolean } | null; clientOwner: { id: string; name: string } | null; backup: { id: string; name: string } | null;
  dueOn: string | null; confirmed: boolean; status: string; state: State; daysLate: number; unassigned: boolean;
  task: { id: string; title: string; status: string } | null; project: { id: string; name: string } | null; meeting: { id: string; title: string } | null;
  waitingOn: string | null; blocker: string | null; blockedAt: string | null; escalatedAt: string | null; escalatedBy: string | null; escalationNote: string | null; closedAt: string | null; closedBy: string | null; closeNote: string | null;
  evidence: number; version: number; createdBy: string | null; createdById: string | null; createdAt: string; rights: { manage: boolean; work: boolean };
}
/** Who confirms the owner and the date: operations, leadership, and the client's confirmed owner and backup. The accountable person reports on the work. */
export const rightsOf = (me: Actor, r: { p_id: string | null; b_id: string | null; owner_id: string | null }) => {
  const manage = me.role !== 'viewer' && (isStaffRole(me.role) || [r.p_id, r.b_id].includes(me.id));
  return { manage, work: me.role !== 'viewer' && (manage || r.owner_id === me.id) };
};
const holder = (fn: string, as: string) => `LEFT JOIN LATERAL (SELECT hu.id, hu.name, hu.is_active FROM public.client_assignments a JOIN public.users hu ON hu.id = a.user_id WHERE a.client_id = c.id AND a.function = '${fn}' AND a.ended_at IS NULL AND a.confirmed_at IS NOT NULL) ${as} ON true`;
const FROM = `FROM public.client_commitments k JOIN public.clients c ON c.id = k.client_id ${holder('account_owner', 'p')} ${holder('backup_owner', 'b')} LEFT JOIN public.users u ON u.id = k.owner_id`;
export const soonDays = async (db: Db): Promise<number> => (await db.query(`SELECT soon_days FROM public.approval_rules WHERE kind = 'commitment'`)).rows[0]?.soon_days ?? 7;

/** Commitments with their state on the Indian calendar. `where` sees the commitment as k and the client as c. */
export async function loadCommitments(db: Db, me: Actor, where = 'true', args: unknown[] = []): Promise<Commitment[]> {
  const today = businessDay(), soon = await soonDays(db), staff = isStaffRole(me.role), n = args.length;
  const rows = (await db.query(`SELECT k.*, c.name AS client_name, br.name AS branch_name, u.name AS owner_name, (u.id IS NOT NULL AND ${ableSql('u')}) AS owner_able, p.id AS p_id, p.name AS p_name, b.id AS b_id, b.name AS b_name,
      t.title AS task_title, t.status::text AS task_status, pr.name AS project_name, m.title AS meeting_title, e.name AS escalated_name, x.name AS closed_name, cr.name AS created_name,
      (SELECT count(*) FROM public.record_evidence v WHERE v.commitment_id = k.id)::int AS evidence
    ${FROM} LEFT JOIN public.client_branches br ON br.id = k.branch_id LEFT JOIN public.tasks t ON t.id = k.task_id LEFT JOIN public.projects pr ON pr.id = k.project_id LEFT JOIN public.meetings m ON m.id = k.meeting_id
      LEFT JOIN public.users e ON e.id = k.escalated_by LEFT JOIN public.users x ON x.id = k.closed_by LEFT JOIN public.users cr ON cr.id = k.created_by
    WHERE (${where}) AND ($${n + 1}::boolean OR (c.archived_at IS NULL AND (${involvedClientSql('c', n + 2)} OR k.owner_id = $${n + 2})))
    ORDER BY (k.status IN ('done', 'cancelled')), k.due_on NULLS FIRST, k.created_at LIMIT 1000`, [...args, staff, me.id])).rows;
  return rows.map(r => {
    const open = ['open', 'in_progress'].includes(r.status), late = open && r.due_on ? Math.max(0, daysBetween(r.due_on, today)) : 0, unassigned = open && !r.owner_able;
    const state: State = !open ? r.status : late ? 'late' : !r.confirmed_at || !r.due_on || !r.owner_id ? 'unconfirmed' : r.due_on === today ? 'today' : r.due_on <= addDays(today, soon) ? 'soon' : 'planned';
    return {
      id: r.id, number: r.number, clientId: r.client_id, clientName: r.client_name, branchId: r.branch_id, branchName: r.branch_name, title: r.title, details: r.details,
      owner: r.owner_id ? { id: r.owner_id, name: r.owner_name, able: r.owner_able } : null, clientOwner: r.p_id ? { id: r.p_id, name: r.p_name } : null, backup: r.b_id ? { id: r.b_id, name: r.b_name } : null,
      dueOn: r.due_on, confirmed: !!r.confirmed_at, status: r.status, state, daysLate: late, unassigned,
      task: r.task_id ? { id: r.task_id, title: r.task_title, status: r.task_status } : null, project: r.project_id ? { id: r.project_id, name: r.project_name } : null, meeting: r.meeting_id ? { id: r.meeting_id, title: r.meeting_title } : null,
      waitingOn: r.waiting_on, blocker: r.blocker, blockedAt: r.blocked_at, escalatedAt: r.escalated_at, escalatedBy: r.escalated_name, escalationNote: r.escalation_note, closedAt: r.closed_at, closedBy: r.closed_name, closeNote: r.close_note,
      evidence: r.evidence, version: r.version, createdBy: r.created_name, createdById: r.created_by, createdAt: r.created_at, rights: rightsOf(me, r),
    };
  });
}
export const LIVE = `k.status IN ('open', 'in_progress')`, REAL = `NOT COALESCE(c.is_test_fixture, false) AND ${needsOwnerSql('c')}`;
/** The moment a commitment became late: the end of its day in India. */
export const lateSince = (dueOn: string) => indiaInstant(addDays(dueOn, 1), '00:00');
