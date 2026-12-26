import { NextFunction, Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isStaffRole, taskVisibleSql } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { businessDay, isDay } from '../lib/businessDate';
import { canAccessClient } from '../lib/clientAccess';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { findDay, findPeople, keyOf, Kind, ORDERS } from '../lib/meetingReader';
import { bring, OPEN_SQL, opener, settle, team } from '../lib/meetingImport';
import { UUID } from '../lib/registers';
import { safeText } from '../lib/secretText';

// The meeting inbox. Notes come in, the reader proposes, a person confirms one thing at a time, and the record is made by the route that owns it, with the rights of the person who confirms.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const KINDS = ['task', 'decision', 'commitment'], TABLE: Record<Kind, string> = { task: 'tasks', decision: 'decisions', commitment: 'client_commitments' };
const audit = (pool: Pool, req: any, action: string, m: any, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Meeting', entityRef: m.title, entityId: m.id, meta });
const find = async (db: Db, u: any, id: string) => {
  const m = UUID.test(id) ? (await db.query(`SELECT m.*, c.name AS client_name, w.name AS by_name FROM public.meetings m LEFT JOIN public.clients c ON c.id = m.client_id LEFT JOIN public.users w ON w.id = m.created_by WHERE m.id = $4 AND m.source <> 'analysis' AND ${OPEN_SQL}`, [...opener(u), id])).rows[0] : null;
  if (!m) throw new Refusal(404, 'Meeting not found'); return m;
};
const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 3)), alike = (a: string, b: string) => { const x = words(a), y = words(b), n = [...x].filter(w => y.has(w)).length; return Math.min(x.size, y.size) >= 2 && n / Math.min(x.size, y.size) >= 0.6; };

const shape = (m: any) => ({ id: m.id, projectId: m.project_id ?? null, title: m.title, clientId: m.client_id, clientName: m.client_name ?? null, heldOn: m.held_on, source: m.source, sourceUrl: m.source_url, removed: m.removed, review: m.review, deliveries: m.deliveries, broughtBy: m.by_name ?? null, createdAt: m.created_at });
const proposals = async (db: Db, u: any, m: any) => {
  const rows = (await db.query(`SELECT p.*, p.due_on::text AS due, w.name AS decided_name FROM public.meeting_proposals p LEFT JOIN public.users w ON w.id = p.decided_by WHERE p.meeting_id = $1 ORDER BY p.position, p.created_at`, [m.id])).rows;
  const tasks = m.client_id ? (await db.query(`SELECT t.id, t.title FROM public.tasks t WHERE t.client_id = $1 AND t.status NOT IN ('done', 'cancelled') AND ($2::boolean OR ${taskVisibleSql('t', 3)}) LIMIT 500`, [m.client_id, isStaffRole(u.role), u.id])).rows : [];
  const today = businessDay();
  return rows.map(p => ({ id: p.id, kind: p.kind, title: p.title, quote: p.quote, saidAt: p.said_at, foundBy: p.found_by, ownerSaid: p.owner_said, owners: p.owners, dueSaid: p.due_said, dueOn: p.due, priority: p.priority, flags: [...p.flags, ...(p.due && p.due < today ? ['past'] : [])], status: p.status, recordKind: p.record_kind, recordId: p.record_id, note: p.note, lastError: p.last_error, decidedBy: p.decided_name, decidedAt: p.decided_at, version: p.version,
    similar: p.status === 'open' && p.kind === 'task' ? tasks.filter((t: any) => alike(t.title, p.title)).slice(0, 2) : [] }));
};
const whole = async (db: Db, u: any, id: string) => { const m = await find(db, u, id); return { ...shape(m), body: m.body, proposals: await proposals(db, u, m) }; };

router.get('/inbox', handle(async (req, res, pool) => {
  const rows = (await pool.query(`SELECT m.*, c.name AS client_name, w.name AS by_name, (SELECT count(*) FROM public.meeting_proposals p WHERE p.meeting_id = m.id)::int AS total, (SELECT count(*) FROM public.meeting_proposals p WHERE p.meeting_id = m.id AND p.status IN ('open', 'creating'))::int AS open
    FROM public.meetings m LEFT JOIN public.clients c ON c.id = m.client_id LEFT JOIN public.users w ON w.id = m.created_by WHERE ${OPEN_SQL} ORDER BY COALESCE(m.held_on, m.created_at::date) DESC, m.created_at DESC LIMIT 300`, opener(req.user))).rows;
  res.json({ today: businessDay(), meetings: rows.map(m => ({ ...shape(m), old: m.source === 'analysis', total: m.total, open: m.open })) });
}));

router.post('/import', handle(async (req, res, pool) => { const r = await bring(pool, req.user, req.body ?? {}), m = await whole(pool, req.user, r.id); await audit(pool, req, r.isNew ? 'meeting_brought_in' : 'meeting_delivered_again', m, { source: m.source, added: r.added, removed: m.removed }); res.status(r.isNew ? 201 : 200).json({ ...m, isNew: r.isNew, added: r.added }); }));
router.get('/:id/inbox', handle(async (req, res, pool) => { res.json(await whole(pool, req.user, req.params.id)); }));
router.post('/:id/client', handle(async (req, res, pool) => {
  const m = await find(pool, req.user, req.params.id), c = req.body?.clientId || null; if (c && (!UUID.test(String(c)) || !(await canAccessClient(pool, req.user, c)))) throw new Refusal(403, 'You do not work with this client');
  await pool.query('UPDATE public.meetings SET client_id = $2, project_id = CASE WHEN client_id IS NOT DISTINCT FROM $2 THEN project_id END WHERE id = $1', [m.id, c]); await audit(pool, req, 'meeting_client_set', m); res.json(await whole(pool, req.user, m.id));
}));

// ---- proposals ----
/** Something the reader missed, added by hand or by an AI that was asked. What an AI says counts only if its quote really stands in the notes; people and days are read from that quote, not taken from the AI. */
router.post('/:id/proposals', handle(async (req, res, pool) => {
  const m = await find(pool, req.user, req.params.id), items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 40) : [], ai = req.body?.by === 'ai'; if (!items.length) throw new Refusal(400, 'Nothing to add'); if (m.review === 'dismissed') throw new Refusal(409, 'This meeting was put aside');
  const people = await team(pool, req.user), flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim(), body = flat(m.body), held = m.held_on instanceof Date ? m.held_on.toISOString().slice(0, 10) : m.held_on; let added = 0, refused = 0;
  for (const x of items) {
    const title = safeText(x?.title, 160), quote = safeText(x?.quote, 600); if (!title || !KINDS.includes(x?.kind)) { if (!ai) throw new Refusal(400, 'Write what it is about and choose the kind'); refused++; continue; }
    if (ai && (!quote || quote.length < 8 || !body.includes(flat(quote)) || ORDERS.test(quote) || ORDERS.test(title))) { refused++; continue; }
    const from = quote ?? title, who = findPeople(from, people), day = findDay(from, held), flags = x.kind === 'decision' ? [] : [...(who.owners.length === 1 ? [] : ['who']), ...(who.flag === 'name' ? ['name'] : []), ...(day?.on ? (day.sure ? [] : ['day']) : ['when'])];
    added += (await pool.query(`INSERT INTO public.meeting_proposals (meeting_id, action_key, kind, title, quote, found_by, owner_said, owners, due_said, due_on, flags, position) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1000) ON CONFLICT (meeting_id, action_key) DO NOTHING`, [m.id, keyOf(from), x.kind, title, quote, ai ? 'ai' : 'person', who.said, JSON.stringify(who.owners), day?.said ?? null, day?.on ?? null, flags])).rowCount!;
  }
  await settle(pool, m.id); if (added) await audit(pool, req, 'meeting_proposals_added', m, { added, by: ai ? 'ai' : 'person' }); res.json({ ...(await whole(pool, req.user, m.id)), added, refused });
}));
const pick = async (db: Db, m: any, pid: string) => { const p = UUID.test(pid) ? (await db.query('SELECT * FROM public.meeting_proposals WHERE id = $1 AND meeting_id = $2 FOR UPDATE', [pid, m.id])).rows[0] : null; if (!p) throw new Refusal(404, 'Proposal not found'); return p; };
const DONE = 'Somebody already decided this. Reload to see it';
router.post('/:id/proposals/:pid/:act(reject|dismiss|merge|reopen)', handle(async (req, res, pool) => {
  const m = await find(pool, req.user, req.params.id), act = req.params.act as string, note = safeText(req.body?.note, 500);
  await tx(pool, async db => {
    const p = await pick(db, m, req.params.pid); if (Number(req.body?.version) !== p.version) throw new Refusal(409, DONE); let kind: string | null = null, record: string | null = null;
    if (act === 'reopen') { if (!['rejected', 'dismissed'].includes(p.status)) throw new Refusal(409, 'Only something that was turned down can be opened again'); } else if (p.status !== 'open') throw new Refusal(409, DONE);
    if (act === 'merge') { // it is the same as a task that exists, or as another line of these notes that already became something
      const into = req.body?.taskId, other = req.body?.proposalId; if (into) { if (!UUID.test(String(into)) || !(await db.query(`SELECT 1 FROM public.tasks t WHERE t.id = $1 AND ($2::boolean OR ${taskVisibleSql('t', 3)})`, [into, isStaffRole(req.user.role), req.user.id])).rowCount) throw new Refusal(400, 'Choose a task you can open'); kind = 'task'; record = into; }
      else { const o = other && other !== p.id ? await pick(db, m, String(other)) : null; if (!o?.record_id) throw new Refusal(400, 'Confirm the other one first, then join this one to it'); kind = o.record_kind; record = o.record_id; }
    }
    if (act === 'reject' && !note) throw new Refusal(400, 'Write why it is wrong');
    await db.query(`UPDATE public.meeting_proposals SET status = $2, note = $3, record_kind = $4, record_id = $5, decided_by = $6, decided_at = CASE WHEN $2 = 'open' THEN NULL ELSE now() END, version = version + 1 WHERE id = $1`, [p.id, { reject: 'rejected', dismiss: 'dismissed', merge: 'merged', reopen: 'open' }[act], note, kind, record, act === 'reopen' ? null : req.user.id]); await settle(db, m.id);
  });
  await audit(pool, req, `proposal_${{ reject: 'rejected', dismiss: 'dismissed', merge: 'merged', reopen: 'reopened' }[act]}`, m); res.json(await whole(pool, req.user, m.id));
}));
router.post('/:id/put-aside', handle(async (req, res, pool) => { const m = await find(pool, req.user, req.params.id), back = req.body?.back === true; await pool.query('UPDATE public.meetings SET review = $2 WHERE id = $1', [m.id, back ? 'open' : 'dismissed']); if (back) await settle(pool, m.id); await audit(pool, req, back ? 'meeting_taken_back' : 'meeting_put_aside', m); res.json(await whole(pool, req.user, m.id)); }));
export default router;

const existing = async (db: Db, pid: string): Promise<{ kind: Kind; id: string } | null> => { for (const k of KINDS as Kind[]) { const r = (await db.query(`SELECT id FROM public.${TABLE[k]} WHERE proposal_id = $1`, [pid])).rows[0]; if (r) return { kind: k, id: r.id }; } return null; };
const link = async (db: Db, m: any, pid: string, by: string, r: { kind: Kind; id: string }) => { await db.query(`UPDATE public.meeting_proposals SET status = 'accepted', kind = $2, record_kind = $2, record_id = $3, decided_by = $4, decided_at = now(), last_error = NULL, version = version + 1 WHERE id = $1`, [pid, r.kind, r.id, by]); if (r.kind === 'task') await db.query('UPDATE public.meetings SET tasks_created = (SELECT ARRAY(SELECT DISTINCT unnest(tasks_created || $2::uuid[]))) WHERE id = $1', [m.id, [r.id]]); await settle(db, m.id); };
const URL_OF: Record<Kind, string> = { task: '/api/tasks', decision: '/api/decisions', commitment: '/api/commitments' };
/** POST /api/meetings/:id/proposals/:pid/accept. One person claims the proposal, the request goes on to the route that owns tasks, decisions or commitments, and that route checks this person's rights again.
 *  The record carries the number of the proposal, so pressing twice or losing the answer never makes a second one. */
export const accept = [requireAuth, VIEW_ONLY, async (req: any, res: any, next: NextFunction) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const b = req.body ?? {}, m = await find(pool, req.user, req.params.id), pid = req.params.pid as string, me = req.user.id, kind = b.kind as Kind, f = b.fields ?? {}; if (!KINDS.includes(kind)) throw new Refusal(400, 'Choose what it is'); if (m.review === 'dismissed') throw new Refusal(409, 'This meeting was put aside');
    const claimed = await tx(pool, async db => {
      const p = await pick(db, m, pid), there = await existing(db, pid); if (there) { if (p.status !== 'accepted') await link(db, m, pid, me, there); return null; }
      if (p.status === 'creating' && Date.now() - new Date(p.claimed_at).getTime() < 60_000) throw new Refusal(409, 'Somebody is confirming this right now'); if (!['open', 'creating'].includes(p.status) || Number(b.version) !== p.version) throw new Refusal(409, DONE);
      if (kind === 'task') { if (!Array.isArray(f.assignedTo) || !f.assignedTo.length) throw new Refusal(400, 'Choose who does it'); if (!isDay(f.deadline)) throw new Refusal(400, 'Choose until when'); if (!f.clientId) throw new Refusal(400, 'Choose the client'); }
      if (!safeText(f.title, 200)) throw new Refusal(400, 'Write what it is about');
      await db.query(`UPDATE public.meeting_proposals SET status = 'creating', claimed_at = now() WHERE id = $1`, [pid]); return p;
    });
    if (!claimed) return res.json(await whole(pool, req.user, m.id));
    const day = m.held_on instanceof Date ? m.held_on.toISOString().slice(0, 10) : m.held_on, from = `From the meeting "${m.title}" of ${day}${claimed.quote ? `: “${claimed.quote}”` : ''}`, text = safeText(f.details, 3000);
    const body = kind === 'task' ? { title: safeText(f.title, 200), description: [text, from].filter(Boolean).join('\n\n'), clientId: f.clientId, category: f.category || 'operations', assignedTo: f.assignedTo, deadline: f.deadline, priority: f.priority || 'medium', tags: ['meeting'] }
      : kind === 'decision' ? { title: f.title, decision: text || f.title, rationale: from, scope: f.clientId ? 'client' : 'company', clientId: f.clientId || null, audience: f.audience || 'managers', decidedOn: day, effectiveOn: f.effectiveOn || day, makerId: f.makerId, meetingId: m.id }
        : { clientId: f.clientId, title: f.title, details: [text, from].filter(Boolean).join('\n\n').slice(0, 2000), ownerId: f.ownerId || null, dueOn: f.dueOn || null, meetingId: m.id };
    const send = res.json.bind(res); res.json = (out: any) => { void (async () => {
      try {
        const there = await existing(pool, pid); if (there) { await tx(pool, db => link(db, m, pid, me, there)); await audit(pool, req, 'proposal_accepted', m, { kind }); res.status(201); return send(await whole(pool, req.user, m.id)); }
        await pool.query(`UPDATE public.meeting_proposals SET status = 'open', claimed_at = NULL, last_error = $2 WHERE id = $1 AND status = 'creating'`, [pid, String(out?.error ?? 'It could not be saved').slice(0, 300)]); return send(out);
      } catch (e) { console.error('meeting accept:', e); res.status(500); return send({ error: 'It could not be saved. Reload and try again' }); }
    })(); return res; };
    req.proposalId = pid; req.method = 'POST'; req.url = URL_OF[kind]; req.body = body; next();
  } catch (e: any) {
    if (e?.status) return res.status(e.status).json({ error: e.message }); console.error('meeting accept:', e); res.status(500).json({ error: 'Internal server error' });
  }
}];
