import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAccess, requireAuth } from '../middleware/auth';
import { canManageAccess } from '../lib/access';
import { LEVELS, loadAccounts, PLATFORMS } from '../lib/accessRegister';
import { Cx, PLATFORM_WORD } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { canAccessClient } from '../lib/clientAccess';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { notify } from '../lib/notify';
import { ablePerson } from '../lib/ownership';
import { CHANGED, taken, UUID } from '../lib/registers';
import { safeText } from '../lib/secretText';

// Asking for access to an outside account. Approving changes nothing outside IGT OS: somebody gives the access in the account itself and records it here, which writes it into the access register.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const staffOnly = requireAccess(canManageAccess);
const audit = (pool: Pool, req: any, action: string, r: any, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Access request', entityRef: r.account_label, entityId: r.id, meta });
const LIST = `SELECT r.id, r.requested_by AS "requestedBy", u.name AS "requesterName", r.client_id AS "clientId", c.name AS "clientName", r.platform, r.account_label AS label, r.level, r.reason, r.status, r.version, r.submitted_at AS "submittedAt", d.name AS "decidedBy", r.decided_at AS "decidedAt", r.decision_note AS "decisionNote", r.given_at AS "givenAt", g.name AS "givenBy"
  FROM public.access_requests r JOIN public.users u ON u.id = r.requested_by LEFT JOIN public.clients c ON c.id = r.client_id LEFT JOIN public.users d ON d.id = r.decided_by LEFT JOIN public.users g ON g.id = r.given_by`;
const lock = async (db: Db, req: any) => {
  const r = UUID.test(req.params.id) ? (await db.query('SELECT * FROM public.access_requests WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0] : null;
  if (!r || (r.requested_by !== req.user.id && (!canManageAccess(req.user) || (r.demo_group ?? null) !== (req.user.demoGroup ?? null)))) throw new Refusal(404, 'Request not found');
  return r;
};
const read = async (pool: Pool, req: any) => {
  const b = req.body ?? {}, label = safeText(b.label, 120), reason = safeText(b.reason, 1000), clientId = b.clientId || null;
  if (!PLATFORMS.includes(b.platform)) throw new Refusal(400, 'Choose the platform');
  if (!label) throw new Refusal(400, 'Name the account');
  if (!LEVELS.includes(b.level)) throw new Refusal(400, 'Choose the access level');
  if (!reason) throw new Refusal(400, 'Write what you need it for');
  if (clientId && (!UUID.test(clientId) || !(await pool.query('SELECT 1 FROM public.clients WHERE id = $1 AND archived_at IS NULL', [clientId])).rowCount || !(await canAccessClient(pool, req.user, clientId)))) throw new Refusal(403, 'You do not work with this client');
  return { platform: b.platform, label, level: b.level, reason, clientId };
};
const tellDeciders = async (pool: Pool, req: any, r: { label: string; platform: string }) => {
  const cx = await Cx.open(pool), to = cx.who(req.user.id, p => p.role === 'ops', [req.user.id]);
  await notify(pool, { to: to.length ? to : cx.leaders(req.user.id, [req.user.id]), actorId: req.user.id, type: 'status_change', message: `${own(req).name} asks for access: ${r.label} (${PLATFORM_WORD[r.platform]})` });
};
const TWICE = taken('You already have an open request for this account');

router.get('/mine', handle(async (req, res, pool) => { res.json((await pool.query(`${LIST} WHERE r.requested_by = $1 ORDER BY r.created_at DESC LIMIT 100`, [req.user.id])).rows); }));
router.post('/', handle(async (req, res, pool) => {
  const f = await read(pool, req);
  const r = (await pool.query(`INSERT INTO public.access_requests (demo_group, requested_by, client_id, platform, account_label, level, reason) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`, [req.user.demoGroup ?? null, req.user.id, f.clientId, f.platform, f.label, f.level, f.reason]).catch(TWICE)).rows[0];
  await audit(pool, req, 'access_requested', r, { platform: f.platform, level: f.level });
  await tellDeciders(pool, req, f);
  res.status(201).json({ id: r.id, version: r.version });
}));
// PATCH /:id - correct a request that was sent back (or is still waiting) and send it again
router.patch('/:id', handle(async (req, res, pool) => {
  const f = await read(pool, req);
  const r = await tx(pool, async db => {
    const r = await lock(db, req);
    if (r.requested_by !== req.user.id) throw new Refusal(403, 'Only the person who asked can change the request');
    if (!['pending', 'returned'].includes(r.status)) throw new Refusal(409, 'This request was already decided');
    if (Number(req.body?.version) !== r.version) throw new Refusal(409, CHANGED);
    await db.query(`UPDATE public.access_requests SET client_id = $2, platform = $3, account_label = $4, level = $5, reason = $6, status = 'pending', version = version + 1, submitted_at = now(), decided_by = NULL, decided_at = NULL, decision_note = NULL WHERE id = $1`, [r.id, f.clientId, f.platform, f.label, f.level, f.reason]).catch(TWICE);
    return r;
  });
  await audit(pool, req, 'access_request_resent', { ...r, account_label: f.label }, { was: r.status, answered: r.decision_note });
  await tellDeciders(pool, req, f);
  res.json({ ok: true });
}));
router.post('/:id/withdraw', handle(async (req, res, pool) => {
  const r = await tx(pool, async db => {
    const r = await lock(db, req);
    if (r.requested_by !== req.user.id) throw new Refusal(403, 'Only the person who asked can withdraw the request');
    if (!['pending', 'returned', 'approved'].includes(r.status)) throw new Refusal(409, 'This request is already closed');
    await db.query(`UPDATE public.access_requests SET status = 'withdrawn' WHERE id = $1`, [r.id]); return r;
  });
  await audit(pool, req, 'access_request_withdrawn', r);
  res.json({ ok: true });
}));
router.post('/:id/decision', staffOnly, handle(async (req, res, pool) => {
  const action = req.body?.action, note = safeText(req.body?.note, 1000), status = ({ approve: 'approved', reject: 'rejected', corrections: 'returned' } as Record<string, string>)[action];
  if (!status) throw new Refusal(400, 'Choose approve, reject or corrections');
  if (status !== 'approved' && !note) throw new Refusal(400, 'Write the reason');
  const r = await tx(pool, async db => {
    const r = await lock(db, req);
    if (r.requested_by === req.user.id) throw new Refusal(403, 'You cannot decide your own request');
    if (r.status !== 'pending') throw new Refusal(409, 'This request was already decided');
    if (Number(req.body?.expectedVersion) !== r.version) throw new Refusal(409, CHANGED);
    if (status === 'approved') await ablePerson(db, r.requested_by, r.demo_group);
    await db.query('UPDATE public.access_requests SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1', [r.id, status, req.user.id, note]);
    return r;
  });
  await audit(pool, req, `access_request_${status}`, r, { note, version: r.version });
  await notify(pool, { to: [r.requested_by], actorId: req.user.id, type: 'status_change', message: `Your access request for ${r.account_label} was ${status === 'returned' ? 'sent back' : status}${note ? `: ${note}` : ''}` });
  res.json({ ok: true, status });
}));
// GET /:id/accounts - registered accounts the approved request could mean
router.get('/:id/accounts', staffOnly, handle(async (req, res, pool) => {
  const r = await tx(pool, db => lock(db, req)), list = await loadAccounts(pool, req.user.demoGroup, `a.status <> 'closed' AND a.platform = $2 AND a.client_id IS NOT DISTINCT FROM $3::uuid`, [r.platform, r.client_id]);
  res.json(list.map(a => ({ id: a.id, label: a.label, has: a.grants.find(g => g.userId === r.requested_by)?.level ?? null })));
}));
// POST /:id/given - the access was given in the account itself; the register now says so
router.post('/:id/given', staffOnly, handle(async (req, res, pool) => {
  const { r, account } = await tx(pool, async db => {
    const r = await lock(db, req), id = req.body?.accountId;
    if (r.requested_by === req.user.id) throw new Refusal(403, 'Somebody else has to record this');
    if (r.status !== 'approved') throw new Refusal(409, r.status === 'given' ? 'This was already recorded' : 'Only an approved request can be recorded as given');
    if (typeof id !== 'string' || !UUID.test(id)) throw new Refusal(400, 'Choose the account in the access register');
    const a = (await db.query(`SELECT id, label, status, client_id, platform FROM public.access_accounts WHERE id = $1 AND demo_group IS NOT DISTINCT FROM $2::text FOR UPDATE`, [id, r.demo_group])).rows[0];
    if (!a || a.platform !== r.platform || a.client_id !== r.client_id) throw new Refusal(400, 'Choose an account of the same client and platform');
    if (a.status === 'closed') throw new Refusal(409, 'This account is closed');
    await ablePerson(db, r.requested_by, r.demo_group);
    const now = (await db.query('SELECT id FROM public.access_grants WHERE account_id = $1 AND user_id = $2 AND removed_at IS NULL', [a.id, r.requested_by])).rows[0];
    if (now) await db.query('UPDATE public.access_grants SET level = $2 WHERE id = $1', [now.id, r.level]);
    else await db.query('INSERT INTO public.access_grants (account_id, user_id, level, granted_by) VALUES ($1, $2, $3, $4)', [a.id, r.requested_by, r.level, req.user.id]);
    await db.query(`UPDATE public.access_requests SET status = 'given', account_id = $2, given_by = $3, given_at = now() WHERE id = $1`, [r.id, a.id, req.user.id]);
    return { r, account: a };
  });
  await audit(pool, req, 'access_request_given', r, { account: account.label, level: r.level });
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'access_recorded', entity: 'Access register', entityRef: account.label, entityId: account.id, meta: { fromRequest: r.id, level: r.level } });
  await notify(pool, { to: [r.requested_by], actorId: req.user.id, type: 'status_change', message: `You now have access to ${account.label}` });
  res.json({ ok: true });
}));
export default router;
