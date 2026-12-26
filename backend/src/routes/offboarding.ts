import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAccess, requireAuth } from '../middleware/auth';
import { canManageHr, canSeeOffboarding, isLeadershipRole, isStaffRole, scopeArgs, scopeSql } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { businessDay, isDay } from '../lib/businessDate';
import { handle, own, personInScope, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { notify } from '../lib/notify';
import { criticalOpen, Item, openItems, says } from '../lib/offboarding';
import { ablePerson, OwnerRole, ROLE_WORD, setOwner } from '../lib/ownership';
import { safeText } from '../lib/secretText';
import { operations } from './ownership';

// Leaving the company: what is still open, who takes over the clients, one person verifies and leadership signs off. Closing is refused while anything critical is open.
// Closing somebody's IGT OS account (POST /api/users/:id/disable) never waits for any of this.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const seeOnly = requireAccess(canSeeOffboarding), hrOnly = requireAccess(canManageHr);
const UUID = /^[0-9a-f-]{36}$/i;
const audit = (pool: Pool, req: any, action: string, who: { id: string; name: string }, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Offboarding', entityRef: who.name, entityId: who.id, meta });
const person = async (db: Db, req: any) => {
  const who = await personInScope(db, req.user, req.params.userId); if (!who) throw new Refusal(404, 'Employee not found');
  return who;
};
/** Nobody runs their own exit, and only an administrator runs an administrator's. */
const may = async (db: Db, req: any, id: string) => {
  if (id === req.user.id) throw new Refusal(403, 'Someone else has to do this for you');
  const role = (await db.query('SELECT role FROM public.users WHERE id = $1', [id])).rows[0]?.role;
  if (isLeadershipRole(role) && !isLeadershipRole(req.user.role)) throw new Refusal(403, 'Only an administrator can do this for an administrator');
};
const current = async (db: Db, userId: string, lock = false) => (await db.query(`SELECT * FROM public.offboardings WHERE user_id = $1 AND status = 'open'${lock ? ' FOR UPDATE' : ''}`, [userId])).rows[0];
/** HR sees counts of client, task and account work; operations sees the records but not HR's steps. Leadership sees both. */
const forViewer = (me: any, items: Item[]) => items.map(({ rows, ...i }) => ({ ...i, rows: (i.settledBy === 'hr' ? canManageHr(me) : isStaffRole(me.role)) ? rows.slice(0, 200) : null }));

router.get('/', seeOnly, handle(async (req, res, pool) => {
  const rows = (await pool.query(`SELECT o.user_id AS id, u.name, o.last_day AS "lastDay", o.verified_at IS NOT NULL AS verified FROM public.offboardings o JOIN public.users u ON u.id = o.user_id WHERE o.status = 'open' AND ${scopeSql('u', 1)} ORDER BY o.last_day`, scopeArgs(req.user))).rows;
  const out = [];
  for (const r of rows) { const open = criticalOpen(await openItems(pool, r.id, req.user.demoGroup)); out.push({ ...r, critical: open.reduce((n, i) => n + i.open, 0), open: says(open) }); }
  res.json({ today: businessDay(), people: out });
}));
router.get('/:userId', seeOnly, handle(async (req, res, pool) => {
  const who = await person(pool, req);
  const o = (await pool.query(`SELECT o.*, s.name AS started_name, v.name AS verified_name, c.name AS closed_name FROM public.offboardings o LEFT JOIN public.users s ON s.id = o.started_by LEFT JOIN public.users v ON v.id = o.verified_by LEFT JOIN public.users c ON c.id = o.closed_by
    WHERE o.user_id = $1 AND o.status <> 'cancelled' ORDER BY o.started_at DESC LIMIT 1`, [who.id])).rows[0];
  const items = o?.status === 'closed' ? [] : await openItems(pool, who.id, req.user.demoGroup), self = who.id === req.user.id, hr = canManageHr(req.user), lead = isLeadershipRole(req.user.role), critical = criticalOpen(items);
  res.json({
    today: businessDay(), person: { id: who.id, name: who.name },
    case: o ? { status: o.status, lastDay: o.last_day, startedBy: o.started_name, startedAt: o.started_at, verifiedBy: o.verified_name, verifiedAt: o.verified_at, verifyNote: o.verify_note, closedBy: o.closed_name, closedAt: o.closed_at, closeNote: o.close_note } : null,
    items: forViewer(req.user, items), critical: critical.reduce((n, i) => n + i.open, 0),
    rights: { start: hr && !self, handover: lead && !self, access: isStaffRole(req.user.role), steps: hr && !self, verify: !self, close: lead && !self && o?.verified_by !== req.user.id, disable: lead && !self },
  });
}));

router.post('/:userId', hrOnly, handle(async (req, res, pool) => {
  const lastDay = req.body?.lastDay, who = await person(pool, req);
  await may(pool, req, who.id);
  if (!isDay(lastDay)) throw new Refusal(400, 'Enter the last working day');
  try {
    await tx(pool, async db => {
      await db.query('INSERT INTO public.offboardings (user_id, last_day, started_by, previous_status) VALUES ($1::varchar, $2, $3, (SELECT NULLIF(employment_status, \'notice\') FROM public.employee_records WHERE user_id = $1::varchar))', [who.id, lastDay, req.user.id]);
      await db.query(`INSERT INTO public.employee_records (user_id, employment_status, exit_date, updated_by) VALUES ($1, 'notice', $2, $3) ON CONFLICT (user_id) DO UPDATE SET exit_date = $2, employment_status = CASE WHEN employee_records.employment_status = 'exited' THEN 'exited' ELSE 'notice' END, updated_by = $3, updated_at = now()`, [who.id, lastDay, req.user.id]);
      await db.query(`INSERT INTO public.employee_checklist (user_id, kind, title, position, due_date, critical) VALUES ($1::varchar, 'offboarding', 'Files and handover notes received', (SELECT count(*) FROM public.employee_checklist WHERE user_id = $1::varchar AND kind = 'offboarding'), $2, true) ON CONFLICT (user_id, kind, title) DO UPDATE SET critical = true`, [who.id, lastDay]);
    });
  } catch (e: any) { if (e.code === '23505') throw new Refusal(409, 'Offboarding was already started'); if (e.code === '23514') throw new Refusal(400, 'The last day must be after the joining date'); throw e; }
  await audit(pool, req, 'offboarding_started', who, { lastDay });
  await notify(pool, { to: await operations(pool, req.user.demoGroup), actorId: req.user.id, type: 'status_change', message: `${who.name} leaves on ${lastDay}. Tasks, clients and accounts need a new owner.` });
  res.status(201).json({ ok: true });
}));
router.post('/:userId/cancel', hrOnly, handle(async (req, res, pool) => {
  const who = await person(pool, req), reason = safeText(req.body?.reason, 500);
  await may(pool, req, who.id);
  if (!reason) throw new Refusal(400, 'Write why the offboarding stops');
  await tx(pool, async db => {
    const o = await current(db, who.id, true); if (!o) throw new Refusal(409, 'No offboarding is open');
    await db.query(`UPDATE public.offboardings SET status = 'cancelled', close_note = $2 WHERE id = $1`, [o.id, reason]);
    await db.query(`UPDATE public.employee_records SET exit_date = NULL, employment_status = $3, updated_by = $2, updated_at = now() WHERE user_id = $1`, [who.id, req.user.id, o.previous_status]);
  });
  await audit(pool, req, 'offboarding_cancelled', who, { reason });
  res.json({ ok: true });
}));

// ---- clients: leadership chooses the new person, who has to accept; accepting moves the ownership ----
router.post('/:userId/handover', requireAccess(u => isLeadershipRole(u.role)), handle(async (req, res, pool) => {
  const who = await person(pool, req), { clientId, function: fn, successorId } = req.body ?? {};
  await may(pool, req, who.id);
  if (!['account_owner', 'backup_owner'].includes(fn) || typeof clientId !== 'string' || !UUID.test(clientId)) throw new Refusal(400, 'Choose the client');
  const { next, name } = await tx(pool, async db => {
    const o = await current(db, who.id, true); if (!o) throw new Refusal(409, 'Start the offboarding first');
    const held = (await db.query(`SELECT c.name, a.function, a.user_id FROM public.client_assignments a JOIN public.clients c ON c.id = a.client_id WHERE a.client_id = $1 AND a.ended_at IS NULL AND a.confirmed_at IS NOT NULL AND a.function IN ('account_owner', 'backup_owner')`, [clientId])).rows;
    if (!held.some(h => h.function === fn && h.user_id === who.id)) throw new Refusal(409, `${who.name} no longer has this role`);
    const next = await ablePerson(db, successorId, req.user.demoGroup);
    if (next.id === who.id) throw new Refusal(400, 'Choose somebody else');
    if ((await db.query(`SELECT 1 FROM public.offboardings WHERE user_id = $1 AND status = 'open'`, [next.id])).rowCount) throw new Refusal(409, `${next.name} is leaving too`);
    if (fn === 'backup_owner' && held.some(h => h.function === 'account_owner' && h.user_id === next.id)) throw new Refusal(409, `${next.name} is already the owner, so they cannot be the backup`);
    await db.query(`INSERT INTO public.offboarding_handovers (offboarding_id, client_id, function, successor_id, status, asked_by) VALUES ($1, $2, $3, $4, 'asked', $5)
      ON CONFLICT (offboarding_id, client_id, function) DO UPDATE SET successor_id = $4, status = 'asked', asked_by = $5, answered_at = NULL, answer_note = NULL`, [o.id, clientId, fn, next.id, req.user.id]);
    return { next, name: held[0].name as string };
  });
  await audit(pool, req, 'handover_asked', who, { client: name, role: ROLE_WORD[fn as OwnerRole], to: next.name });
  await notify(pool, { to: [next.id], actorId: req.user.id, type: 'assignment', message: `Please confirm: take over ${name} from ${who.name} as ${ROLE_WORD[fn as OwnerRole]}. Answer in My Day.` });
  res.status(201).json({ ok: true });
}));
router.post('/handover/:id/answer', handle(async (req, res, pool) => {
  const accept = req.body?.accept, note = safeText(req.body?.note, 500);
  if (typeof accept !== 'boolean') throw new Refusal(400, 'Accept or decline');
  if (!accept && !note) throw new Refusal(400, 'Write why you cannot take it, so somebody else can be found');
  const h = await tx(pool, async db => {
    const h = UUID.test(req.params.id) ? (await db.query(`SELECT h.*, o.user_id, o.status AS case_status, u.name AS person, c.name AS client FROM public.offboarding_handovers h JOIN public.offboardings o ON o.id = h.offboarding_id JOIN public.users u ON u.id = o.user_id JOIN public.clients c ON c.id = h.client_id WHERE h.id = $1 AND h.successor_id = $2 FOR UPDATE OF h, c`, [req.params.id, req.user.id])).rows[0] : null;
    if (!h) throw new Refusal(404, 'Request not found');
    if (h.status !== 'asked' || h.case_status !== 'open') throw new Refusal(409, 'This request is no longer open');
    if (accept) {
      const now = (await db.query(`SELECT user_id FROM public.client_assignments WHERE client_id = $1 AND function = $2 AND ended_at IS NULL AND confirmed_at IS NOT NULL`, [h.client_id, h.function])).rows[0];
      if (now?.user_id !== h.user_id) throw new Refusal(409, 'The client’s owner changed meanwhile, so this is no longer needed');
      const x = { clientId: h.client_id, from: businessDay(), actorId: h.asked_by ?? req.user.id };
      if (h.function === 'account_owner' && (await db.query(`SELECT 1 FROM public.client_assignments WHERE client_id = $1 AND function = 'backup_owner' AND user_id = $2 AND ended_at IS NULL AND confirmed_at IS NOT NULL`, [h.client_id, req.user.id])).rowCount) await setOwner(db, { ...x, fn: 'backup_owner', userId: null, reason: 'Became the owner' });
      await setOwner(db, { ...x, fn: h.function, userId: req.user.id, reason: `Handover from ${h.person}` });
    }
    await db.query('UPDATE public.offboarding_handovers SET status = $2, answered_at = now(), answer_note = $3, successor_id = $4 WHERE id = $1', [h.id, accept ? 'accepted' : 'open', note, accept ? req.user.id : null]);
    return h;
  });
  await audit(pool, req, accept ? 'handover_accepted' : 'handover_declined', { id: h.user_id, name: h.person }, { client: h.client, role: ROLE_WORD[h.function as OwnerRole], note });
  if (accept) await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: h.function === 'account_owner' ? 'client_owner_set' : 'client_backup_set', entity: 'Client', entityRef: h.client, entityId: h.client_id, clientName: h.client, meta: { from: h.person, to: own(req).name, reason: 'Accepted handover' } });
  await notify(pool, { to: [h.asked_by], actorId: req.user.id, type: 'status_change', message: `${own(req).name} ${accept ? 'took over' : 'cannot take over'} ${h.client} from ${h.person}${note ? `: ${note}` : ''}` });
  res.json({ ok: true });
}));

// ---- the end: one person verifies, another signs off ----
const settled = async (db: Db, req: any, userId: string) => { const open = criticalOpen(await openItems(db, userId, req.user.demoGroup)); if (open.length) throw new Refusal(409, `Still open: ${says(open)}`, { open: open.map(i => i.key) }); };
router.post('/:userId/verify', seeOnly, handle(async (req, res, pool) => {
  const who = await person(pool, req), note = safeText(req.body?.note, 1000);
  await may(pool, req, who.id);
  if (!note) throw new Refusal(400, 'Write what you checked');
  await tx(pool, async db => {
    const o = await current(db, who.id, true); if (!o) throw new Refusal(409, 'No offboarding is open');
    if (o.verified_at) throw new Refusal(409, 'This was already checked and waits for the sign-off');
    await settled(db, req, who.id);
    await db.query('UPDATE public.offboardings SET verified_by = $2, verified_at = now(), verify_note = $3 WHERE id = $1', [o.id, req.user.id, note]);
  });
  await audit(pool, req, 'offboarding_verified', who, { note });
  const leaders = (await pool.query(`SELECT id FROM public.users WHERE is_active AND role IN ('admin', 'super_admin') AND demo_group IS NOT DISTINCT FROM $1::text`, [req.user.demoGroup ?? null])).rows.map(r => r.id);
  await notify(pool, { to: leaders, actorId: req.user.id, type: 'status_change', message: `${who.name}: offboarding is verified and waits for your sign-off` });
  res.json({ ok: true });
}));
// POST /:userId/return - leadership is not satisfied with the check: it goes back, with the reason, and has to be done again
router.post('/:userId/return', requireAccess(u => isLeadershipRole(u.role)), handle(async (req, res, pool) => {
  const who = await person(pool, req), note = safeText(req.body?.note, 1000);
  await may(pool, req, who.id);
  if (!note) throw new Refusal(400, 'Write what has to be corrected');
  const by = await tx(pool, async db => {
    const o = await current(db, who.id, true); if (!o) throw new Refusal(409, 'No offboarding is open');
    if (!o.verified_at) throw new Refusal(409, 'There is no check to send back');
    await db.query('UPDATE public.offboardings SET verified_by = NULL, verified_at = NULL, verify_note = NULL WHERE id = $1', [o.id]);
    return o.verified_by as string;
  });
  await audit(pool, req, 'offboarding_returned', who, { note, checkedBy: by });
  await notify(pool, { to: [by], actorId: req.user.id, type: 'status_change', message: `${who.name}: the offboarding check was sent back: ${note}` });
  res.json({ ok: true });
}));
router.post('/:userId/close', requireAccess(u => isLeadershipRole(u.role)), handle(async (req, res, pool) => {
  const who = await person(pool, req), note = safeText(req.body?.note, 1000);
  await may(pool, req, who.id);
  await tx(pool, async db => {
    const o = await current(db, who.id, true); if (!o) throw new Refusal(409, 'No offboarding is open');
    await settled(db, req, who.id);
    if (!o.verified_at) throw new Refusal(409, 'Someone has to verify the handover first');
    if (o.verified_by === req.user.id) throw new Refusal(403, 'You verified this yourself. Another administrator has to sign it off.');
    if (o.last_day > businessDay()) throw new Refusal(409, `The last working day is ${o.last_day}. Sign off on that day or later.`);
    await db.query(`UPDATE public.offboardings SET status = 'closed', closed_by = $2, closed_at = now(), close_note = $3 WHERE id = $1`, [o.id, req.user.id, note]);
    await db.query(`UPDATE public.employee_records SET employment_status = 'exited', exit_date = $2, updated_by = $3, updated_at = now() WHERE user_id = $1`, [who.id, o.last_day, req.user.id]);
  });
  await audit(pool, req, 'offboarding_closed', who, { note });
  res.json({ ok: true });
}));

export default router;
