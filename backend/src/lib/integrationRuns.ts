import type { Pool } from 'pg';
import { demoModeEnabled } from './demoMode';
import type { Db } from './hrPolicy';

// What every connection to an outside system shares: one honest status, one line for each attempt, and one attempt at a time.
export type Status = 'connected' | 'not_connected' | 'needs_authorization' | 'stale' | 'error' | 'demo';
export interface Problem { ref: string; why: string }
export interface Run { mode: 'live' | 'demo'; startedAt: string; finishedAt: string | null; ok: boolean | null; seen: number; changed: number; problems: Problem[]; error: string | null; by: string | null }
export interface Connection { provider: string; status: Status; mode: 'live' | 'demo' | null; missing: string[]; lastRun: Run | null; lastOk: string | null }
/** The other side refused our access. Only a person can renew it. */
export class AccessRefused extends Error {}
const REFUSED = 'Access was refused. It has to be authorized again.';

export async function lastRuns(db: Db, provider: string, mode: 'live' | 'demo' = demoModeEnabled() ? 'demo' : 'live'): Promise<{ last: Run | null; ok: string | null }> {
  const last = (await db.query(`SELECT r.mode, r.started_at AS "startedAt", r.finished_at AS "finishedAt", r.ok, r.seen, r.changed, r.problems, r.error, u.name AS "by" FROM public.integration_runs r LEFT JOIN public.users u ON u.id = r.started_by WHERE r.provider = $1 AND r.mode = $2 ORDER BY r.started_at DESC LIMIT 1`, [provider, mode])).rows[0] ?? null;
  return { last, ok: (await db.query('SELECT max(finished_at) AS at FROM public.integration_runs WHERE provider = $1 AND mode = $2 AND ok', [provider, mode])).rows[0].at };
}
/** hasDemo: this service has made-up data for the local demo. Demo data only in the verified local demo; live only with the flag and every setting. Setting names are returned, never their values. */
export async function connection(db: Db, provider: string, flag: string, needs: string[], staleHours: number, hasDemo = true): Promise<Connection> {
  const demo = hasDemo && demoModeEnabled(), missing = [...(process.env[flag] === 'yes' ? [] : [`${flag}=yes`]), ...needs.filter(n => !process.env[n])], { last, ok } = await lastRuns(db, provider, demo ? 'demo' : 'live'), base = { provider, missing: demo ? [] : missing, lastRun: last, lastOk: ok };
  if (demo) return { ...base, status: 'demo', mode: 'demo' };
  if (missing.length) return { ...base, status: 'not_connected', mode: null };
  const status: Status = !last ? 'needs_authorization' : last.ok === false ? (last.error === REFUSED ? 'needs_authorization' : 'error') : !ok || Date.now() - new Date(ok).getTime() > staleHours * 36e5 ? 'stale' : 'connected';
  return { ...base, status, mode: 'live' };
}
/** Reads the other system once. Two people pressing the button at once start one attempt; a failure is written down and changes nothing. */
export async function attempt(pool: Pool, provider: string, mode: 'live' | 'demo', by: string | null, work: (db: Db) => Promise<{ seen: number; changed: number; problems: Problem[] }>): Promise<{ busy: true } | { busy: false; run: Run }> {
  const db = await pool.connect();
  try {
    if (!(await db.query('SELECT pg_try_advisory_lock(hashtext($1)) AS yes', [`integration:${provider}`])).rows[0].yes) return { busy: true };
    try {
      const id = (await db.query('INSERT INTO public.integration_runs (provider, mode, started_by) VALUES ($1, $2, $3) RETURNING id', [provider, mode, by])).rows[0].id;
      try {
        await db.query('BEGIN'); const r = await work(db); await db.query('COMMIT');
        await db.query('UPDATE public.integration_runs SET finished_at = now(), ok = true, seen = $2, changed = $3, problems = $4 WHERE id = $1', [id, r.seen, r.changed, JSON.stringify(r.problems.slice(0, 200))]);
      } catch (e: any) {
        await db.query('ROLLBACK').catch(() => {}); if (!(e instanceof AccessRefused)) console.error(`${provider} could not be read:`, e?.message);
        await db.query('UPDATE public.integration_runs SET finished_at = now(), ok = false, error = $2 WHERE id = $1', [id, e instanceof AccessRefused ? REFUSED : String(e?.publicMessage ?? 'It could not be read. Nothing was changed.')]);
      }
      return { busy: false, run: (await lastRuns(db, provider)).last! };
    } finally { await db.query('SELECT pg_advisory_unlock(hashtext($1))', [`integration:${provider}`]); }
  } finally { db.release(); }
}
/** A reason that may be shown on screen: never an address, a token or an answer of the other system. */
export const readable = (message: string) => Object.assign(new Error(message), { publicMessage: message });
