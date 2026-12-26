import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth, requireRole } from '../middleware/auth';
import { isStaffRole } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { businessDay, isDay } from '../lib/businessDate';
import { canAccessClient } from '../lib/clientAccess';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { notify } from '../lib/notify';
import { ablePerson, affectedWork, canArrange, canEditPlan, canSetOwners, coverNeeds, ownedClients, OwnerRole, ROLE_WORD, setOwner } from '../lib/ownership';
import { safeText } from '../lib/secretText';

// Client owners, contact plans and leave cover. Leadership names owners; operations and the owner arrange cover; the colleague asked must accept it themselves.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const UUID = /^[0-9a-f-]{36}$/i;
const PLAN = `SELECT p.client_id AS "clientId", p.frequency, p.channel, p.note, p.last_contact_on AS "lastContactOn", p.next_review_on AS "nextReviewOn", p.version, p.updated_at AS "updatedAt", u.name AS "updatedBy" FROM public.client_contact_plans p LEFT JOIN public.users u ON u.id = p.updated_by`;
const span = (a: string, b: string) => (a === b ? a : `${a} to ${b}`);
const one = async (db: Db, req: any, id: unknown) => {
  const c = typeof id === 'string' && UUID.test(id) ? (await ownedClients(db, 'c.id = $1', [id]))[0] : null;
  if (!c || !(isStaffRole(req.user.role) || await canAccessClient(db as Pool, req.user, c.id))) throw new Refusal(404, 'Client not found');
  return c;
};
const audit = (pool: Pool, req: any, action: string, c: { id: string; name: string }, meta: object) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Client', entityRef: c.name, entityId: c.id, clientName: c.name, meta });
export const operations = async (pool: Pool, demoGroup: string | null | undefined) => (await pool.query(`SELECT id FROM public.users WHERE is_active AND role = 'ops' AND demo_group IS NOT DISTINCT FROM $1::text`, [demoGroup ?? null])).rows.map(r => r.id as string);

// GET / - owners, next reviews and leave cover of every client (leadership and operations)
router.get('/', requireRole('admin', 'ops'), handle(async (_req, res, pool) => {
  const [clients, plans, cover] = await Promise.all([ownedClients(pool), pool.query(PLAN), coverNeeds(pool)]);
  res.json({ today: businessDay(), clients: clients.map(c => ({ ...c, nextReviewOn: plans.rows.find(p => p.clientId === c.id)?.nextReviewOn ?? null })), cover });
}));

// GET /mine - what waits for the signed-in person: cover and clients they were asked to take over
router.get('/mine', handle(async (req, res, pool) => {
  const me = req.user.id;
  const [cover, handovers, clients] = await Promise.all([
    pool.query(`SELECT k.id, k.client_id AS "clientId", c.name AS "clientName", o.name AS "ownerName", k.from_date AS "from", k.to_date AS "to", k.status, k.note, k.steps FROM public.client_cover k JOIN public.clients c ON c.id = k.client_id JOIN public.users o ON o.id = k.owner_id
      WHERE k.cover_id = $1 AND k.status IN ('asked', 'accepted') AND k.to_date >= $2 ORDER BY k.from_date, c.name`, [me, businessDay()]),
    pool.query(`SELECT h.id, h.client_id AS "clientId", c.name AS "clientName", h.function, u.name AS "fromName", o.last_day AS "lastDay" FROM public.offboarding_handovers h JOIN public.offboardings o ON o.id = h.offboarding_id AND o.status = 'open' JOIN public.users u ON u.id = o.user_id JOIN public.clients c ON c.id = h.client_id
      WHERE h.successor_id = $1 AND h.status = 'asked' ORDER BY c.name`, [me]),
    ownedClients(pool, `c.archived_at IS NULL AND EXISTS (SELECT 1 FROM public.client_assignments a WHERE a.client_id = c.id AND a.user_id = $1 AND a.ended_at IS NULL AND a.confirmed_at IS NOT NULL AND a.function IN ('account_owner', 'backup_owner'))`, [me]),
  ]);
  res.json({ cover: cover.rows, handovers: handovers.rows.map(h => ({ ...h, role: ROLE_WORD[h.function as OwnerRole] })), clients: clients.map(c => ({ id: c.id, name: c.name, role: c.primary?.id === me ? 'owner' : 'backup owner' })) });
}));

router.get('/clients/:id', handle(async (req, res, pool) => {
  const c = await one(pool, req, req.params.id), staff = isStaffRole(req.user.role);
  const [plan, history, suggested, needs] = await Promise.all([
    pool.query(`${PLAN} WHERE p.client_id = $1`, [c.id]),
    pool.query(`SELECT a.id, a.function, u.name, a.effective_from AS "from", a.effective_to AS "to", a.end_reason AS "endReason", b.name AS "setBy" FROM public.client_assignments a JOIN public.users u ON u.id = a.user_id LEFT JOIN public.users b ON b.id = a.confirmed_by
      WHERE a.client_id = $1 AND a.confirmed_at IS NOT NULL AND a.function IN ('account_owner', 'backup_owner') ORDER BY (a.ended_at IS NULL) DESC, a.effective_from DESC, a.assigned_at DESC LIMIT 40`, [c.id]),
    pool.query(`SELECT u.id, u.name FROM public.client_assignments a JOIN public.users u ON u.id = a.user_id WHERE a.client_id = $1 AND a.function = 'account_owner' AND a.ended_at IS NULL AND a.confirmed_at IS NULL ORDER BY u.name`, [c.id]),
    coverNeeds(pool, 'c.id = $1', [c.id]),
  ]);
  const cover = [];
  for (const n of needs) cover.push({ ...n, work: staff || [n.ownerId, n.backupId, n.cover?.userId].includes(req.user.id) ? await affectedWork(pool, req.user, c.id, n.ownerId, n.to) : [], mine: n.cover?.userId === req.user.id });
  const past = (await pool.query(`SELECT k.id, o.name AS "ownerName", u.name AS "coverName", k.from_date AS "from", k.to_date AS "to", k.status, k.ended_reason AS "endedReason" FROM public.client_cover k JOIN public.users o ON o.id = k.owner_id JOIN public.users u ON u.id = k.cover_id
    WHERE k.client_id = $1 AND (k.to_date < $2 OR k.status = 'cancelled') ORDER BY k.from_date DESC, k.asked_at DESC LIMIT 10`, [c.id, businessDay()])).rows;
  res.json({ ...c, today: businessDay(), plan: plan.rows[0] ?? null, history: history.rows, suggested: staff ? suggested.rows : [], cover, pastCover: past, rights: { setOwners: canSetOwners(req.user), editPlan: canEditPlan(req.user, c), arrangeCover: canArrange(req.user, c) } });
}));

// PUT /clients/:id/owners - leadership only. `expected` is what the screen showed, so two people cannot overwrite each other unnoticed.
router.put('/clients/:id/owners', requireRole('admin'), handle(async (req, res, pool) => {
  const b = req.body ?? {}, today = businessDay(), from = b.from ?? today, reason = safeText(b.reason, 500), primaryId = b.primaryId || null, backupId = b.backupId || null;
  if (!isDay(from) || from > today) throw new Refusal(400, 'Choose today or an earlier day');
  if (primaryId && primaryId === backupId) throw new Refusal(400, 'The backup must be a different person from the owner');
  if (backupId && !primaryId) throw new Refusal(400, 'Choose the owner first');
  const { client, done } = await tx(pool, async db => {
    if (!UUID.test(req.params.id) || !(await db.query('SELECT 1 FROM public.clients WHERE id = $1 FOR UPDATE', [req.params.id])).rowCount) throw new Refusal(404, 'Client not found');
    const c = await one(db, req, req.params.id);
    if (b.expected && ((b.expected.primaryId ?? null) !== (c.primary?.id ?? null) || (b.expected.backupId ?? null) !== (c.backup?.id ?? null))) throw new Refusal(409, 'Someone else changed the owners meanwhile. Check the page and try again.');
    if (((c.primary && c.primary.id !== primaryId) || (c.backup && c.backup.id !== backupId)) && !reason) throw new Refusal(400, 'Write why this changes. It stays in the ownership history.');
    const done: { fn: OwnerRole; before: string | null; person: { id: string; name: string } | null }[] = [];
    for (const [fn, id] of [['account_owner', primaryId], ['backup_owner', backupId]] as [OwnerRole, string | null][]) {
      if (id === ((fn === 'account_owner' ? c.primary : c.backup)?.id ?? null)) continue;
      const person = id ? await ablePerson(db, id, req.user.demoGroup) : null;
      done.push({ fn, person, before: (await setOwner(db, { clientId: c.id, fn, userId: id, from, reason, actorId: req.user.id })).before });
    }
    return { client: c, done };
  });
  for (const d of done) {
    const was = d.fn === 'account_owner' ? client.primary : client.backup;
    await audit(pool, req, d.fn === 'account_owner' ? 'client_owner_set' : 'client_backup_set', client, { from: was?.name ?? null, to: d.person?.name ?? null, effectiveFrom: from, reason });
    if (d.person) await notify(pool, { to: [d.person.id], actorId: req.user.id, type: 'assignment', message: `You are now the ${ROLE_WORD[d.fn]} of ${client.name}` });
    if (d.before) await notify(pool, { to: [d.before], actorId: req.user.id, type: 'status_change', message: `You are no longer the ${ROLE_WORD[d.fn]} of ${client.name}` });
  }
  res.json({ ok: true, changed: done.length });
}));

const FREQUENCY = ['weekly', 'fortnightly', 'monthly', 'quarterly'], CHANNEL = ['call', 'video', 'meeting', 'email', 'chat'];
router.put('/clients/:id/plan', handle(async (req, res, pool) => {
  const c = await one(pool, req, req.params.id), b = req.body ?? {}, note = safeText(b.note, 1000), version = Number(b.version ?? 0);
  if (!canEditPlan(req.user, c)) throw new Refusal(403, 'The client’s owner, backup or operations keeps this plan');
  if ((b.frequency && !FREQUENCY.includes(b.frequency)) || (b.channel && !CHANNEL.includes(b.channel))) throw new Refusal(400, 'Choose from the list');
  for (const d of [b.lastContactOn, b.nextReviewOn]) if (d && !isDay(d)) throw new Refusal(400, 'Enter a valid date');
  if (b.lastContactOn && b.lastContactOn > businessDay()) throw new Refusal(400, 'The last contact cannot be in the future');
  if (!Number.isInteger(version)) throw new Refusal(400, 'That value is not valid');
  const v = [c.id, b.frequency || null, b.channel || null, note, b.lastContactOn || null, b.nextReviewOn || null, req.user.id];
  const r = version === 0
    ? await pool.query('INSERT INTO public.client_contact_plans (client_id, frequency, channel, note, last_contact_on, next_review_on, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (client_id) DO NOTHING RETURNING version', v)
    : await pool.query('UPDATE public.client_contact_plans SET frequency = $2, channel = $3, note = $4, last_contact_on = $5, next_review_on = $6, updated_by = $7, updated_at = now(), version = version + 1 WHERE client_id = $1 AND version = $8 RETURNING version', [...v, version]);
  if (!r.rowCount) throw new Refusal(409, 'Someone else changed this plan meanwhile. Check the page and try again.');
  await audit(pool, req, 'contact_plan_updated', c, { frequency: b.frequency || null, channel: b.channel || null, lastContactOn: b.lastContactOn || null, nextReviewOn: b.nextReviewOn || null });
  res.json({ version: r.rows[0].version });
}));

// ---- leave cover ----
const STEPS = ['Client told who to contact', 'Open work explained', 'Files and links shared'];
const away = async (db: Db, userId: string, from: string, to: string) => !!(await db.query(`SELECT 1 FROM public.leave_requests WHERE user_id = $1 AND status = 'approved' AND from_date <= $3 AND to_date >= $2`, [userId, from, to])).rowCount;
router.post('/cover', handle(async (req, res, pool) => {
  const b = req.body ?? {}, note = safeText(b.note, 1000), steps = (Array.isArray(b.steps) ? b.steps : STEPS).map((s: unknown) => safeText(s, 200)).filter(Boolean).slice(0, 15).map((text: string) => ({ text, done: false }));
  if (!Number.isInteger(b.leaveId) || b.leaveId > 2147483647) throw new Refusal(400, 'Choose the leave');
  const out = await tx(pool, async db => {
    const c = await one(db, req, b.clientId);
    if (!canArrange(req.user, c)) throw new Refusal(403, 'Operations or the client’s owner arranges cover');
    await db.query('SELECT 1 FROM public.clients WHERE id = $1 FOR UPDATE', [c.id]);
    await db.query('SELECT 1 FROM public.leave_requests WHERE id = $1 FOR SHARE', [b.leaveId]);
    const need = (await coverNeeds(db, 'c.id = $1 AND l.id = $2', [c.id, b.leaveId]))[0];
    if (!need) throw new Refusal(409, 'This client needs no cover for that leave. It may have been cancelled or the owner changed.');
    const who = await ablePerson(db, b.userId, req.user.demoGroup);
    if (who.id === need.ownerId) throw new Refusal(400, 'Choose someone other than the person who is away');
    if (await away(db, who.id, need.from, need.to)) throw new Refusal(409, `${who.name} is away in that period too. Choose someone else.`);
    if (need.cover && ['asked', 'accepted'].includes(need.cover.status)) {
      if (need.cover.userId === who.id) throw new Refusal(409, `${who.name} was already asked`);
      if (b.replaces !== need.cover.id) throw new Refusal(409, `${need.cover.name} was already asked. Check the page and try again.`);
      await db.query(`UPDATE public.client_cover SET status = 'cancelled', ended_reason = $2 WHERE id = $1`, [need.cover.id, `Replaced by ${who.name}`]);
    }
    const id = (await db.query('INSERT INTO public.client_cover (client_id, leave_id, owner_id, cover_id, from_date, to_date, note, steps, asked_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id', [c.id, need.leaveId, need.ownerId, who.id, need.from, need.to, note, JSON.stringify(steps), req.user.id])).rows[0].id;
    return { id, c, need, who };
  });
  await audit(pool, req, 'cover_asked', out.c, { cover: out.who.name, away: out.need.ownerName, dates: span(out.need.from, out.need.to) });
  await notify(pool, { to: [out.who.id], actorId: req.user.id, type: 'assignment', message: `Please confirm: cover ${out.c.name} for ${out.need.ownerName}, ${span(out.need.from, out.need.to)}. Answer in My Day.` });
  await notify(pool, { to: [out.need.ownerId, out.need.cover?.userId !== out.who.id && out.need.cover?.status !== 'declined' ? out.need.cover?.userId : null], actorId: req.user.id, type: 'status_change', message: `${out.who.name} was asked to cover ${out.c.name}, ${span(out.need.from, out.need.to)}` });
  res.status(201).json({ id: out.id });
}));
const coverRow = async (db: Db, id: string) => {
  const k = UUID.test(id) ? (await db.query(`SELECT k.*, c.name AS client_name, o.name AS owner_name FROM public.client_cover k JOIN public.clients c ON c.id = k.client_id JOIN public.users o ON o.id = k.owner_id WHERE k.id = $1 FOR UPDATE OF k`, [id])).rows[0] : null;
  if (!k) throw new Refusal(404, 'Cover not found');
  return k;
};
router.post('/cover/:id/answer', handle(async (req, res, pool) => {
  const accept = req.body?.accept, note = safeText(req.body?.note, 500);
  if (typeof accept !== 'boolean') throw new Refusal(400, 'Accept or decline');
  const k = await tx(pool, async db => {
    const k = await coverRow(db, req.params.id);
    if (k.cover_id !== req.user.id) throw new Refusal(404, 'Cover not found');
    if (k.status !== 'asked') throw new Refusal(409, k.status === 'cancelled' ? 'This request was withdrawn' : 'You already answered this request');
    if (accept && await away(db, k.cover_id, k.from_date, k.to_date)) throw new Refusal(409, 'You have approved leave in that period');
    if (!accept && !note) throw new Refusal(400, 'Write why you cannot take it, so somebody else can be found');
    await db.query('UPDATE public.client_cover SET status = $2, answered_at = now(), answer_note = $3 WHERE id = $1', [k.id, accept ? 'accepted' : 'declined', note]);
    return k;
  });
  await audit(pool, req, accept ? 'cover_accepted' : 'cover_declined', { id: k.client_id, name: k.client_name }, { away: k.owner_name, dates: span(k.from_date, k.to_date), note });
  await notify(pool, { to: [k.owner_id, k.asked_by, ...(accept ? [] : await operations(pool, req.user.demoGroup))], actorId: req.user.id, type: 'status_change', message: `${own(req).name} ${accept ? 'covers' : 'cannot cover'} ${k.client_name}, ${span(k.from_date, k.to_date)}${note ? `: ${note}` : ''}` });
  res.json({ ok: true });
}));
router.patch('/cover/:id/steps', handle(async (req, res, pool) => {
  const { index, done } = req.body ?? {};
  if (!Number.isInteger(index) || index < 0 || typeof done !== 'boolean') throw new Refusal(400, 'That value is not valid');
  const k = await tx(pool, async db => {
    const k = await coverRow(db, req.params.id);
    if (![k.cover_id, k.owner_id].includes(req.user.id) && !isStaffRole(req.user.role)) throw new Refusal(404, 'Cover not found');
    if (!['asked', 'accepted'].includes(k.status)) throw new Refusal(409, 'This cover has ended');
    if (!k.steps[index]) throw new Refusal(404, 'Step not found');
    await db.query(`UPDATE public.client_cover SET steps = jsonb_set(steps, ARRAY[$2::text, 'done'], to_jsonb($3::boolean)) WHERE id = $1`, [k.id, String(index), done]);
    return k;
  });
  await audit(pool, req, done ? 'cover_step_done' : 'cover_step_reopened', { id: k.client_id, name: k.client_name }, { step: k.steps[index].text });
  res.json({ ok: true });
}));

export default router;
