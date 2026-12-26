import crypto from 'crypto';
import type { Pool } from 'pg';
import { isStaffRole } from './access';
import { addDays, businessDay, isDay } from './businessDate';
import { canAccessClient } from './clientAccess';
import { Refusal, tx } from './hrPeople';
import type { Db } from './hrPolicy';
import { read, Someone } from './meetingReader';
import { clean, MANY_PATIENTS } from './meetingText';
import { UUID_RE as UUID } from './projectAccess';
import { safeText } from './secretText';

export const SOURCES = ['manual', 'fathom', 'gemini', 'wispr', 'plaud', 'calendar'] as const;
/** A meeting is open to the person who brought it in and to operations and leadership of the same group, demo or real. Everybody else is told that it does not exist. */
export const OPEN_SQL = `(($1::boolean OR m.created_by = $2) AND (m.source = 'analysis' OR m.demo_group IS NOT DISTINCT FROM $3::text))`;
export const opener = (u: any) => [isStaffRole(u.role), u.id, u.demoGroup ?? null];
export const team = async (db: Db, u: any): Promise<Someone[]> => (await db.query(`SELECT id, name FROM public.users WHERE is_active AND role <> 'viewer' AND demo_group IS NOT DISTINCT FROM $1 ORDER BY name`, [u.demoGroup ?? null])).rows;
export const settle = (db: Db, id: string) => db.query(`UPDATE public.meetings m SET review = CASE WHEN EXISTS (SELECT 1 FROM public.meeting_proposals p WHERE p.meeting_id = m.id AND p.status IN ('open', 'creating')) THEN 'open' ELSE 'done' END WHERE m.id = $1 AND m.review <> 'dismissed'`, [id]);

/** Brings notes in. The same notes, or the same meeting of the same tool, never become a second meeting: a changed text only adds what is new. Used by the form and by connections. */
export async function bring(pool: Pool, u: { id: string; name: string; role: string; demoGroup?: string | null }, b: any): Promise<{ id: string; isNew: boolean; added: number }> {
  const title = safeText(b.title, 200), source = b.source ?? 'manual', ref = safeText(b.sourceRef, 200), url = safeText(b.sourceUrl, 1000), held = b.heldOn, clientId = b.clientId || null;
  if (!title) throw new Refusal(400, 'Give the meeting a name'); if (!SOURCES.includes(source)) throw new Refusal(400, 'Choose where the notes come from'); if (!isDay(held) || held > businessDay() || held < addDays(businessDay(), -730)) throw new Refusal(400, 'Choose the day of the meeting: today or earlier');
  if (url && !/^https:\/\/[^\s]+$/i.test(url)) throw new Refusal(400, 'The link has to start with https://'); if (typeof b.text !== 'string' || b.text.trim().length < 20) throw new Refusal(400, 'Paste the notes of the meeting'); if (b.text.length > 200_000) throw new Refusal(413, 'These notes are too long. Bring in a summary instead of the full recording');
  if (clientId && (!UUID.test(String(clientId)) || !(await pool.query('SELECT 1 FROM public.clients WHERE id = $1 AND archived_at IS NULL', [clientId])).rowCount || !(await canAccessClient(pool, u, clientId)))) throw new Refusal(403, 'You do not work with this client');
  const { text, removed } = clean(b.text), head = clean(title).text, sum = clean(safeText(b.summary, 2000) ?? ''); if (removed.patients + sum.removed.patients >= MANY_PATIENTS) throw new Refusal(422, 'These notes are about patients. They do not belong here and nothing was saved. Bring in a summary without patients');
  const hash = crypto.createHash('sha256').update(text.toLowerCase().replace(/\s+/g, ' ')).digest('hex'), group = u.demoGroup ?? null;
  return tx(pool, async db => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('meeting-import'))`);
    const same = (await db.query(`SELECT m.*, (${OPEN_SQL}) AS mine FROM public.meetings m WHERE m.demo_group IS NOT DISTINCT FROM $3::text AND ((m.source_ref = $4 AND m.source = $5) OR m.body_hash = $6) ORDER BY (m.source_ref = $4) DESC NULLS LAST LIMIT 1 FOR UPDATE`, [isStaffRole(u.role), u.id, group, ref, source, hash])).rows[0];
    if (same && !same.mine) throw new Refusal(409, 'This meeting was already brought in by somebody else');
    const { found, orders } = read(text, held, await team(db, u)), left = { ...removed, orders }; let id = same?.id as string;
    if (same) await db.query('UPDATE public.meetings SET deliveries = deliveries + 1, body = $2, body_hash = $3, removed = $4 WHERE id = $1', [id, text, hash, left]);
    else id = (await db.query(`INSERT INTO public.meetings (title, client_id, created_by, result, source, source_ref, source_url, held_on, body, body_hash, removed, review, demo_group) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'open', $12) RETURNING id`, [head, clientId, u.id, { summary: sum.text, decisions: [], actionItems: [] }, source, ref, url, held, text, hash, left, group])).rows[0].id;
    let added = 0; for (const [n, f] of found.entries()) added += (await db.query(`INSERT INTO public.meeting_proposals (meeting_id, action_key, kind, title, quote, said_at, owner_said, owners, due_said, due_on, priority, flags, position) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (meeting_id, action_key) DO NOTHING`, [id, f.key, f.kind, f.title, f.quote, f.saidAt, f.ownerSaid, JSON.stringify(f.owners), f.dueSaid, f.dueOn, f.priority, f.flags, n])).rowCount!;
    if (!same || added) await db.query(`UPDATE public.meetings SET review = 'open' WHERE id = $1 AND review <> 'dismissed'`, [id]); await settle(db, id);
    return { id, isNew: !same, added };
  });
}
