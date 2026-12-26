import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { canSeeFinance, isStaffRole } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { overview, READERS, SERVICES } from '../lib/connections';
import { discordOn, newCode } from '../lib/discordCommands';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import { UUID_RE as UUID } from '../lib/projectAccess';
import { totals } from '../lib/pulse';
import { taken } from '../lib/registers';

// Outside services: how they stand, reading them now, and which account over there belongs to which record here. Settings and keys are never entered or shown here.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const staff = (req: any, _res: any, next: any) => (isStaffRole(req.user.role) ? next() : _res.status(403).json({ error: 'Operations and leadership look after connections' }));
const fixture = (req: any) => req.user.demoGroup === 'fixture';
const audit = (pool: any, req: any, action: string, ref: string, id: string, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Connection', entityRef: ref, entityId: id, meta });

router.get('/', staff, handle(async (req, res, pool) => {
  const f = fixture(req), [services, links, accounts, clients, weeks] = await Promise.all([overview(pool, canSeeFinance(req.user)),
    pool.query(`SELECT l.id, l.provider, l.external_id AS "externalId", l.linked_at AS "linkedAt", b.name AS "linkedBy", c.name AS client, a.label AS account, a.closed_at IS NOT NULL AS closed FROM public.connection_links l LEFT JOIN public.ad_accounts a ON a.id = l.ad_account_id JOIN public.clients c ON c.id = COALESCE(l.client_id, a.client_id) LEFT JOIN public.users b ON b.id = l.linked_by WHERE l.ended_at IS NULL AND l.provider <> 'discord' AND ($1::boolean OR NOT COALESCE(c.is_test_fixture, false)) ORDER BY c.name, a.label`, [f]),
    pool.query(`SELECT a.id, a.platform, a.label, c.name AS client FROM public.ad_accounts a JOIN public.clients c ON c.id = a.client_id WHERE a.closed_at IS NULL AND c.archived_at IS NULL AND a.platform IN ('google_ads', 'meta_ads') AND ($1::boolean OR NOT COALESCE(c.is_test_fixture, false)) AND NOT EXISTS (SELECT 1 FROM public.connection_links l WHERE l.ad_account_id = a.id AND l.ended_at IS NULL) ORDER BY c.name, a.label`, [f]),
    pool.query(`SELECT c.id, c.name AS client FROM public.clients c WHERE c.archived_at IS NULL AND ($1::boolean OR NOT COALESCE(c.is_test_fixture, false)) AND NOT EXISTS (SELECT 1 FROM public.connection_links l WHERE l.client_id = c.id AND l.provider = 'pulseos' AND l.ended_at IS NULL) ORDER BY c.name`, [f]), totals(pool, f)]);
  const people = (await pool.query(`SELECT count(*)::int AS n FROM public.connection_links WHERE provider = 'discord' AND ended_at IS NULL`)).rows[0].n;
  res.json({ services, links: links.rows, accounts: accounts.rows, clients: clients.rows, totals: weeks, discordPeople: people });
}));
router.post('/:key/read', staff, handle(async (req, res, pool) => {
  const s = SERVICES.find(x => x.key === req.params.key), read = READERS[req.params.key]; if (!s || !read) throw new Refusal(404, 'This service is not read from here');
  const c = await s.state(pool); if (c.missing.length) throw new Refusal(409, `${s.label} is not connected. Please work by hand until it is.`);
  const r = await read(pool, req.user); if (r.busy) throw new Refusal(409, `${s.label} is being read at this moment`);
  await audit(pool, req, 'connection_read', s.label, s.key, { mode: r.run.mode, ok: r.run.ok, seen: r.run.seen, changed: r.run.changed, problems: r.run.problems.length }); res.json({ run: r.run });
}));
router.post('/links', staff, handle(async (req, res, pool) => {
  const { provider, targetId } = req.body ?? {}, s = SERVICES.find(x => x.key === provider && x.target); if (!s) throw new Refusal(400, 'Choose a service');
  const typed = String(req.body?.externalId ?? '').trim(), id = provider === 'pulseos' ? typed : typed.replace(/^act_/, '').replace(/[\s-]/g, ''); if (!UUID.test(String(targetId))) throw new Refusal(400, s.target === 'client' ? 'Choose a client' : 'Choose an ad account');
  if (provider === 'google_ads' ? !/^\d{10}$/.test(id) : provider === 'meta_ads' ? !/^\d{5,20}$/.test(id) : !/^[\w.-]{2,60}$/.test(id)) throw new Refusal(400, `This number does not look right. ${s.idHint}`);
  const ok = (await pool.query(s.target === 'client' ? 'SELECT name FROM public.clients c WHERE c.id = $1 AND c.archived_at IS NULL AND ($2::boolean OR NOT COALESCE(c.is_test_fixture, false))' : `SELECT c.name || ', ' || a.label AS name FROM public.ad_accounts a JOIN public.clients c ON c.id = a.client_id WHERE a.id = $1 AND a.closed_at IS NULL AND c.archived_at IS NULL AND a.platform = $3 AND ($2::boolean OR NOT COALESCE(c.is_test_fixture, false))`, s.target === 'client' ? [targetId, fixture(req)] : [targetId, fixture(req), provider])).rows[0];
  if (!ok) throw new Refusal(400, s.target === 'client' ? 'Choose a client' : `Choose an open ${s.label} account`);
  const row = (await pool.query(`INSERT INTO public.connection_links (provider, external_id, ${s.target === 'client' ? 'client_id' : 'ad_account_id'}, linked_by) VALUES ($1, $2, $3, $4) RETURNING id`, [provider, id, targetId, req.user.id]).catch(taken('This account is already linked. End the other link first.'))).rows[0];
  await audit(pool, req, 'connection_linked', s.label, row.id, { externalId: id, to: ok.name }); res.status(201).json({ id: row.id });
}));
router.post('/links/:id/end', staff, handle(async (req, res, pool) => {
  const r = UUID.test(req.params.id) ? (await pool.query(`UPDATE public.connection_links SET ended_at = now(), ended_by = $2 WHERE id = $1 AND ended_at IS NULL AND provider <> 'discord' RETURNING provider, external_id AS "externalId"`, [req.params.id, req.user.id])).rows[0] : null; if (!r) throw new Refusal(404, 'This link was already ended');
  await audit(pool, req, 'connection_link_ended', SERVICES.find(s => s.key === r.provider)!.label, req.params.id, r); res.json({ ok: true });
}));

// ---- everybody: the own Discord account ----
router.get('/discord/me', handle(async (req, res, pool) => res.json({ ready: discordOn(), since: (await pool.query(`SELECT linked_at AS at FROM public.connection_links WHERE provider = 'discord' AND user_id = $1 AND ended_at IS NULL`, [req.user.id])).rows[0]?.at ?? null })));
router.post('/discord/code', handle(async (req, res, pool) => { if (!discordOn()) throw new Refusal(409, 'Discord is not connected yet'); res.status(201).json(await newCode(pool, req.user.id)); }));
router.post('/discord/unlink', handle(async (req, res, pool) => {
  const n = await tx(pool, async db => { await db.query('DELETE FROM public.discord_codes WHERE user_id = $1', [req.user.id]); return (await db.query(`UPDATE public.connection_links SET ended_at = now(), ended_by = $1 WHERE provider = 'discord' AND user_id = $1 AND ended_at IS NULL`, [req.user.id])).rowCount; });
  if (n) await audit(pool, req, 'discord_unlinked', 'Discord', req.user.id); res.json({ ok: true });
}));
export default router;
