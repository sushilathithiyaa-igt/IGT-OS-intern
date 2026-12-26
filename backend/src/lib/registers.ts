import type { Pool } from 'pg';
import { checkedFile, sendFile } from '../routes/hr';
import { Refusal } from './hrPeople';
import type { Db } from './hrPolicy';
import { safeText } from './secretText';

// What decisions, commitments, knowledge documents and ad recharges share: a history that only grows, and evidence (a link or a file).
type Of = 'decision_id' | 'commitment_id' | 'document_id' | 'recharge_id' | 'prospect_id' | 'preparation_id' | 'receipt_id' | 'vendor_payment_id';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CHANGED = 'Somebody else changed this meanwhile. Look at it again.';
export const event = (db: Db, of: Of, id: string, version: number, kind: string, actorId: string, note: string | null = null, changes: object | null = null) =>
  db.query(`INSERT INTO public.record_events (${of}, kind, note, changes, version, actor_id) VALUES ($1, $2, $3, $4, $5, $6)`, [id, kind, note, changes ? JSON.stringify(changes) : null, version, actorId]);
export const history = async (db: Db, of: Of, id: string) => (await db.query(`SELECT e.id, e.kind, e.note, e.changes, e.version, u.name AS "by", e.created_at AS at FROM public.record_events e LEFT JOIN public.users u ON u.id = e.actor_id WHERE e.${of} = $1 ORDER BY e.created_at, e.id`, [id])).rows;
export const evidence = async (db: Db, of: Of, id: string) => (await db.query(`SELECT e.id, e.label, e.url, e.file_name AS "fileName", u.name AS "by", e.added_at AS at FROM public.record_evidence e LEFT JOIN public.users u ON u.id = e.added_by WHERE e.${of} = $1 ORDER BY e.added_at`, [id])).rows;
/** Reads a link or an uploaded file from the request. */
export function readEvidence(req: any) {
  const label = safeText(req.body?.label, 200), url = safeText(req.body?.url, 1000), file = checkedFile(req);
  if (!label) throw new Refusal(400, 'Name the document or link');
  if (!!url === !!file) throw new Refusal(400, 'Add either a link or a file');
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new Refusal(400, 'The link has to start with http:// or https://');
  return { label, url, file };
}
export const addEvidence = (db: Db, of: Of, id: string, e: ReturnType<typeof readEvidence>, by: string) =>
  db.query(`INSERT INTO public.record_evidence (${of}, label, url, file_name, mime_type, file_data, added_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, e.label, e.url, e.file?.name ?? null, e.file?.mime ?? null, e.file?.data ?? null, by]);
export async function sendEvidence(pool: Pool, res: any, of: Of, id: string, evidenceId: string) {
  const f = UUID.test(evidenceId) ? (await pool.query(`SELECT file_name, mime_type, file_data FROM public.record_evidence WHERE id = $1 AND ${of} = $2`, [evidenceId, id])).rows[0] : null;
  if (!f?.file_data) throw new Refusal(404, 'File not found');
  sendFile(res, f.file_name, f.mime_type, f.file_data);
}
/** A meeting somebody may refer to: the ones they can open themselves. */
export async function checkMeeting(db: Db, me: { id: string; role: string }, id: unknown, staff: boolean, keep?: string | null) {
  if (!id) return null;
  if (id === keep) return keep;
  if (typeof id !== 'string' || !UUID.test(id) || !(await db.query('SELECT 1 FROM public.meetings WHERE id = $1 AND ($2 OR created_by = $3)', [id, staff, me.id])).rowCount) throw new Refusal(400, 'Choose a meeting you can open');
  return id;
}
/** The row could not be saved because the same thing is already recorded. */
export const taken = (message: string) => (e: any) => { if (e?.code === '23505') throw new Refusal(409, message); throw e; };
