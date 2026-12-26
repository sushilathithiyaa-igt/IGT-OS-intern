import type { Pool } from 'pg';
import { Actor, isLeadershipRole, isStaffRole, taskVisibleSql } from './access';
import { businessDay, daysBetween, deadlineDaySql, TODAY_SQL } from './businessDate';
import { Refusal } from './hrPeople';
import type { Db } from './hrPolicy';

// Accountable client owners, their backups and leave cover. Owners live in client_assignments ('account_owner' / 'backup_owner') and count only once
// leadership confirmed them. Needs (no owner, no cover) are never stored: they are worked out from the clients, assignments and approved leave of the moment.
export type OwnerRole = 'account_owner' | 'backup_owner';
export const ROLE_WORD: Record<OwnerRole, string> = { account_owner: 'owner', backup_owner: 'backup owner' };
/** Clients that must have an owner: confirmed active engagements. Clients nobody classified yet are not assumed to be active. */
export const needsOwnerSql = (alias = 'c') => `(${alias}.archived_at IS NULL AND ${alias}.engagement_status IN ('Active Retainer', 'Active Project'))`;
/** Somebody who can be held responsible today: active, not view-only, not past their last working day. */
export const ableSql = (alias: string) => `(${alias}.is_active AND ${alias}.role <> 'viewer' AND NOT EXISTS (SELECT 1 FROM public.employee_records er WHERE er.user_id = ${alias}.id AND er.exit_date < ${TODAY_SQL}))`;
const holderSql = (fn: OwnerRole, as: string) => `LEFT JOIN LATERAL (SELECT a.user_id AS id, u.name, a.effective_from AS since, ${ableSql('u')} AS able FROM public.client_assignments a JOIN public.users u ON u.id = a.user_id
  WHERE a.client_id = c.id AND a.function = '${fn}' AND a.ended_at IS NULL AND a.confirmed_at IS NOT NULL) ${as} ON true`;

export interface Holder { id: string; name: string; since: string; able: boolean }
export interface OwnedClient { id: string; name: string; code: string; fixture: boolean; required: boolean; primary: Holder | null; backup: Holder | null; gaps: ('owner' | 'backup')[] }
const holder = (r: any, k: string): Holder | null => (r[`${k}_id`] ? { id: r[`${k}_id`], name: r[`${k}_name`], since: r[`${k}_since`], able: r[`${k}_able`] } : null);
/** Every client with its confirmed owner and backup. A person who can no longer be responsible counts as a gap. */
export async function ownedClients(db: Db, where = 'true', args: unknown[] = []): Promise<OwnedClient[]> {
  const rows = (await db.query(`SELECT c.id, c.name, c.short_code, COALESCE(c.is_test_fixture, false) AS fixture, ${needsOwnerSql('c')} AS required, p.id AS p_id, p.name AS p_name, p.since AS p_since, p.able AS p_able, b.id AS b_id, b.name AS b_name, b.since AS b_since, b.able AS b_able
    FROM public.clients c ${holderSql('account_owner', 'p')} ${holderSql('backup_owner', 'b')} WHERE ${where} ORDER BY c.name`, args)).rows;
  return rows.map(r => {
    const primary = holder(r, 'p'), backup = holder(r, 'b');
    return { id: r.id, name: r.name, code: r.short_code, fixture: r.fixture, required: r.required, primary, backup, gaps: r.required ? [...(!primary?.able ? ['owner' as const] : []), ...(!backup?.able ? ['backup' as const] : [])] : [] };
  });
}

/** New commitments to an active client need an accountable owner. Urgent work can go ahead with a written reason, which is kept in the audit log. */
export async function ownerProblem(db: Db, clientId: string): Promise<string | null> {
  const c = (await ownedClients(db, 'c.id = $1', [clientId]))[0];
  if (!c || c.fixture || !c.gaps.includes('owner')) return null;
  return `${c.name} has no confirmed owner. Leadership sets one on the client page. If this cannot wait, write why.`;
}

// ---- changing owners ----
export interface OwnerChange { clientId: string; fn: OwnerRole; userId: string | null; from: string; reason: string | null; actorId: string }
/** Ends the current holder and confirms the new one inside the caller's transaction. The client row must already be locked. Returns the previous holder. */
export async function setOwner(db: Db, x: OwnerChange): Promise<{ changed: boolean; before: string | null }> {
  const now = (await db.query(`SELECT id, user_id, effective_from FROM public.client_assignments WHERE client_id = $1 AND function = $2 AND ended_at IS NULL AND confirmed_at IS NOT NULL`, [x.clientId, x.fn])).rows[0];
  if ((now?.user_id ?? null) === x.userId) return { changed: false, before: now?.user_id ?? null };
  if (now && now.effective_from > x.from) throw new Refusal(400, `The current ${ROLE_WORD[x.fn]} is responsible since ${now.effective_from}. Choose that day or a later one.`);
  // an unconfirmed entry for the same function was only a suggestion; confirming somebody settles it
  await db.query(`UPDATE public.client_assignments SET ended_at = now(), ended_by = $3, effective_to = $4, end_reason = COALESCE($5, 'Replaced') WHERE client_id = $1 AND function = $2 AND ended_at IS NULL`, [x.clientId, x.fn, x.actorId, x.from, x.reason]);
  if (x.userId) await db.query(`INSERT INTO public.client_assignments (client_id, user_id, function, assigned_by, confirmed_at, confirmed_by, effective_from, note) VALUES ($1, $2, $3, $4, now(), $4, $5, $6)`, [x.clientId, x.userId, x.fn, x.actorId, x.from, x.reason]);
  if (x.fn === 'account_owner' && now) await db.query(`UPDATE public.client_cover SET status = 'cancelled', ended_reason = 'The client has a new owner' WHERE client_id = $1 AND owner_id = $2 AND status IN ('asked', 'accepted') AND to_date >= ${TODAY_SQL}`, [x.clientId, now.user_id]);
  return { changed: true, before: now?.user_id ?? null };
}
/** An active colleague of the same group (demo accounts and real staff never mix), or a refusal. */
export async function ablePerson(db: Db, id: unknown, demoGroup: string | null | undefined): Promise<{ id: string; name: string }> {
  const u = typeof id === 'string' ? (await db.query(`SELECT u.id, u.name, ${ableSql('u')} AS able FROM public.users u WHERE u.id = $1 AND u.demo_group IS NOT DISTINCT FROM $2::text`, [id, demoGroup ?? null])).rows[0] : null;
  if (!u) throw new Refusal(400, 'Choose an employee');
  if (!u.able) throw new Refusal(400, `${u.name} has left or cannot sign in, so they cannot take this over`);
  return u;
}

// ---- cover for approved leave ----
export interface CoverNeed {
  clientId: string; clientName: string; fixture: boolean; leaveId: number; ownerId: string; ownerName: string; backupId: string | null; backupName: string | null; backupAway: boolean; from: string; to: string; daysUntil: number;
  cover: { id: string; userId: string; name: string; able: boolean; status: string; note: string | null; steps: { text: string; done: boolean }[]; askedAt: string; answeredAt: string | null; answerNote: string | null } | null; settled: boolean;
}
/** Approved leave of a client's owner that has not ended, with the cover arranged for it. Half days need no cover. Dates only: the leave type and reason stay with HR. */
export async function coverNeeds(db: Db, where = 'true', args: unknown[] = []): Promise<CoverNeed[]> {
  const today = businessDay();
  const rows = (await db.query(`SELECT c.id AS client_id, c.name AS client_name, COALESCE(c.is_test_fixture, false) AS fixture, l.id AS leave_id, l.from_date, l.to_date, p.id AS owner_id, p.name AS owner_name, b.id AS backup_id, b.name AS backup_name,
      EXISTS (SELECT 1 FROM public.leave_requests o WHERE o.user_id = b.id AND o.status = 'approved' AND o.from_date <= l.to_date AND o.to_date >= l.from_date) AS backup_away,
      k.id AS cover_row, k.cover_id, ku.name AS cover_name, ${ableSql('ku')} AS cover_able, k.status, k.note, k.steps, k.asked_at, k.answered_at, k.answer_note
    FROM public.clients c ${holderSql('account_owner', 'p')} ${holderSql('backup_owner', 'b')}
    JOIN public.leave_requests l ON l.user_id = p.id AND l.status = 'approved' AND l.day_part = 'full' AND l.to_date >= $${args.length + 1}
    LEFT JOIN LATERAL (SELECT * FROM public.client_cover x WHERE x.client_id = c.id AND x.leave_id = l.id AND x.status <> 'cancelled' ORDER BY (x.status = 'declined'), x.asked_at DESC LIMIT 1) k ON true
    LEFT JOIN public.users ku ON ku.id = k.cover_id
    WHERE ${needsOwnerSql('c')} AND ${where} ORDER BY l.from_date, c.name`, [...args, today])).rows;
  return rows.map(r => ({
    clientId: r.client_id, clientName: r.client_name, fixture: r.fixture, leaveId: r.leave_id, ownerId: r.owner_id, ownerName: r.owner_name, backupId: r.backup_id, backupName: r.backup_name, backupAway: r.backup_away, from: r.from_date, to: r.to_date, daysUntil: daysBetween(today, r.from_date),
    cover: r.cover_row ? { id: r.cover_row, userId: r.cover_id, name: r.cover_name, able: r.cover_able, status: r.status, note: r.note, steps: r.steps, askedAt: r.asked_at, answeredAt: r.answered_at, answerNote: r.answer_note } : null,
    settled: r.status === 'accepted' && r.cover_able,
  }));
}
/** The owner's open work for one client that is late or falls due while they are away. Read from the tasks themselves; nothing is reassigned. */
export async function affectedWork(db: Db, me: Actor, clientId: string, ownerId: string, to: string) {
  return (await db.query(`SELECT t.id, t.title, ${deadlineDaySql('t')} AS due FROM public.tasks t WHERE t.client_id = $1 AND $2 = ANY(t.assigned_to) AND t.status NOT IN ('done', 'cancelled') AND ${deadlineDaySql('t')} <= $3::date
      AND ($4::boolean OR ${taskVisibleSql('t', 5)} OR EXISTS (SELECT 1 FROM public.client_cover k WHERE k.client_id = $1 AND k.cover_id = $5 AND k.owner_id = $2 AND k.status IN ('asked', 'accepted') AND k.to_date >= ${TODAY_SQL})) ORDER BY due, t.title LIMIT 50`, [clientId, ownerId, to, isStaffRole(me.role), me.id])).rows as { id: string; title: string; due: string }[];
}
/** Called when approved leave is cancelled: cover for it is no longer needed. */
export async function dropCover(pool: Pool, leaveId: number): Promise<{ coverId: string; client: string }[]> {
  return (await pool.query(`UPDATE public.client_cover k SET status = 'cancelled', ended_reason = 'The leave was cancelled' FROM public.clients c WHERE c.id = k.client_id AND k.leave_id = $1 AND k.status IN ('asked', 'accepted') RETURNING k.cover_id AS "coverId", c.name AS client`, [leaveId])).rows;
}

export const canEditPlan = (me: Actor, c: OwnedClient) => isStaffRole(me.role) || (me.role !== 'viewer' && [c.primary?.id, c.backup?.id].includes(me.id));
export const canArrange = (me: Actor, c: OwnedClient) => isStaffRole(me.role) || (me.role !== 'viewer' && c.primary?.id === me.id);
export const canSetOwners = (me: Actor) => isLeadershipRole(me.role);
