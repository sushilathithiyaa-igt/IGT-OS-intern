import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isLeadershipRole, isStaffRole } from '../lib/access';
import { AD_PLATFORM, AdAccount, approvesRecharge, loadAccounts, loadAdSettings, loadRecharges, money, Recharge, rechargeRights, recordsPayment, runsAds, seesAdFunds, Settings } from '../lib/adFunds';
import { Cx } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { addDays, businessDay, isDay, isMonth } from '../lib/businessDate';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { amountOf, moneyText as text } from '../lib/moneyText';
import { notify } from '../lib/notify';
import { addEvidence, CHANGED, event, evidence, history, readEvidence, sendEvidence, taken, UUID } from '../lib/registers';
import { sweepSoon } from '../lib/reminders';
import { uploadOne } from './hr';

// Advertising accounts and recharge requests: request, approval, payment recorded, balance confirmed. IGT OS never pays, never tops up and never talks to a bank or an ad platform here.
const router = Router();
router.use(requireAuth, VIEW_ONLY, (req: any, res: any, next: any) => (seesAdFunds(req.user) ? next() : res.status(403).json({ error: 'You do not work with ad accounts' })));

const need = (yes: boolean, message: string) => { if (!yes) throw new Refusal(403, message); };
const sourceOf = (v: unknown) => { if (!['platform', 'invoice', 'client'].includes(v as string)) throw new Refusal(400, 'Choose where the figure comes from'); return v as string; };
/** When the balance was seen: now, or an earlier moment of the last 31 days. */
const seenOf = (v: unknown) => {
  if (!v) return new Date();
  const d = new Date(String(v)); if (Number.isNaN(d.getTime()) || d.getTime() > Date.now() + 60_000 || d.getTime() < Date.now() - 31 * 864e5) throw new Refusal(400, 'Enter when you saw it, within the last 31 days');
  return d;
};
const account = async (db: Db, req: any, s: Settings, id = req.params.id): Promise<AdAccount> => {
  const a = UUID.test(id) ? (await loadAccounts(db, req.user, s, id))[0] : null;
  if (!a) throw new Refusal(404, 'Ad account not found');
  return a;
};
const lockAccount = (db: Db, id: string) => (UUID.test(id) ? db.query('SELECT 1 FROM public.ad_accounts WHERE id = $1 FOR UPDATE', [id]) : null);
const label = (a: AdAccount) => `${a.clientName}, ${a.label}`;
const audit = (pool: Pool, req: any, action: string, a: AdAccount, id: string, meta: object = {}, entity = 'Ad account') => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity, entityRef: a.label, entityId: id, clientName: a.clientName, meta });
const working = (a: AdAccount) => { need(a.rights.run || !!a.closedAt, 'The people who run the campaigns do this'); if (a.closedAt) throw new Refusal(409, 'This ad account is closed'); };

router.get('/', handle(async (req, res, pool) => {
  sweepSoon(pool);
  const u = req.user, settings = await loadAdSettings(pool), accounts = await loadAccounts(pool, u, settings), recharges = await loadRecharges(pool, u, accounts.map(a => a.id));
  res.json({ today: businessDay(), settings, accounts, recharges: recharges.map(r => ({ ...r, rights: rechargeRights(u, r, settings) })), rights: { run: runsAds(u), manage: isStaffRole(u.role), settings: isLeadershipRole(u.role), approve: approvesRecharge(u, settings), pay: recordsPayment(u) } });
}));

router.put('/settings', handle(async (req, res, pool) => {
  need(isLeadershipRole(req.user.role), 'Leadership decides these limits');
  const b = req.body ?? {}, [low, critical, stale] = [b.lowDays, b.criticalDays, b.staleDays].map(Number);
  if (![low, critical, stale].every(Number.isInteger) || low < 1 || low > 60 || critical < 0 || critical > 30 || stale < 1 || stale > 30) throw new Refusal(400, 'Enter whole days');
  if (critical >= low) throw new Refusal(400, 'The critical limit has to be lower than the low limit');
  if (!['leadership', 'operations'].includes(b.approvers)) throw new Refusal(400, 'Choose who approves recharges');
  const before = await loadAdSettings(pool);
  await pool.query('UPDATE public.ad_fund_settings SET low_days = $1, critical_days = $2, stale_days = $3, approvers = $4, confirmed_by = $5, confirmed_at = now()', [low, critical, stale, b.approvers, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'ad_limits_confirmed', entity: 'Ad account', entityRef: 'Limits', entityId: 'settings', meta: { before, low, critical, stale, approvers: b.approvers } });
  res.json(await loadAdSettings(pool));
}));

// ---- accounts ----
const TWICE = taken('This client already has an ad account with this name on this platform');
const readAccount = async (db: Db, req: any, clientId: string) => {
  const b = req.body ?? {}, name = text(b.label, 120), mode = b.billingMode || null, payer = b.payer || null, currency = String(b.currency || 'INR').toUpperCase(), branch = b.branchId || null, link = b.accessAccountId || null;
  if (!name) throw new Refusal(400, 'Enter the name of the ad account');
  if (!AD_PLATFORM[b.platform]) throw new Refusal(400, 'Choose a platform');
  if (mode && !['prepaid', 'postpaid'].includes(mode)) throw new Refusal(400, 'Choose how the account is paid');
  if (payer && !['client', 'agency'].includes(payer)) throw new Refusal(400, 'Choose who pays the platform');
  if (!/^[A-Z]{3}$/.test(currency)) throw new Refusal(400, 'Enter the currency as three letters');
  if (branch && (!UUID.test(branch) || !(await db.query('SELECT 1 FROM public.client_branches WHERE id = $1 AND client_id = $2', [branch, clientId])).rowCount)) throw new Refusal(400, 'This branch belongs to a different client');
  if (link && (!UUID.test(link) || !(await db.query('SELECT 1 FROM public.access_accounts WHERE id = $1 AND client_id = $2', [link, clientId])).rowCount)) throw new Refusal(400, 'Choose an account of this client from the access register');
  return { branch_id: branch, platform: b.platform as string, label: name, billing_mode: mode, payer, currency, credit_limit: mode === 'postpaid' && b.creditLimit ? amountOf(b.creditLimit, 'the limit') : null, access_account_id: link } as Record<string, any>;
};
router.post('/accounts', handle(async (req, res, pool) => {
  need(isStaffRole(req.user.role), 'Operations or leadership adds ad accounts');
  const clientId = req.body?.clientId, s = await loadAdSettings(pool);
  if (!UUID.test(clientId) || !(await pool.query('SELECT 1 FROM public.clients WHERE id = $1 AND archived_at IS NULL AND ($2::boolean OR NOT COALESCE(is_test_fixture, false))', [clientId, req.user.demoGroup === 'fixture'])).rowCount) throw new Refusal(400, 'Choose a client');
  const f = await readAccount(pool, req, clientId), cols = Object.keys(f);
  const id = (await pool.query(`INSERT INTO public.ad_accounts (${cols.join(', ')}, client_id, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 2}) RETURNING id`, [...Object.values(f), clientId, req.user.id]).catch(TWICE)).rows[0].id;
  const a = await account(pool, req, s, id); await audit(pool, req, 'ad_account_added', a, id);
  res.status(201).json(a);
}));
router.patch('/accounts/:id', handle(async (req, res, pool) => {
  need(isStaffRole(req.user.role), 'Operations or leadership changes ad accounts');
  const s = await loadAdSettings(pool), a = await tx(pool, async db => {
    await lockAccount(db, req.params.id); const a = await account(db, req, s); if (Number(req.body?.version) !== a.version) throw new Refusal(409, CHANGED);
    const f = await readAccount(db, req, a.clientId), cols = Object.keys(f), close = req.body?.closed === true;
    // figures already written down are in the old currency, and mean something else when the way of paying changes
    if (f.currency !== a.currency && (await db.query('SELECT 1 FROM public.ad_balance_checks WHERE account_id = $1 UNION ALL SELECT 1 FROM public.ad_spend WHERE account_id = $1 UNION ALL SELECT 1 FROM public.ad_budgets WHERE account_id = $1 UNION ALL SELECT 1 FROM public.ad_recharges WHERE account_id = $1 LIMIT 1', [a.id])).rowCount) throw new Refusal(409, 'Figures are already recorded in this currency. Add a new ad account instead.');
    if (a.billingMode && f.billing_mode !== a.billingMode && a.check) throw new Refusal(409, 'Balances are already recorded for this way of paying. Add a new ad account instead.');
    if (close && a.open) throw new Refusal(409, `Recharge ${a.open.number} is still open`);
    await db.query(`UPDATE public.ad_accounts SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, closed_at = CASE WHEN $${cols.length + 2} THEN COALESCE(closed_at, now()) END, version = version + 1, updated_at = now() WHERE id = $1`, [a.id, ...Object.values(f), close]).catch(TWICE);
    return a;
  });
  await audit(pool, req, req.body?.closed === true && !a.closedAt ? 'ad_account_closed' : 'ad_account_changed', a, a.id);
  res.json(await account(pool, req, s));
}));
router.get('/accounts/:id', handle(async (req, res, pool) => {
  const s = await loadAdSettings(pool), a = await account(pool, req, s), id = [a.id];
  const checks = (await pool.query(`SELECT k.id, k.amount::float, k.seen_at AS "seenAt", k.source, k.note, u.name AS "by" FROM public.ad_balance_checks k LEFT JOIN public.users u ON u.id = k.recorded_by WHERE k.account_id = $1 ORDER BY k.seen_at DESC, k.created_at DESC LIMIT 60`, id)).rows;
  const budgets = (await pool.query(`SELECT x.id, x.month, x.amount::float, x.approved_by AS "approvedBy", x.approved_on AS "approvedOn", x.note, u.name AS "by", x.created_at AS at FROM public.ad_budgets x LEFT JOIN public.users u ON u.id = x.recorded_by WHERE x.account_id = $1 ORDER BY x.month DESC, x.created_at DESC LIMIT 60`, id)).rows;
  res.json({ ...a, checks, budgets, recharges: await loadRecharges(pool, req.user, id) });
}));

// ---- what somebody saw or was told ----
const insertCheck = async (db: Db, a: AdAccount, by: string, b: any) => {
  const amount = amountOf(b.amount, a.billingMode === 'postpaid' ? 'the amount owed' : 'the balance', { zero: true, minus: true }), seen = seenOf(b.seenAt);
  if (a.check && a.check.source !== 'imported' && seen < new Date(a.check.seenAt)) throw new Refusal(409, 'A newer balance is already recorded');
  return (await db.query('INSERT INTO public.ad_balance_checks (account_id, amount, seen_at, source, note, recorded_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [a.id, amount, seen, sourceOf(b.source), text(b.note, 500), by])).rows[0].id as string;
};
router.post('/accounts/:id/balance', handle(async (req, res, pool) => {
  const s = await loadAdSettings(pool), a = await tx(pool, async db => { await lockAccount(db, req.params.id); const a = await account(db, req, s); working(a); await insertCheck(db, a, req.user.id, req.body ?? {}); return a; });
  await audit(pool, req, 'ad_balance_recorded', a, a.id);
  sweepSoon(pool); res.status(201).json(await account(pool, req, s));
}));
router.post('/accounts/:id/spend', handle(async (req, res, pool) => {
  const s = await loadAdSettings(pool), b = req.body ?? {}, from = b.from, to = b.to || b.from, amount = amountOf(b.amount, 'the spend', { zero: true }), source = sourceOf(b.source);
  if (!isDay(from) || !isDay(to) || to < from || to > businessDay() || from < addDays(businessDay(), -62)) throw new Refusal(400, 'Choose days within the last two months');
  if (from.slice(0, 7) !== to.slice(0, 7)) throw new Refusal(400, 'Enter each month on its own');
  const a = await tx(pool, async db => {
    await lockAccount(db, req.params.id); const a = await account(db, req, s); working(a);
    const clash = (await db.query('SELECT from_day::text AS f, to_day::text AS t FROM public.ad_spend WHERE account_id = $1 AND voided_at IS NULL AND from_day <= $3 AND to_day >= $2 LIMIT 1', [a.id, from, to])).rows[0];
    if (clash) throw new Refusal(409, `Spend is already recorded for ${clash.f === clash.t ? clash.f : `${clash.f} to ${clash.t}`}. Withdraw that entry first.`);
    await db.query('INSERT INTO public.ad_spend (account_id, from_day, to_day, amount, source, recorded_by) VALUES ($1, $2, $3, $4, $5, $6)', [a.id, from, to, amount, source, req.user.id]);
    return a;
  });
  await audit(pool, req, 'ad_spend_recorded', a, a.id, { from, to });
  res.status(201).json(await account(pool, req, s));
}));
router.post('/spend/:id/withdraw', handle(async (req, res, pool) => {
  const why = text(req.body?.note, 500), s = await loadAdSettings(pool); if (!why) throw new Refusal(400, 'Write what was wrong');
  const row = UUID.test(req.params.id) ? (await pool.query('SELECT account_id, from_day::text AS f, to_day::text AS t FROM public.ad_spend WHERE id = $1', [req.params.id])).rows[0] : null; if (!row) throw new Refusal(404, 'Entry not found');
  const a = await account(pool, req, s, row.account_id); working(a);
  if (!(await pool.query('UPDATE public.ad_spend SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1 AND voided_at IS NULL', [req.params.id, req.user.id, why])).rowCount) throw new Refusal(409, 'This entry was already withdrawn');
  await audit(pool, req, 'ad_spend_withdrawn', a, a.id, { from: row.f, to: row.t, why });
  res.json(await account(pool, req, s, a.id));
}));
router.post('/accounts/:id/budget', handle(async (req, res, pool) => {
  need(isStaffRole(req.user.role), 'Operations or leadership records approved budgets');
  const s = await loadAdSettings(pool), b = req.body ?? {}, amount = amountOf(b.amount, 'the budget'), who = text(b.approvedBy, 120), a = await account(pool, req, s); working(a);
  if (!isMonth(b.month)) throw new Refusal(400, 'Choose a month');
  if (!who) throw new Refusal(400, 'Write who approved the budget');
  if (!isDay(b.approvedOn) || b.approvedOn > businessDay()) throw new Refusal(400, 'Enter the day it was approved');
  await pool.query('INSERT INTO public.ad_budgets (account_id, month, amount, approved_by, approved_on, note, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7)', [a.id, `${b.month}-01`, amount, who, b.approvedOn, text(b.note, 500), req.user.id]);
  await audit(pool, req, 'ad_budget_recorded', a, a.id, { month: b.month });
  res.status(201).json(await account(pool, req, s));
}));

// ---- recharge requests ----
const DUP = taken('This ad account already has an open recharge request');
const find = async (db: Db, req: any, s: Settings, id = req.params.id): Promise<{ r: Recharge; a: AdAccount }> => {
  const row = UUID.test(id) ? (await db.query('SELECT account_id FROM public.ad_recharges WHERE id = $1', [id])).rows[0] : null, a = row && (await loadAccounts(db, req.user, s, row.account_id))[0], r = a && (await loadRecharges(db, req.user, [a.id], id))[0];
  if (!r) throw new Refusal(404, 'Recharge request not found');
  return { r, a };
};
const full = async (pool: Pool, req: any, s: Settings, id = req.params.id) => { const { r, a } = await find(pool, req, s, id); return { ...r, account: a, rights: rechargeRights(req.user, r, s), history: await history(pool, 'recharge_id', r.id), files: await evidence(pool, 'recharge_id', r.id) }; };
/** One step: locks the request, checks the version the person saw, and writes the change with its history. */
async function step(pool: Pool, req: any, right: keyof ReturnType<typeof rechargeRights>, no: string, kind: string, work: (db: Db, r: Recharge, a: AdAccount) => Promise<{ set: Record<string, any>; note?: string | null; changes?: object | null }>) {
  const s = await loadAdSettings(pool);
  const out = await tx(pool, async db => {
    if (UUID.test(req.params.id)) await db.query('SELECT 1 FROM public.ad_recharges WHERE id = $1 FOR UPDATE', [req.params.id]);
    const { r, a } = await find(db, req, s); if (Number(req.body?.version) !== r.version) throw new Refusal(409, CHANGED);
    if (!rechargeRights(req.user, r, s)[right]) throw new Refusal(403, no);
    const { set, note = null, changes = null } = await work(db, r, a), cols = Object.keys(set);
    await db.query(`UPDATE public.ad_recharges SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = now() WHERE id = $1`, [r.id, ...Object.values(set)]).catch(DUP);
    await event(db, 'recharge_id', r.id, r.version + 1, kind, req.user.id, note, changes);
    return { r, a, set, note };
  });
  await audit(pool, req, `ad_recharge_${kind}`, out.a, out.r.id, { number: out.r.number, note: out.note }, 'Ad recharge');
  return { ...out, s };
}
const say = (pool: Pool, req: any, to: (string | null | undefined)[], message: string) => notify(pool, { to: to.filter(Boolean) as string[], actorId: req.user.id, type: 'status_change', message: message.slice(0, 500) });
const title = (r: { number: number; amount: number; currency: string }, a: AdAccount) => `recharge ${r.number} (${label(a)}, ${money(r.amount, r.currency)})`;
const payers = async (pool: Pool, like: string | null) => { const cx = await Cx.open(pool), fin = cx.who(like, p => p.department === 'finance'); return fin.length ? fin : cx.leaders(like); };
const read = (b: any) => {
  const reason = text(b.reason, 1000), by = b.neededBy || null;
  if (!reason) throw new Refusal(400, 'Write why the account needs money');
  if (by && (!isDay(by) || by < businessDay())) throw new Refusal(400, 'Choose today or a later day');
  return { amount: amountOf(b.amount, 'the recharge'), reason, needed_by: by };
};
const contextOf = (a: AdAccount) => ({ balance: a.check && { amount: a.check.amount, seenAt: a.check.seenAt, source: a.check.source }, billingMode: a.billingMode, left: a.estimate.left, days: a.estimate.days, perDay: a.estimate.perDay, why: a.estimate.why, budget: a.budget?.amount ?? null, spent: a.spent?.amount ?? null });

router.post('/recharges', handle(async (req, res, pool) => {
  const s = await loadAdSettings(pool), b = req.body ?? {}, key = b.key || null, f = read(b);
  if (key && !UUID.test(key)) throw new Refusal(400, 'Please open the form again');
  const id = await tx(pool, async db => {
    await lockAccount(db, b.accountId); const a = await account(db, req, s, b.accountId); working(a);
    const again = key && (await db.query('SELECT id, requested_by FROM public.ad_recharges WHERE request_key = $1', [key])).rows[0];
    if (again) { if (again.requested_by !== req.user.id) throw new Refusal(409, 'Please open the form again'); return again.id as string; }
    const id = (await db.query('INSERT INTO public.ad_recharges (account_id, request_key, amount, currency, reason, needed_by, requested_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [a.id, key, f.amount, a.currency, f.reason, f.needed_by, req.user.id])).rows[0].id;
    await event(db, 'recharge_id', id, 1, 'drafted', req.user.id, null, { amount: f.amount });
    return id as string;
  });
  res.status(201).json(await full(pool, req, s, id));
}));
router.get('/recharges/:id', handle(async (req, res, pool) => res.json(await full(pool, req, await loadAdSettings(pool)))));
router.patch('/recharges/:id', handle(async (req, res, pool) => {
  const f = read(req.body ?? {}), o = await step(pool, req, 'edit', 'Only the person who asked can change it, before it is approved', 'edited', async (_db, r) => ({ set: f, changes: { amount: { from: r.amount, to: f.amount } } }));
  res.json(await full(pool, req, o.s));
}));
router.post('/recharges/:id/submit', handle(async (req, res, pool) => {
  const { r, a, s } = await step(pool, req, 'submit', 'Only the person who asked sends it', 'submitted', async (_db, r, a) => {
    if (a.closedAt) throw new Refusal(409, 'This ad account is closed');
    if (a.open && a.open.id !== r.id) throw new Refusal(409, `Recharge ${a.open.number} for this account is still open`);
    return { set: { status: 'submitted', submitted_at: new Date(), context: JSON.stringify(contextOf(a)), decided_by: null, decided_at: null, decision_note: null }, changes: contextOf(a) };
  });
  const cx = await Cx.open(pool), to = cx.who(req.user.id, p => approvesRecharge(p as any, s), [req.user.id]);
  await say(pool, req, to, `${own(req).name} asks for approval: ${title(r, a)}${r.neededBy ? `, needed by ${r.neededBy}` : ''}`);
  res.json(await full(pool, req, s));
}));
router.post('/recharges/:id/take-back', handle(async (req, res, pool) => {
  const o = await step(pool, req, 'takeBack', 'Only the person who asked can take it back, while it waits', 'taken_back', async () => ({ set: { status: 'draft', submitted_at: null } }));
  res.json(await full(pool, req, o.s));
}));
router.post('/recharges/:id/decision', handle(async (req, res, pool) => {
  const act = req.body?.action, note = text(req.body?.note, 1000), to = ({ approve: 'approved', corrections: 'returned', reject: 'rejected' } as Record<string, string>)[act];
  if (!to) throw new Refusal(400, 'Choose approve, ask for changes or reject');
  if (to !== 'approved' && !note) throw new Refusal(400, to === 'returned' ? 'Write what has to change' : 'Write why it is rejected');
  const { r, a, s } = await step(pool, req, 'decide', 'Somebody else who approves recharges has to decide this', to, async () => ({ set: { status: to, decided_by: req.user.id, decided_at: new Date(), decision_note: note }, note }));
  await say(pool, req, [r.requestedById], `Your ${title(r, a)} was ${{ approved: 'approved. It is not paid yet', returned: 'sent back', rejected: 'rejected' }[to]}${note ? `: ${note}` : ''}`);
  if (to === 'approved') await say(pool, req, (await payers(pool, r.requestedById)).filter(x => x !== r.requestedById), `Approved and waiting for payment: ${title(r, a)}`);
  res.json(await full(pool, req, s));
}));
router.post('/recharges/:id/pay', handle(async (req, res, pool) => {
  const b = req.body ?? {}, amount = amountOf(b.amount, 'the amount paid'), ref = text(b.reference, 120), day = b.paidOn;
  if (!ref) throw new Refusal(400, 'Enter the payment reference');
  if (!isDay(day) || day > businessDay() || day < addDays(businessDay(), -60)) throw new Refusal(400, 'Enter the day of the payment');
  const { r, a, s } = await step(pool, req, 'pay', 'Finance or leadership records a payment, after the approval', 'paid', async (db, r) => {
    if (amount > r.amount) throw new Refusal(409, `Only ${money(r.amount, r.currency)} was approved. Ask for a new approval for more.`);
    if ((await db.query(`SELECT 1 FROM public.ad_recharges WHERE id <> $1 AND lower(payment_ref) = lower($2) AND status IN ('paid', 'completed')`, [r.id, ref])).rowCount) throw new Refusal(409, 'This payment reference already belongs to another recharge');
    return { set: { status: 'paid', paid_amount: amount, paid_on: day, payment_ref: ref, paid_by: req.user.id, paid_at: new Date(), failure_note: null, failed_at: null }, note: text(b.note, 500), changes: { amount, paidOn: day, reference: ref } };
  });
  await say(pool, req, [r.requestedById], `Paid, please check the balance on the platform: ${title(r, a)}`);
  res.json(await full(pool, req, s));
}));
router.post('/recharges/:id/fail', handle(async (req, res, pool) => {
  const note = text(req.body?.note, 1000); if (!note) throw new Refusal(400, 'Write what went wrong');
  const { r, a, s } = await step(pool, req, 'fail', 'Finance or leadership records this', 'payment_failed', async () => ({ set: { status: 'failed', failure_note: note, failed_at: new Date() }, note }));
  await say(pool, req, [r.requestedById], `The payment failed: ${title(r, a)}: ${note}`);
  res.json(await full(pool, req, s));
}));
router.post('/recharges/:id/confirm', handle(async (req, res, pool) => {
  const b = req.body ?? {}, note = text(b.note, 500);
  const { r, a, s } = await step(pool, req, 'confirm', 'The people who run the campaigns confirm the balance, after the payment', 'balance_confirmed', async (db, r, a) => {
    await lockAccount(db, a.id);
    const amount = amountOf(b.amount, 'the balance', { zero: true, minus: true }), rose = !a.check || a.check.source === 'imported' || (a.billingMode === 'postpaid' ? amount < a.check.amount : amount > a.check.amount);
    if (!rose && !note) throw new Refusal(409, 'This balance does not show the payment. Write a note that explains it, or record the payment as failed.');
    if (businessDay(seenOf(b.seenAt)) < r.paidOn!) throw new Refusal(400, 'The balance has to be seen after the payment');
    const check = await insertCheck(db, a, req.user.id, b);
    return { set: { status: 'completed', confirmed_by: req.user.id, confirmed_at: new Date(), balance_check_id: check }, note, changes: { balance: amount } };
  });
  await say(pool, req, [r.requestedById, ...(await payers(pool, r.requestedById))], `The money has arrived: ${title(r, a)}`);
  res.json(await full(pool, req, s));
}));
router.post('/recharges/:id/cancel', handle(async (req, res, pool) => {
  const note = text(req.body?.note, 1000); if (!note) throw new Refusal(400, 'Write why it is cancelled');
  const { r, a, s } = await step(pool, req, 'cancel', 'A paid request cannot be cancelled. The person who asked, operations or leadership can cancel before that.', 'cancelled', async () => ({ set: { status: 'cancelled' }, note }));
  await say(pool, req, [r.requestedById, ...(r.status === 'approved' ? await payers(pool, r.requestedById) : [])], `Cancelled: ${title(r, a)}: ${note}`);
  res.json(await full(pool, req, s));
}));
router.post('/recharges/:id/evidence', uploadOne('file'), handle(async (req, res, pool) => {
  const s = await loadAdSettings(pool), e = readEvidence(req); text(e.label, 200);
  const { r, a } = await tx(pool, async db => {
    const { r, a } = await find(db, req, s); need(rechargeRights(req.user, r, s).evidence, 'You cannot add a document to this request');
    await addEvidence(db, 'recharge_id', r.id, e, req.user.id); await event(db, 'recharge_id', r.id, r.version, 'evidence_added', req.user.id, e.label);
    return { r, a };
  });
  await audit(pool, req, 'ad_recharge_evidence', a, r.id, { label: e.label }, 'Ad recharge');
  res.status(201).json(await full(pool, req, s));
}));
router.get('/recharges/:id/evidence/:evidenceId', handle(async (req, res, pool) => { const { r } = await find(pool, req, await loadAdSettings(pool)); await sendEvidence(pool, res, 'recharge_id', r.id, req.params.evidenceId); }));
export default router;
