import type { Pool } from 'pg';
import { canSeePeople, peopleScope, scopeArgs, scopeSql } from './access';
import { Person, PERSON_SQL } from './attendance';
import type { Db } from './hrPolicy';

type User = any;
/** One person inside the caller's scope, or null (the answer is then "not found", so existence is not revealed). */
export async function personInScope(db: Db, me: User, userId: string): Promise<(Person & { shift_id: string | null; email: string }) | null> {
  return (await db.query(`SELECT ${PERSON_SQL}, er.shift_id, u.email FROM public.users u LEFT JOIN public.employee_records er ON er.user_id = u.id WHERE u.id = $5 AND ${scopeSql('u', 1)}`, [...scopeArgs(me), userId])).rows[0] ?? null;
}
/** Everyone in scope who worked here at some point in the period. */
export async function peopleInScope(db: Db, me: User, from: string, to: string): Promise<Person[]> {
  return (await db.query(`SELECT ${PERSON_SQL} FROM public.users u LEFT JOIN public.employee_records er ON er.user_id = u.id
     WHERE ${scopeSql('u', 1)} AND u.role <> 'viewer' AND (er.joining_date IS NULL OR er.joining_date <= $6) AND COALESCE(er.exit_date, CASE WHEN u.account_status = 'disabled' THEN (u.deactivated_at AT TIME ZONE 'Asia/Kolkata')::date END, 'infinity'::date) >= $5
     ORDER BY u.name`, [...scopeArgs(me), from, to])).rows;
}
/** Decides for others: HR, operations and leadership; a department head only when the approved policy says so. Never for themselves. */
export const mayDecide = (me: User, target: { id: string; department: string | null }, headsAllowed: boolean | null) =>
  target.id !== me.id && (canSeePeople(me) || (headsAllowed === true && peopleScope(me) === 'department' && target.department === me.department));
export const clip = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

/** Runs work in one transaction; a thrown error with a status becomes that answer. */
export class Refusal extends Error { constructor(public status: number, message: string, public extra: object = {}) { super(message); } }
export async function tx<T>(pool: Pool, work: (db: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await work(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
/** Wraps a route: known refusals answer with their reason, anything else is logged and answered as an error. */
export const handle = (work: (req: any, res: any, pool: Pool) => Promise<unknown>) => async (req: any, res: any) => {
  try { await work(req, res, req.app.locals.pool); }
  catch (e: any) {
    if (e?.status && e?.message) return res.status(e.status).json({ error: e.message, ...(e.extra ?? {}) });
    if (e?.code === '22P02' || e?.code === '22003') return res.status(400).json({ error: 'That value is not valid' });
    console.error(`${req.method} ${req.baseUrl}${req.route?.path}:`, e); res.status(500).json({ error: 'Internal server error' });
  }
};
export const own = (req: any) => ({ id: req.user.id as string, name: (req.user.name || req.user.email) as string });
export const VIEW_ONLY = (req: any, res: any, next: any) => (req.method !== 'GET' && req.user.role === 'viewer' ? res.status(403).json({ error: 'View-only accounts cannot do this' }) : next());
