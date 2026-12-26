import { Router } from 'express';
import { requireAccess, requireAuth } from '../middleware/auth';
import { canSeeFinance } from '../lib/access';
import { canAccessClient } from '../lib/clientAccess';
import { logAudit } from '../lib/auditLog';
import { notify } from '../lib/notify';
import { businessDay, isDay } from '../lib/businessDate';
import { clip, handle, own, Refusal, VIEW_ONLY } from '../lib/hrPeople';
import { checkedFile, sendFile, uploadOne } from './hr';

// Expense claims. An employee sees their own; the people who already see company money (Finance, CEO, administrators) see and decide all others.
// "Reimbursed" records that Finance paid it elsewhere: IGT OS moves no money.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const CATEGORIES = ['travel', 'meals', 'office', 'software', 'client', 'training', 'other'];
const LIST = `SELECT e.id, e.user_id AS "userId", u.name, e.amount_inr::float AS amount, e.category, e.spent_on AS "spentOn", e.purpose, e.client_id AS "clientId", c.name AS "clientName", e.receipt_ref AS "receiptRef", e.receipt_name AS "receiptName", e.status, e.decision_note AS "decisionNote",
    d.name AS "decidedByName", e.decided_at AS "decidedAt", e.reimbursed_at AS "reimbursedAt", e.reimbursement_ref AS "reimbursementRef", e.created_at AS "createdAt"
  FROM public.expense_claims e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.users d ON d.id = e.decided_by LEFT JOIN public.clients c ON c.id = e.client_id`;
const group = (req: any) => req.user.demoGroup ?? null;

router.get('/', handle(async (req, res, pool) => {
  const decides = canSeeFinance(req.user);
  const rows = (await pool.query(`${LIST} WHERE e.user_id = $1 OR ($2 AND u.demo_group IS NOT DISTINCT FROM $3::text) ORDER BY (e.status = 'pending') DESC, e.spent_on DESC, e.created_at DESC LIMIT 1000`, [req.user.id, decides, group(req)])).rows;
  res.json({ canDecide: decides, claims: rows });
}));
router.post('/', uploadOne('receipt'), handle(async (req, res, pool) => {
  const b = req.body ?? {}, amount = Number(b.amount), purpose = clip(b.purpose, 500), ref = clip(b.receiptRef, 120), file = checkedFile(req), clientId = b.clientId || null;
  if (!(amount > 0) || amount > 10_000_000 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw new Refusal(400, 'Enter an amount in rupees');
  if (!CATEGORIES.includes(b.category)) throw new Refusal(400, 'Choose a category');
  if (!isDay(b.spentOn) || b.spentOn > businessDay()) throw new Refusal(400, 'Choose today or an earlier date');
  if (!purpose) throw new Refusal(400, 'Write what it was for');
  if (!ref && !file) throw new Refusal(400, 'Add the receipt or its number');
  if (clientId && !(await canAccessClient(pool, req.user, clientId))) throw new Refusal(403, 'You do not work with this client');
  const id = (await pool.query('INSERT INTO public.expense_claims (user_id, amount_inr, category, spent_on, purpose, client_id, receipt_ref, receipt_name, receipt_mime, receipt_data) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id', [req.user.id, amount, b.category, b.spentOn, purpose, clientId, ref, file?.name ?? null, file?.mime ?? null, file?.data ?? null])).rows[0].id;
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'expense_claimed', entity: 'Expense', entityRef: `${b.category}, ${b.spentOn}`, entityId: id });
  const to = await pool.query(`SELECT id FROM public.users WHERE is_active AND department::text = 'finance' AND role <> 'viewer' AND demo_group IS NOT DISTINCT FROM $1::text`, [group(req)]);
  await notify(pool, { to: to.rows.map(r => r.id), actorId: req.user.id, type: 'status_change', message: `${own(req).name} claimed an expense (${b.category}, ${b.spentOn})` });
  res.status(201).json({ id });
}));
router.get('/:id/receipt', handle(async (req, res, pool) => {
  const r = (await pool.query('SELECT e.user_id, e.receipt_name, e.receipt_mime, e.receipt_data, u.demo_group FROM public.expense_claims e JOIN public.users u ON u.id = e.user_id WHERE e.id = $1', [req.params.id])).rows[0];
  if (!r?.receipt_data || (r.user_id !== req.user.id && !(canSeeFinance(req.user) && (r.demo_group ?? null) === group(req)))) throw new Refusal(404, 'Receipt not found');
  sendFile(res, r.receipt_name, r.receipt_mime, r.receipt_data);
}));
router.post('/:id/withdraw', handle(async (req, res, pool) => {
  const r = await pool.query(`UPDATE public.expense_claims SET status = 'withdrawn' WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING category, spent_on`, [req.params.id, req.user.id]);
  if (!r.rowCount) throw new Refusal(409, 'Only a claim that is still waiting can be withdrawn');
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'expense_withdrawn', entity: 'Expense', entityRef: `${r.rows[0].category}, ${r.rows[0].spent_on}`, entityId: req.params.id });
  res.json({ ok: true });
}));
router.post('/:id/decision', requireAccess(canSeeFinance), handle(async (req, res, pool) => {
  const { status } = req.body ?? {}, note = clip(req.body?.note, 500), me = own(req);
  if (!['approved', 'rejected', 'reimbursed'].includes(status)) throw new Refusal(400, 'Choose approve, reject or reimbursed');
  if (status === 'rejected' && !note) throw new Refusal(400, 'Write why it is rejected');
  if (status === 'reimbursed' && !note) throw new Refusal(400, 'Enter the payment reference');
  const e = (await pool.query('SELECT e.user_id, e.category, e.spent_on, u.demo_group FROM public.expense_claims e JOIN public.users u ON u.id = e.user_id WHERE e.id = $1', [req.params.id])).rows[0];
  if (!e || (e.demo_group ?? null) !== group(req)) throw new Refusal(404, 'Claim not found');
  if (e.user_id === me.id) throw new Refusal(403, 'You cannot decide your own claim');
  const r = await pool.query(status === 'reimbursed' ? `UPDATE public.expense_claims SET status = 'reimbursed', reimbursed_at = now(), reimbursement_ref = $2 WHERE id = $1 AND status = 'approved'`
    : `UPDATE public.expense_claims SET status = $3, decided_by = $4, decided_at = now(), decision_note = $2 WHERE id = $1 AND status = 'pending'`, status === 'reimbursed' ? [req.params.id, note] : [req.params.id, note, status, me.id]);
  if (!r.rowCount) throw new Refusal(409, status === 'reimbursed' ? 'Only an approved claim can be marked reimbursed' : 'This claim was already decided');
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: `expense_${status}`, entity: 'Expense', entityRef: `${e.category}, ${e.spent_on}`, entityId: req.params.id, meta: { note } });
  await notify(pool, { to: [e.user_id], actorId: me.id, type: 'status_change', message: `Your expense claim (${e.category}, ${e.spent_on}) was ${status}${note ? `: ${note}` : ''}` });
  res.json({ ok: true });
}));
export default router;
