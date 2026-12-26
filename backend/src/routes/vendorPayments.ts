import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { canSeeFinance, isLeadershipRole, isStaffRole } from '../lib/access';
import { Cx } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { addDays, businessDay, isDay } from '../lib/businessDate';
import { Bill, isAccountant, loadBills, loadFinSettings } from '../lib/finance';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { amountOf, moneyText as text } from '../lib/moneyText';
import { notify } from '../lib/notify';
import { addEvidence, CHANGED, event, evidence, history, readEvidence, sendEvidence, taken, UUID } from '../lib/registers';
import { sweepSoon } from '../lib/reminders';
import { uploadOne } from './hr';

// Bills of suppliers: somebody asks, leadership approves, Finance pays somewhere else and writes the reference down. IGT OS never pays.
const router = Router();
router.use(requireAuth, VIEW_ONLY, (req: any, res: any, next: any) => (isStaffRole(req.user.role) || canSeeFinance(req.user) ? next() : res.status(403).json({ error: 'Operations, Finance and leadership work with supplier bills' })));
const find = async (db: Db, req: any, id = req.params.id): Promise<Bill> => { const b = UUID.test(id) ? (await loadBills(db, req.user, await loadFinSettings(db), id))[0] : null; if (!b) throw new Refusal(404, 'Bill not found'); return b; };
const full = async (pool: Pool, req: any, id = req.params.id) => ({ ...(await find(pool, req, id)), history: await history(pool, 'vendor_payment_id', id), files: await evidence(pool, 'vendor_payment_id', id) });
const say = (pool: Pool, req: any, to: (string | null)[], message: string) => notify(pool, { to: to.filter(Boolean) as string[], actorId: req.user.id, type: 'status_change', message: message.slice(0, 500) });
const read = (b: any) => {
  const vendor = text(b.vendor, 160), purpose = text(b.purpose, 1000), due = b.dueOn || null; if (!vendor) throw new Refusal(400, 'Enter the supplier'); if (!purpose) throw new Refusal(400, 'Write what it is for'); if (due && (!isDay(due) || due < addDays(businessDay(), -365))) throw new Refusal(400, 'Enter the due date');
  return { vendor, purpose, amount: amountOf(b.amount, 'the amount'), bill_number: text(b.billNumber, 80), due_on: due };
};
const DUP = taken('This bill of this supplier is already recorded');
async function step(pool: Pool, req: any, right: keyof Bill['rights'], no: string, kind: string, set: (b: Bill) => Record<string, any>, note: string | null = null, changes: ((b: Bill) => object) | null = null) {
  const b = await tx(pool, async db => {
    if (UUID.test(req.params.id)) await db.query('SELECT 1 FROM public.vendor_payments WHERE id = $1 FOR UPDATE', [req.params.id]);
    const b = await find(db, req); if (Number(req.body?.version) !== b.version) throw new Refusal(409, CHANGED); if (!b.rights[right]) throw new Refusal(403, no);
    const s = set(b), cols = Object.keys(s); await db.query(`UPDATE public.vendor_payments SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, version = version + 1, updated_at = now() WHERE id = $1`, [b.id, ...Object.values(s)]).catch(DUP);
    await event(db, 'vendor_payment_id', b.id, b.version + 1, kind, req.user.id, note, changes?.(b) ?? null); return b;
  });
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: `vendor_payment_${kind}`, entity: 'Supplier bill', entityRef: `${b.number}, ${b.vendor}`, entityId: b.id, meta: { note } }); return b;
}
const askLeaders = async (pool: Pool, req: any, vendor: string) => { const cx = await Cx.open(pool); await say(pool, req, cx.leaders(req.user.id, [req.user.id]), `${own(req).name} asks for approval of a bill from ${vendor}`); };

router.get('/', handle(async (req, res, pool) => { sweepSoon(pool); const s = await loadFinSettings(pool); res.json({ today: businessDay(), bills: await loadBills(pool, req.user, s), rights: { pay: isAccountant(req.user, s), all: canSeeFinance(req.user) } }); }));
router.post('/', handle(async (req, res, pool) => {
  const f = read(req.body ?? {}), key = req.body?.key || null; if (key && !UUID.test(key)) throw new Refusal(400, 'Please open the form again');
  const { id, fresh } = await tx(pool, async db => {
    if (key) { await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]); const o = (await db.query('SELECT id, requested_by FROM public.vendor_payments WHERE request_key = $1', [key])).rows[0]; if (o) { if (o.requested_by !== req.user.id) throw new Refusal(409, 'Please open the form again'); return { id: o.id as string, fresh: false }; } }
    const id = (await db.query('INSERT INTO public.vendor_payments (vendor, purpose, amount, bill_number, due_on, request_key, requested_by, demo_group) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [f.vendor, f.purpose, f.amount, f.bill_number, f.due_on, key, req.user.id, req.user.demoGroup ?? null]).catch(DUP)).rows[0].id; await event(db, 'vendor_payment_id', id, 1, 'submitted', req.user.id); return { id: id as string, fresh: true };
  });
  if (fresh) { await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'vendor_payment_submitted', entity: 'Supplier bill', entityRef: f.vendor!, entityId: id, meta: {} }); await askLeaders(pool, req, f.vendor!); }
  res.status(201).json(await full(pool, req, id));
}));
router.get('/:id', handle(async (req, res, pool) => res.json(await full(pool, req))));
router.patch('/:id', handle(async (req, res, pool) => {
  const f = read(req.body ?? {}), b = await step(pool, req, 'edit', 'Only the person who asked can change it, before it is approved', 'submitted', () => ({ ...f, status: 'submitted', submitted_at: new Date(), decided_by: null, decided_at: null, decision_note: null }), null, b => ({ amount: { from: b.amount, to: f.amount } }));
  if (b.status === 'returned') await askLeaders(pool, req, f.vendor!); res.json(await full(pool, req));
}));
router.post('/:id/cancel', handle(async (req, res, pool) => { await step(pool, req, 'cancel', 'Only the person who asked can cancel it, before it is paid', 'cancelled', () => ({ status: 'cancelled' }), text(req.body?.note, 500)); res.json(await full(pool, req)); }));
router.post('/:id/decision', handle(async (req, res, pool) => {
  need(isLeadershipRole(req.user.role)); const act = req.body?.action, note = text(req.body?.note, 1000), to = ({ approve: 'approved', corrections: 'returned', reject: 'rejected' } as Record<string, string>)[act]; if (!to) throw new Refusal(400, 'Choose approve, ask for changes or reject'); if (to !== 'approved' && !note) throw new Refusal(400, 'Write why');
  const b = await step(pool, req, 'decide', 'Somebody else in leadership has to decide this', to, () => ({ status: to, decided_by: req.user.id, decided_at: new Date(), decision_note: note }), note); await say(pool, req, [b.requestedById], `The bill from ${b.vendor} was ${{ approved: 'approved. It is not paid yet', returned: 'sent back', rejected: 'rejected' }[to]}${note ? `: ${note}` : ''}`);
  if (to === 'approved') { const cx = await Cx.open(pool), s = await loadFinSettings(pool); await say(pool, req, cx.who(b.requestedById, p => isAccountant(p as any, s)).filter(x => x !== b.requestedById), `Approved and waiting for payment: bill from ${b.vendor}`); }
  res.json(await full(pool, req));
}));
const need = (yes: boolean) => { if (!yes) throw new Refusal(403, 'Leadership approves supplier bills'); };
router.post('/:id/paid', handle(async (req, res, pool) => {
  const ref = text(req.body?.reference, 120), day = req.body?.paidOn; if (!ref) throw new Refusal(400, 'Enter the payment reference of the bank'); if (!isDay(day) || day > businessDay() || day < addDays(businessDay(), -60)) throw new Refusal(400, 'Enter the day it was paid');
  const b = await step(pool, req, 'pay', 'Finance writes down the payment of an approved bill', 'paid', () => ({ status: 'paid', paid_on: day, payment_ref: ref, paid_by: req.user.id }), ref); await say(pool, req, [b.requestedById], `The bill from ${b.vendor} is paid`); res.json(await full(pool, req));
}));
router.post('/:id/evidence', uploadOne('file'), handle(async (req, res, pool) => { const b = await find(pool, req), e = readEvidence(req); if (!(b.requestedById === req.user.id || canSeeFinance(req.user))) throw new Refusal(403, 'You cannot add files here'); await tx(pool, async db => { await addEvidence(db, 'vendor_payment_id', b.id, e, req.user.id); await event(db, 'vendor_payment_id', b.id, b.version, 'evidence_added', req.user.id, e.label); }); res.status(201).json(await full(pool, req)); }));
router.get('/:id/evidence/:evidenceId', handle(async (req, res, pool) => { const b = await find(pool, req); await sendEvidence(pool, res, 'vendor_payment_id', b.id, req.params.evidenceId); }));
export default router;
