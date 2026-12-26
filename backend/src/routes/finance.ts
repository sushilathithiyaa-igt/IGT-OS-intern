import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { canSeeFinance, isLeadershipRole } from '../lib/access';
import { Cx } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { addDays, businessDay, isDay, isMonth } from '../lib/businessDate';
import { CHECKS, collections, FinSettings, Invoice, isAccountant, loadFinSettings, loadInvoices, loadPreparations, loadProfiles, loadReceipts, open, Preparation, Receipt, round, toBill } from '../lib/finance';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { ledgerConnection, refresh } from '../lib/ledger';
import { amountOf, moneyText as text } from '../lib/moneyText';
import { notify } from '../lib/notify';
import { CHANGED, event, history, taken, UUID } from '../lib/registers';
import { sweepSoon } from '../lib/reminders';

// Invoices as they stand in Zoho, preparing the next ones, and matching money that arrived. IGT OS issues no invoice, sends no reminder to a client, posts nothing to Zoho and pays nobody.
const router = Router();
router.use(requireAuth, VIEW_ONLY, (req: any, res: any, next: any) => (canSeeFinance(req.user) ? next() : res.status(403).json({ error: 'Company money is open to leadership and Finance only' })));

const need = (yes: boolean, message: string) => { if (!yes) throw new Refusal(403, message); };
const fixtures = (req: any) => req.user.demoGroup === 'fixture';
const audit = (pool: Pool, req: any, action: string, ref: string, id: string, client: string | null = null, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Finance', entityRef: ref, entityId: id, clientName: client ?? undefined, meta });
const client = async (db: Db, req: any, id: unknown): Promise<{ id: string; name: string }> => {
  const c = typeof id === 'string' && UUID.test(id) ? (await db.query('SELECT id, name FROM public.clients WHERE id = $1 AND archived_at IS NULL AND ($2::boolean OR NOT COALESCE(is_test_fixture, false))', [id, fixtures(req)])).rows[0] : null;
  if (!c) throw new Refusal(400, 'Choose a client'); return c;
};
const ACCOUNTANT = 'Finance confirms this';

router.get('/', handle(async (req, res, pool) => {
  sweepSoon(pool);
  const u = req.user, s = await loadFinSettings(pool), [invoices, profiles, preparations, ledger] = await Promise.all([loadInvoices(pool, s, fixtures(req)), loadProfiles(pool, fixtures(req)), loadPreparations(pool, u, s), ledgerConnection(pool, s.staleDays)]);
  res.json({ today: businessDay(), settings: s, ledger, collections: collections(invoices), invoices, profiles, preparations, toBill: toBill(profiles, preparations, invoices), receipts: await loadReceipts(pool, u, invoices), rights: { accountant: isAccountant(u, s), settings: isLeadershipRole(u.role) } });
}));
router.put('/settings', handle(async (req, res, pool) => {
  need(isLeadershipRole(req.user.role), 'Leadership decides these rules'); const b = req.body ?? {}, days = Number(b.staleDays);
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new Refusal(400, 'Enter 1 to 60 days'); if (!['finance', 'leadership'].includes(b.accountants)) throw new Refusal(400, 'Choose who confirms payments');
  const before = await loadFinSettings(pool); await pool.query('UPDATE public.finance_settings SET stale_days = $1, accountants = $2, confirmed_by = $3, confirmed_at = now()', [days, b.accountants, req.user.id]);
  await audit(pool, req, 'finance_rules_confirmed', 'Rules', 'settings', null, { before, staleDays: days, accountants: b.accountants }); res.json(await loadFinSettings(pool));
}));
router.post('/ledger/refresh', handle(async (req, res, pool) => {
  const s = await loadFinSettings(pool), c = await ledgerConnection(pool, s.staleDays); if (!c.mode) throw new Refusal(409, 'Zoho is not connected. Check invoices by hand until it is.');
  const r = await refresh(pool, req.user.id); if (r.busy) throw new Refusal(409, 'Somebody is already reading Zoho. Try again in a minute.');
  await audit(pool, req, 'ledger_read', 'Zoho', 'zoho', null, { mode: r.run.mode, ok: r.run.ok, seen: r.run.seen, changed: r.run.changed, problems: r.run.problems.length }); res.json(await ledgerConnection(pool, s.staleDays));
}));
const csv = (v: unknown) => { const t = v === null || v === undefined ? '' : String(v); return `"${(typeof v === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; }; // a cell never starts a formula
router.get('/export', handle(async (req, res, pool) => {
  const s = await loadFinSettings(pool), rows = await loadInvoices(pool, s, fixtures(req)), trust = { checked: 'checked', old: 'too old', none: 'not checked' };
  await audit(pool, req, 'invoices_exported', 'Invoices', 'export', null, { rows: rows.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="invoices-${businessDay()}.csv"`); res.setHeader('Cache-Control', 'no-store');
  res.send(`\uFEFF${[['Invoice', 'Client', 'State', 'Issued', 'Due', 'Total', 'Paid in Zoho', 'Credited', 'Still owed', 'Source', 'Check', 'Checked at'], ...rows.map(i => [i.number, i.clientName, i.state, i.issuedOn, i.dueOn, i.total, i.paid, i.credited, i.balance, i.source, trust[i.trust], i.checkedAt ? new Date(i.checkedAt).toISOString() : ''])].map(r => r.map(csv).join(',')).join('\r\n')}\r\n`);
}));

// ---- an invoice somebody looked up in Zoho by hand ----
const readInvoice = (b: any) => {
  const number = text(b.number, 60), status = b.status as string, total = amountOf(b.total, 'the total'), paid = amountOf(b.paid || 0, 'the paid amount', { zero: true }), credited = amountOf(b.credited || 0, 'the credited amount', { zero: true });
  if (!number) throw new Refusal(400, 'Enter the invoice number as it is in Zoho'); if (!['draft', 'pending', 'paid', 'cancelled'].includes(status)) throw new Refusal(400, 'Choose the status Zoho shows');
  if (!isDay(b.issuedOn) || (b.dueOn && (!isDay(b.dueOn) || b.dueOn < b.issuedOn))) throw new Refusal(400, 'Enter the invoice date, and a due date that is not earlier');
  if (paid + credited > total + 0.001) throw new Refusal(400, 'Paid and credited are more than the total');
  if (status === 'paid' && paid + credited < total - 0.001) throw new Refusal(400, 'Zoho shows an invoice as paid only when the whole amount is there'); if (status === 'pending' && paid + credited >= total) throw new Refusal(400, 'The whole amount is there, so Zoho shows it as paid');
  return { number, status, total, paid, credited, issuedOn: b.issuedOn as string, dueOn: (b.dueOn || null) as string | null };
};
async function record(db: Db, by: string, clientId: string, f: ReturnType<typeof readInvoice>, prep: string | null = null) {
  const o = (await db.query('SELECT id, client_id, source, preparation_id FROM public.invoices WHERE invoice_number = $1 FOR UPDATE', [f.number])).rows[0];
  if (o && o.client_id !== clientId) throw new Refusal(409, 'This invoice number is recorded for a different client'); if (o?.preparation_id && prep && o.preparation_id !== prep) throw new Refusal(409, 'This invoice belongs to another preparation');
  if (o && ['zoho', 'demo'].includes(o.source)) { if (!prep) throw new Refusal(409, 'This invoice is read from Zoho. Change it there.'); await db.query('UPDATE public.invoices SET preparation_id = $2 WHERE id = $1', [o.id, prep]); return o.id as string; }
  const v = [f.number, clientId, Math.round(f.total), f.status, f.issuedOn, f.dueOn, f.total, f.paid, f.credited, by, prep];
  return (await db.query(`INSERT INTO public.invoices (invoice_number, client_id, amount_inr, status, issue_date, due_date, total, paid, credited, checked_by, preparation_id, source, checked_at) VALUES ($1, $2, $3, $4::invoice_status, $5, $6, $7, $8, $9, $10, $11, 'manual', now())
    ON CONFLICT (invoice_number) DO UPDATE SET amount_inr = excluded.amount_inr, status = excluded.status, issue_date = excluded.issue_date, due_date = excluded.due_date, total = excluded.total, paid = excluded.paid, credited = excluded.credited, checked_by = excluded.checked_by, preparation_id = COALESCE(excluded.preparation_id, invoices.preparation_id), source = 'manual', checked_at = now() RETURNING id`, v)).rows[0].id as string;
}
router.post('/invoices', handle(async (req, res, pool) => {
  const f = readInvoice(req.body ?? {}), { id, c } = await tx(pool, async db => { const c = await client(db, req, req.body?.clientId); return { c, id: await record(db, req.user.id, c.id, f) }; });
  await audit(pool, req, 'invoice_checked', f.number, id, c.name, { status: f.status, total: f.total, paid: f.paid, credited: f.credited }); res.status(201).json((await loadInvoices(pool, await loadFinSettings(pool), fixtures(req), undefined, id))[0]);
}));

// ---- billing details ----
router.put('/profiles/:clientId', handle(async (req, res, pool) => {
  const b = req.body ?? {}, c = await client(pool, req, req.params.clientId), legal = text(b.legalName, 200), gst = String(b.gstin || '').trim().toUpperCase() || null, day = b.billDay ? Number(b.billDay) : null, terms = Number(b.termsDays ?? 15);
  if (!legal) throw new Refusal(400, 'Enter the legal name'); if (gst && !/^\d{2}[A-Z]{5}\d{4}[A-Z][\dA-Z]Z[\dA-Z]$/.test(gst)) throw new Refusal(400, 'This GST number is not complete');
  if (!['monthly', 'project'].includes(b.cycle)) throw new Refusal(400, 'Choose how often we bill'); if (!['client_pays', 'billed_apart', 'none'].includes(b.adCosts)) throw new Refusal(400, 'Choose who pays for advertising');
  if (b.cycle === 'monthly' && (!day || !Number.isInteger(day) || day < 1 || day > 28)) throw new Refusal(400, 'Choose a billing day from 1 to 28'); if (!Number.isInteger(terms) || terms < 0 || terms > 120) throw new Refusal(400, 'Enter 0 to 120 days to pay');
  const v = [c.id, legal, gst, text(b.ledgerCustomerId, 60), b.cycle, b.fee ? amountOf(b.fee, 'the fee') : null, text(b.scope, 500), b.adCosts, day, terms, req.user.id];
  const r = await pool.query(`INSERT INTO public.billing_profiles AS p (client_id, legal_name, gstin, ledger_customer_id, cycle, fee, scope, ad_costs, bill_day, terms_days, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    ON CONFLICT (client_id) DO UPDATE SET legal_name = $2, gstin = $3, ledger_customer_id = $4, cycle = $5, fee = $6, scope = $7, ad_costs = $8, bill_day = $9, terms_days = $10, updated_by = $11, updated_at = now(), version = p.version + 1 WHERE p.version = $12 RETURNING version`, [...v, Number(b.version ?? 0)]).catch(taken('This Zoho customer is already linked to another client'));
  if (!r.rowCount) throw new Refusal(409, CHANGED); await audit(pool, req, 'billing_details_saved', c.name, c.id, c.name, { cycle: b.cycle, adCosts: b.adCosts }); res.json((await loadProfiles(pool, fixtures(req))).find(p => p.clientId === c.id));
}));

// ---- preparing an invoice ----
const readPrep = (b: any) => {
  const title = text(b.title, 120), f = { title, fee: amountOf(b.fee || 0, 'the fee', { zero: true }), ad_costs: amountOf(b.adCosts || 0, 'the advertising costs', { zero: true }), advance: amountOf(b.advance || 0, 'the advance', { zero: true }), note: text(b.note, 1000) };
  if (!title) throw new Refusal(400, 'Write what the invoice is for'); if (f.fee + f.ad_costs <= 0) throw new Refusal(400, 'Enter a fee or advertising costs'); if (f.advance > f.fee + f.ad_costs) throw new Refusal(400, 'The advance is more than the invoice'); return f;
};
const prepDup = taken('An invoice for this client, month and purpose is already being prepared');
const prep = async (db: Db, req: any, s: FinSettings, id = req.params.id): Promise<Preparation> => { const p = UUID.test(id) ? (await loadPreparations(db, req.user, s, id))[0] : null; if (!p) throw new Refusal(404, 'Preparation not found'); return p; };
const fullPrep = async (pool: Pool, req: any, s: FinSettings, id = req.params.id) => ({ ...(await prep(pool, req, s, id)), history: await history(pool, 'preparation_id', id) });
async function prepStep(pool: Pool, req: any, right: keyof Preparation['rights'], no: string, kind: string, work: (db: Db, p: Preparation, s: FinSettings) => Promise<{ set: Record<string, any>; note?: string | null; changes?: object | null }>) {
  const s = await loadFinSettings(pool), p = await tx(pool, async db => {
    if (UUID.test(req.params.id)) await db.query('SELECT 1 FROM public.invoice_preparations WHERE id = $1 FOR UPDATE', [req.params.id]);
    const p = await prep(db, req, s); if (Number(req.body?.version) !== p.version) throw new Refusal(409, CHANGED); if (!p.rights[right]) throw new Refusal(403, no);
    const { set, note = null, changes = null } = await work(db, p, s), cols = Object.keys(set);
    await db.query(`UPDATE public.invoice_preparations SET ${cols.map((c, i) => `${c} = $${i + 2}, `).join('')}version = version + 1, updated_at = now() WHERE id = $1`, [p.id, ...Object.values(set)]).catch(prepDup);
    await event(db, 'preparation_id', p.id, p.version + 1, kind, req.user.id, note, changes); return p;
  });
  await audit(pool, req, `invoice_preparation_${kind}`, `Preparation ${p.number}`, p.id, p.clientName, { month: p.month }); return { p, s };
}
const say = (pool: Pool, req: any, to: (string | null)[], message: string) => notify(pool, { to: to.filter(Boolean) as string[], actorId: req.user.id, type: 'status_change', message: message.slice(0, 500) });
router.post('/preparations', handle(async (req, res, pool) => {
  const b = req.body ?? {}, f = readPrep(b), s = await loadFinSettings(pool), c = await client(pool, req, b.clientId), last = addDays(businessDay(), 62).slice(0, 7); if (!isMonth(b.month) || b.month > last) throw new Refusal(400, 'Choose a month, at most two ahead');
  const profile = (await loadProfiles(pool, fixtures(req))).find(p => p.clientId === c.id); if (!profile) throw new Refusal(409, `Enter the billing details of ${c.name} first`);
  const id = await tx(pool, async db => { const id = (await db.query('INSERT INTO public.invoice_preparations (client_id, month, title, legal_name, fee, ad_costs, advance, note, prepared_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id', [c.id, `${b.month}-01`, f.title, profile.legalName, f.fee, f.ad_costs, f.advance, f.note, req.user.id]).catch(prepDup)).rows[0].id; await event(db, 'preparation_id', id, 1, 'drafted', req.user.id); return id as string; });
  await audit(pool, req, 'invoice_preparation_drafted', f.title!, id, c.name, { month: b.month }); res.status(201).json(await fullPrep(pool, req, s, id));
}));
router.get('/preparations/:id', handle(async (req, res, pool) => res.json(await fullPrep(pool, req, await loadFinSettings(pool)))));
// changed amounts have to be checked again
router.patch('/preparations/:id', handle(async (req, res, pool) => { const f = readPrep(req.body ?? {}), { s } = await prepStep(pool, req, 'edit', 'This can be changed only before it is sent for approval', 'edited', async (_db, p) => ({ set: { ...f, checks: '{}' }, changes: { fee: { from: p.fee, to: f.fee }, ad_costs: { from: p.adCosts, to: f.ad_costs } } })); res.json(await fullPrep(pool, req, s)); }));
router.post('/preparations/:id/check', handle(async (req, res, pool) => {
  const k = req.body?.check, on = req.body?.done === true; if (!CHECKS.includes(k)) throw new Refusal(400, 'Choose a check');
  const { s } = await prepStep(pool, req, 'check', 'This invoice is finished', on ? 'checked' : 'unchecked', async (_db, p) => {
    if (k === 'tax' && !p.rights.tax) throw new Refusal(403, 'Finance checks the tax'); if (!on && ['submitted', 'approved'].includes(p.status) && !['tax', 'send'].includes(k)) throw new Refusal(409, 'This was approved or waits for approval. Take it back first.');
    const checks = { ...p.checks }; if (on) checks[k] = { by: req.user.id, name: own(req).name, at: new Date().toISOString() }; else delete checks[k]; return { set: { checks: JSON.stringify(checks) }, note: k };
  }); res.json(await fullPrep(pool, req, s));
}));
router.post('/preparations/:id/submit', handle(async (req, res, pool) => {
  const { p, s } = await prepStep(pool, req, 'submit', 'Finish the first four checks first', 'submitted', async () => ({ set: { status: 'submitted', submitted_at: new Date(), prepared_by: req.user.id, decided_by: null, decided_at: null, decision_note: null } })), cx = await Cx.open(pool);
  await say(pool, req, cx.leaders(req.user.id, [req.user.id]), `${own(req).name} asks for approval of an invoice for ${p.clientName}, ${p.month}`); res.json(await fullPrep(pool, req, s));
}));
router.post('/preparations/:id/take-back', handle(async (req, res, pool) => { const { s } = await prepStep(pool, req, 'takeBack', 'Only the person who sent it can take it back', 'taken_back', async () => ({ set: { status: 'draft', submitted_at: null } })); res.json(await fullPrep(pool, req, s)); }));
router.post('/preparations/:id/decision', handle(async (req, res, pool) => {
  const act = req.body?.action, note = text(req.body?.note, 1000), to = ({ approve: 'approved', corrections: 'returned', reject: 'cancelled' } as Record<string, string>)[act]; if (!to) throw new Refusal(400, 'Choose approve, ask for changes or reject'); if (to !== 'approved' && !note) throw new Refusal(400, 'Write why');
  const { p, s } = await prepStep(pool, req, 'decide', 'Somebody else in leadership has to decide this', act === 'reject' ? 'rejected' : to, async () => ({ set: { status: to, decided_by: req.user.id, decided_at: new Date(), decision_note: note }, note }));
  await say(pool, req, [p.preparedById], `The invoice for ${p.clientName}, ${p.month}, was ${{ approved: 'approved. Create it in Zoho and write its number here', returned: 'sent back', cancelled: 'rejected' }[to]}${note ? `: ${note}` : ''}`); res.json(await fullPrep(pool, req, s));
}));
router.post('/preparations/:id/issued', handle(async (req, res, pool) => {
  const f = readInvoice({ ...req.body, status: 'pending', paid: 0, credited: 0 }); let id = '';
  const { p, s } = await prepStep(pool, req, 'issue', 'It has to be approved, with every check done', 'issued', async (db, p) => { id = await record(db, req.user.id, p.clientId, f, p.id); return { set: { status: 'issued' }, note: f.number }; });
  await audit(pool, req, 'invoice_checked', f.number!, id, p.clientName, { total: f.total, preparation: p.number }); res.json(await fullPrep(pool, req, s));
}));
router.post('/preparations/:id/cancel', handle(async (req, res, pool) => { const note = text(req.body?.note, 1000); if (!note) throw new Refusal(400, 'Write why'); const { s } = await prepStep(pool, req, 'cancel', 'This can no longer be cancelled here', 'cancelled', async () => ({ set: { status: 'cancelled' }, note })); res.json(await fullPrep(pool, req, s)); }));

// ---- money that arrived ----
const receipt = async (db: Db, req: any, invoices: Invoice[], id = req.params.id): Promise<Receipt> => { const r = UUID.test(id) ? (await loadReceipts(db, req.user, invoices, id))[0] : null; if (!r) throw new Refusal(404, 'Payment not found'); return r; };
const fullReceipt = async (pool: Pool, req: any, id = req.params.id) => ({ ...(await receipt(pool, req, await loadInvoices(pool, await loadFinSettings(pool), fixtures(req)), id)), history: await history(pool, 'receipt_id', id) });
async function receiptStep(pool: Pool, req: any, kind: string, work: (db: Db, r: Receipt, s: FinSettings) => Promise<{ set?: Record<string, any>; note?: string | null; changes?: object | null }>) {
  const s = await loadFinSettings(pool); need(isAccountant(req.user, s), ACCOUNTANT);
  const r = await tx(pool, async db => {
    if (UUID.test(req.params.id)) await db.query('SELECT 1 FROM public.payment_receipts WHERE id = $1 FOR UPDATE', [req.params.id]);
    const r = await receipt(db, req, []); if (Number(req.body?.version) !== r.version) throw new Refusal(409, CHANGED);
    const { set = {}, note = null, changes = null } = await work(db, r, s), cols = Object.keys(set); await db.query(`UPDATE public.payment_receipts SET ${cols.map((c, i) => `${c} = $${i + 2}, `).join('')}version = version + 1 WHERE id = $1`, [r.id, ...Object.values(set)]); await event(db, 'receipt_id', r.id, r.version + 1, kind, req.user.id, note, changes); return r;
  });
  await audit(pool, req, `payment_${kind}`, `Payment ${r.number}`, r.id, r.clientName); return fullReceipt(pool, req);
}
router.post('/receipts', handle(async (req, res, pool) => {
  const b = req.body ?? {}, payer = text(b.payer, 160), ref = text(b.reference, 120), key = (ref ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ''), amount = amountOf(b.amount, 'the amount'), c = b.clientId ? await client(pool, req, b.clientId) : null;
  if (!payer) throw new Refusal(400, 'Write who paid'); if (key.length < 4) throw new Refusal(400, 'Enter the payment reference of the bank'); if (!isDay(b.receivedOn) || b.receivedOn > businessDay() || b.receivedOn < addDays(businessDay(), -400)) throw new Refusal(400, 'Enter the day the money arrived');
  const id = await tx(pool, async db => { const id = (await db.query('INSERT INTO public.payment_receipts (received_on, amount, payer, reference, reference_key, client_id, note, demo_group, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id', [b.receivedOn, amount, payer, ref, key, c?.id ?? null, text(b.note, 500), req.user.demoGroup ?? null, req.user.id]).catch(taken('A payment with this reference is already recorded'))).rows[0].id; await event(db, 'receipt_id', id, 1, 'recorded', req.user.id); return id as string; });
  await audit(pool, req, 'payment_recorded', ref!, id, c?.name ?? null); res.status(201).json(await fullReceipt(pool, req, id));
}));
router.get('/receipts/:id', handle(async (req, res, pool) => res.json(await fullReceipt(pool, req))));
router.post('/receipts/:id/match', handle(async (req, res, pool) => {
  const amount = amountOf(req.body?.amount, 'the amount'), invoiceId = req.body?.invoiceId; if (!UUID.test(invoiceId)) throw new Refusal(400, 'Choose an invoice');
  res.json(await receiptStep(pool, req, 'matched', async (db, r, s) => {
    if (r.closedAs) throw new Refusal(409, 'This payment is settled without an invoice. Open it again first.'); await db.query('SELECT 1 FROM public.invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
    const i = (await loadInvoices(db, s, fixtures(req), undefined, invoiceId))[0]; if (!i) throw new Refusal(400, 'Choose an invoice'); if (r.clientId && r.clientId !== i.clientId) throw new Refusal(409, `This payment belongs to ${r.clientName}, the invoice to ${i.clientName}`);
    if (i.trust === 'none') throw new Refusal(409, 'Check this invoice in Zoho first'); if (r.matches.some(m => m.invoiceId === i.id)) throw new Refusal(409, 'They are already matched. Undo that match to change the amount.');
    if (amount > r.rest + 0.001) throw new Refusal(409, `Only ${r.rest} of this payment is left`); if (amount > open(i) + 0.001) throw new Refusal(409, `Only ${open(i)} of this invoice is open. Match that part and keep the rest for another invoice or as an advance.`);
    await db.query('INSERT INTO public.payment_matches (receipt_id, invoice_id, amount, confirmed_by) VALUES ($1, $2, $3, $4)', [r.id, i.id, round(amount), req.user.id]); return { set: r.clientId ? {} : { client_id: i.clientId }, note: i.number, changes: { amount } };
  }));
}));
router.post('/receipts/:id/undo', handle(async (req, res, pool) => {
  const note = text(req.body?.note, 500), m = req.body?.matchId; if (!note) throw new Refusal(400, 'Write what was wrong');
  res.json(await receiptStep(pool, req, 'unmatched', async (db, r) => { const x = r.matches.find(k => k.id === m); if (!x) throw new Refusal(404, 'Match not found'); await db.query('UPDATE public.payment_matches SET undone_at = now(), undone_by = $2, undo_reason = $3 WHERE id = $1', [m, req.user.id, note]); return { note: `${x.number}: ${note}` }; }));
}));
router.post('/receipts/:id/close', handle(async (req, res, pool) => {
  const as = req.body?.as, note = text(req.body?.note, 500); if (!['advance', 'not_income', 'duplicate'].includes(as)) throw new Refusal(400, 'Choose what this payment is'); if (!note) throw new Refusal(400, 'Write why');
  res.json(await receiptStep(pool, req, 'settled', async (_db, r) => { if (r.closedAs) throw new Refusal(409, 'This is already settled'); if (as !== 'advance' && r.matched > 0) throw new Refusal(409, 'Part of it is matched to an invoice. Undo that first.'); if (r.rest <= 0) throw new Refusal(409, 'All of it is matched'); return { set: { closed_as: as, close_note: note }, note }; }));
}));
router.post('/receipts/:id/reopen', handle(async (req, res, pool) => res.json(await receiptStep(pool, req, 'reopened', async (_db, r) => { if (!r.closedAs) throw new Refusal(409, 'This payment is open'); return { set: { closed_as: null, close_note: null } }; }))));
export default router;
