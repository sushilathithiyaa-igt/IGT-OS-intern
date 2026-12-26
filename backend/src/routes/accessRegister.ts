import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAccess, requireAuth } from '../middleware/auth';
import { canManageAccess } from '../lib/access';
import { Account, LEVELS, loadAccounts, PARTIES, PLATFORMS } from '../lib/accessRegister';
import { logAudit } from '../lib/auditLog';
import { businessDay, isDay } from '../lib/businessDate';
import { canAccessClient } from '../lib/clientAccess';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { ablePerson, ownedClients } from '../lib/ownership';
import { safeText } from '../lib/secretText';

// The access register. It records who can open which outside account and changes nothing outside IGT OS: removing access here means somebody removed it there and says how it was checked.
// No password, key or code is accepted in any field (lib/secretText.ts).
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const staffOnly = requireAccess(canManageAccess);
const UUID = /^[0-9a-f-]{36}$/i;
const audit = (pool: Pool, req: any, action: string, a: { id: string; label: string; clientName?: string | null }, meta: object) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Access register', entityRef: a.label, entityId: a.id, clientName: a.clientName ?? null, meta });
const load = async (db: Db, req: any, id = req.params.id): Promise<Account> => {
  const a = UUID.test(id) ? (await loadAccounts(db, req.user.demoGroup, 'a.id = $2', [id]))[0] : null;
  if (!a) throw new Refusal(404, 'Account not found');
  return a;
};

router.get('/', staffOnly, handle(async (req, res, pool) => { res.json({ today: businessDay(), accounts: await loadAccounts(pool, req.user.demoGroup) }); }));
// GET /mine - the accounts recorded for the signed-in person, and nothing about anybody else
router.get('/mine', handle(async (req, res, pool) => {
  const list = await loadAccounts(pool, req.user.demoGroup, `a.status <> 'closed' AND EXISTS (SELECT 1 FROM public.access_grants g WHERE g.account_id = a.id AND g.user_id = $2 AND g.removed_at IS NULL)`, [req.user.id]);
  res.json(list.map(a => ({ id: a.id, platform: a.platform, label: a.label, identifier: a.identifier, clientName: a.clientName, level: a.grants.find(g => g.userId === req.user.id)!.level, vaultReference: a.vaultReference })));
}));
// GET /client/:id - operations: everything. The client's owner and backup: which accounts exist and what is at risk. Others on the client: their own access only.
router.get('/client/:id', handle(async (req, res, pool) => {
  const me = req.user, full = canManageAccess(me);
  if (!UUID.test(req.params.id) || !(full || await canAccessClient(pool, me, req.params.id))) throw new Refusal(404, 'Client not found');
  const list = await loadAccounts(pool, me.demoGroup, 'a.client_id = $2', [req.params.id]);
  if (full) return res.json({ view: 'full', accounts: list });
  const c = (await ownedClients(pool, 'c.id = $1', [req.params.id]))[0], owner = [c.primary?.id, c.backup?.id].includes(me.id), mine = (a: Account) => a.grants.find(g => g.userId === me.id);
  res.json({ view: owner ? 'owner' : 'own', accounts: list.filter(a => a.status !== 'closed' && (owner || mine(a))).map(a => ({ id: a.id, platform: a.platform, label: a.label, status: a.status, level: mine(a)?.level ?? null, ...(owner ? { people: a.grants.length, lastVerifiedOn: a.lastVerifiedOn, nextReviewOn: a.nextReviewOn, risks: a.risks } : {}) })) });
}));

/** One role on an account: an employee, or the name of somebody outside, plus who they belong to. */
const role = async (db: Db, req: any, b: any, key: 'owner' | 'billing' | 'secondary', keep: string | null) => {
  const v = b[key] ?? {}, userId = v.userId || null, name = userId ? null : safeText(v.name, 120), party = key === 'secondary' ? null : v.party || null;
  if (party && !PARTIES.includes(party)) throw new Refusal(400, 'Choose client, agency or vendor');
  if (userId && userId !== keep) await ablePerson(db, userId, req.user.demoGroup); // a name already recorded may stay until it is replaced
  return { userId, name, party };
};
const fields = async (db: Db, req: any, old: Account | null) => {
  const b = req.body ?? {}, label = safeText(b.label, 120), clientId = b.clientId || null, branchId = b.branchId || null;
  if (!PLATFORMS.includes(b.platform)) throw new Refusal(400, 'Choose the platform');
  if (!label) throw new Refusal(400, 'Name the account');
  if (b.status && !['active', 'transfer_pending', 'closed'].includes(b.status)) throw new Refusal(400, 'Unknown status');
  if (b.nextReviewOn && !isDay(b.nextReviewOn)) throw new Refusal(400, 'Enter a valid date');
  if (clientId && (!UUID.test(clientId) || !(await db.query('SELECT 1 FROM public.clients WHERE id = $1 AND (archived_at IS NULL OR $2)', [clientId, old?.clientId === clientId])).rowCount)) throw new Refusal(400, 'Choose a client');
  if (branchId && (!UUID.test(branchId) || !(await db.query('SELECT 1 FROM public.client_branches WHERE id = $1 AND client_id = $2', [branchId, clientId])).rowCount)) throw new Refusal(400, 'This branch belongs to a different client');
  const o = await role(db, req, b, 'owner', old?.owner?.userId ?? null), p = await role(db, req, b, 'billing', old?.billing?.userId ?? null), s = await role(db, req, b, 'secondary', old?.secondary?.userId ?? null);
  return { client_id: clientId, branch_id: branchId, platform: b.platform, label, identifier: safeText(b.identifier, 200), owner_party: o.party, owner_name: o.name, owner_user_id: o.userId, billing_party: p.party, billing_name: p.name, billing_user_id: p.userId,
    secondary_name: s.name, secondary_user_id: s.userId, status: b.status ?? old?.status ?? 'active', next_review_on: b.nextReviewOn || null, vault_reference: safeText(b.vaultReference, 200), note: safeText(b.note, 1000) } as Record<string, any>;
};
router.post('/', staffOnly, handle(async (req, res, pool) => {
  const f = await fields(pool, req, null), cols = Object.keys(f);
  const id = (await pool.query(`INSERT INTO public.access_accounts (${cols.join(', ')}, demo_group, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 2}) RETURNING id`, [...Object.values(f), req.user.demoGroup ?? null, req.user.id])).rows[0].id;
  const a = await load(pool, req, id);
  await audit(pool, req, 'access_account_added', a, { platform: a.platform });
  res.status(201).json(a);
}));
router.patch('/:id', staffOnly, handle(async (req, res, pool) => {
  const { a, changed } = await tx(pool, async db => {
    if (!UUID.test(req.params.id)) throw new Refusal(404, 'Account not found');
    const now = (await db.query('SELECT * FROM public.access_accounts WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0], a = await load(db, req);
    if (Number(req.body?.version) !== a.version) throw new Refusal(409, 'Someone else changed this account meanwhile. Check it and try again.');
    const f = await fields(db, req, a), cols = Object.keys(f), changed = cols.filter(k => (f[k] ?? null) !== (now[k] ?? null));
    if (f.status === 'closed' && a.grants.length) throw new Refusal(409, `${a.grants.length} ${a.grants.length === 1 ? 'person still has' : 'people still have'} access. Record its removal before closing the account.`);
    if (changed.length) await db.query(`UPDATE public.access_accounts SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = now() WHERE id = $1`, [a.id, ...Object.values(f)]);
    return { a, changed };
  });
  if (changed.length) await audit(pool, req, 'access_account_updated', a, { fields: changed });
  res.json(await load(pool, req));
}));
// POST /:id/verify - somebody looked at the real account and it matches this record
router.post('/:id/verify', staffOnly, handle(async (req, res, pool) => {
  const a = await load(pool, req), evidence = safeText(req.body?.evidence, 500), next = req.body?.nextReviewOn, today = businessDay();
  if (!evidence) throw new Refusal(400, 'Write how you checked it');
  if (!isDay(next) || next <= today) throw new Refusal(400, 'Choose the next review date');
  if (a.status === 'closed') throw new Refusal(409, 'This account is closed');
  if (Number(req.body?.version) !== a.version) throw new Refusal(409, 'Someone else changed this account meanwhile. Check it and try again.');
  const r = await pool.query('UPDATE public.access_accounts SET last_verified_on = $2, verified_by = $3, evidence = $4, next_review_on = $5, version = version + 1, updated_at = now() WHERE id = $1 AND version = $6', [a.id, today, req.user.id, evidence, next, a.version]);
  if (!r.rowCount) throw new Refusal(409, 'Someone else changed this account meanwhile. Check it and try again.');
  await audit(pool, req, 'access_verified', a, { evidence, nextReviewOn: next });
  res.json(await load(pool, req));
}));
router.post('/:id/grants', staffOnly, handle(async (req, res, pool) => {
  const a = await load(pool, req), b = req.body ?? {}, who = b.userId ? await ablePerson(pool, b.userId, req.user.demoGroup) : null, name = who ? null : safeText(b.name, 120);
  if (!LEVELS.includes(b.level)) throw new Refusal(400, 'Choose the access level');
  if (!who && !name) throw new Refusal(400, 'Choose an employee or write a name');
  if (a.status === 'closed') throw new Refusal(409, 'This account is closed');
  const r = await tx(pool, async db => {
    await db.query('SELECT 1 FROM public.access_accounts WHERE id = $1 FOR UPDATE', [a.id]);
    const now = (await db.query('SELECT id, level FROM public.access_grants WHERE account_id = $1 AND removed_at IS NULL AND (user_id = $2 OR lower(person_name) = lower($3))', [a.id, who?.id ?? null, name])).rows[0];
    if (now && now.level === b.level) throw new Refusal(409, 'This person already has that access');
    if (now) await db.query('UPDATE public.access_grants SET level = $2 WHERE id = $1', [now.id, b.level]);
    else await db.query('INSERT INTO public.access_grants (account_id, user_id, person_name, level, granted_by) VALUES ($1, $2, $3, $4, $5)', [a.id, who?.id ?? null, name, b.level, req.user.id]);
    return now;
  });
  await audit(pool, req, r ? 'access_level_changed' : 'access_recorded', a, { person: who?.name ?? name, level: b.level, ...(r ? { was: r.level } : {}) });
  res.status(201).json(await load(pool, req));
}));
router.post('/:id/grants/:grantId/remove', staffOnly, handle(async (req, res, pool) => {
  const a = await load(pool, req), g = a.grants.find(x => x.id === req.params.grantId), evidence = safeText(req.body?.evidence, 500);
  if (!g) throw new Refusal(404, 'This access was already removed');
  if (!evidence) throw new Refusal(400, 'Write how you checked that the access is gone');
  const r = await pool.query('UPDATE public.access_grants SET removed_at = now(), removed_by = $2, removal_evidence = $3 WHERE id = $1 AND removed_at IS NULL', [g.id, req.user.id, evidence]);
  if (!r.rowCount) throw new Refusal(404, 'This access was already removed');
  await audit(pool, req, 'access_removed', a, { person: g.name, level: g.level, evidence });
  res.json(await load(pool, req));
}));
// POST /:id/transfer - gives the owner, billing or secondary role to somebody else, without touching the rest of the record
router.post('/:id/transfer', staffOnly, handle(async (req, res, pool) => {
  const a = await load(pool, req), b = req.body ?? {}, key = b.role as 'owner' | 'billing' | 'secondary', evidence = safeText(b.evidence, 500);
  if (!['owner', 'billing', 'secondary'].includes(key)) throw new Refusal(400, 'Choose the role');
  if (!evidence) throw new Refusal(400, 'Write how you checked the transfer');
  const was = a[key], next = await role(pool, req, { [key]: { ...b.to, party: b.to?.party ?? was?.party } }, key, null);
  if (!next.userId && !next.name) throw new Refusal(400, 'Choose an employee or write a name');
  const r = await pool.query(`UPDATE public.access_accounts SET ${key}_user_id = $2, ${key}_name = $3, ${key === 'secondary' ? '' : `${key}_party = $5,`} version = version + 1, updated_at = now() WHERE id = $1 AND version = $4`, [a.id, next.userId, next.name, a.version, ...(key === 'secondary' ? [] : [next.party])]);
  if (!r.rowCount) throw new Refusal(409, 'Someone else changed this account meanwhile. Check it and try again.');
  const now = await load(pool, req);
  await audit(pool, req, 'access_role_transferred', a, { role: key, from: was?.name ?? null, to: now[key]?.name ?? null, evidence });
  res.json(now);
}));

export default router;
