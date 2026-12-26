import { Router } from 'express';
import { requireAccess, requireAuth } from '../middleware/auth';
import { canManageHr, canSeePeople, peopleScope, scopeArgs, scopeSql } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { notify } from '../lib/notify';
import { businessDay, isDay, daysBetween } from '../lib/businessDate';
import { leaveYearOf, loadPolicy, missingForLeave, nextYear } from '../lib/hrPolicy';
import { addLedger, balancesOf, calendarDays, clashingLeave, lockLeave, postLeave, restoreLeave, Split, splitLeave, storeSplit, syncLeave } from '../lib/leave';
import { coverNeeds, dropCover } from '../lib/ownership';
import { clip, handle, mayDecide, own, personInScope, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';

// Leave requests, balances and the ledger. The server works out paid and unpaid days from the approved policy (lib/leave.ts); the browser only shows them.
const router = Router();
router.use(requireAuth, VIEW_ONLY);

// The three people the founder named for leave requests on the live system. Demo accounts notify only their own demo group.
const LEAVE_NOTIFY_IDS = ['101', '102', '103'];
export const EXHAUSTED = 'Paid leave exhausted — this request may be treated as unpaid leave, subject to company policy and approval.';
const PARTS = ['full', 'first_half', 'second_half'];
const span = (r: { from_date: string; to_date: string }) => (r.from_date === r.to_date ? r.from_date : `${r.from_date} to ${r.to_date}`);
const splitText = (s: { decided: boolean; paid: number | null; unpaid: number | null }) => (s.decided ? `${s.paid} paid, ${s.unpaid} unpaid` : 'paid or unpaid not decided');
const LIST = `SELECT l.id, l.user_id, COALESCE(u.name, l.user_name) AS user_name, l.type, l.from_date, l.to_date, l.day_part, l.days::float, l.paid_days::float, l.unpaid_days::float, l.reason, l.reporting_manager, l.status, l.created_at,
    l.decided_at, l.decision_note, d.name AS decided_by_name, l.cancelled_at, l.cancel_reason, u.department, u.avatar_url
  FROM public.leave_requests l LEFT JOIN public.users u ON u.id = l.user_id LEFT JOIN public.users d ON d.id = l.decided_by`;

function readRequest(b: any) {
  const type = clip(b?.type, 50), reason = clip(b?.reason, 2000), from = b?.fromDate, to = b?.toDate, part = b?.dayPart ?? 'full';
  if (!type || !from || !to) throw new Refusal(400, 'Leave type and dates are required.');
  if (!isDay(from) || !isDay(to) || to < from) throw new Refusal(400, 'The end date must be on or after the start date.');
  if (daysBetween(from, to) > 366) throw new Refusal(400, 'One request can cover at most a year.');
  if (!PARTS.includes(part)) throw new Refusal(400, 'Choose a full day, the first half or the second half.');
  if (part !== 'full' && from !== to) throw new Refusal(400, 'A half day is for one date only.');
  return { type, reason, from: from as string, to: to as string, part: part as string };
}
const checkType = (p: Awaited<ReturnType<typeof loadPolicy>>, type: string) => {
  if (p.leave_types && !p.leave_types.some(t => t.active && t.code === type)) throw new Refusal(400, 'Choose one of the leave types in the company policy.');
};
const shown = (s: Split) => ({ decided: s.decided, why: s.why, days: s.days, paidDays: s.paid, unpaidDays: s.unpaid, available: s.available, exhausted: s.exhausted, message: s.exhausted ? EXHAUSTED : null, perDay: s.perDay });

// POST / - the requester is always the signed-in person
router.post('/', async (req, res) => {
  try {
    const pool = req.app.locals.pool, me = own(req), r = readRequest(req.body);
    if (!r.reason) throw new Refusal(400, 'Leave type, dates, and reason are required.');
    const { id, split } = await tx(pool, async db => {
      const p = await loadPolicy(db); checkType(p, r.type);
      await lockLeave(db, me.id); await syncLeave(db, me.id, p);
      const clash = await clashingLeave(db, me.id, r.from, r.to, r.part);
      if (clash) throw new Refusal(409, `You already have ${clash.status === 'approved' ? 'approved' : 'requested'} leave on ${span(clash)}. Cancel it first or choose other dates.`);
      const s = await splitLeave(db, me.id, p, r);
      const mgr = await db.query('SELECT m.name FROM public.users u JOIN public.users m ON m.id = u.reporting_manager_id WHERE u.id = $1', [me.id]);
      const saved = await db.query(`INSERT INTO public.leave_requests (user_id, user_name, type, from_date, to_date, day_part, reason, reporting_manager, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', now()) RETURNING id`,
        [me.id, me.name, r.type, r.from, r.to, r.part, r.reason, mgr.rows[0]?.name ?? null]);
      await storeSplit(db, saved.rows[0].id, s);
      return { id: saved.rows[0].id as number, split: s };
    });
    pool.query(
      `INSERT INTO public.notifications (user_id, actor_id, type, message)
       SELECT u.id, me.id, 'status_change', $2 FROM public.users u, public.users me
        WHERE me.id = $1 AND u.id <> me.id AND u.is_active
          AND (u.id = me.reporting_manager_id
               OR (u.demo_group IS NOT DISTINCT FROM me.demo_group AND (u.department::text = 'hr' OR CASE WHEN me.is_demo THEN u.role = 'ops' ELSE u.id = ANY($3) END)))`,
      [me.id, `${me.name} requested ${r.type} leave from ${r.from} to ${r.to}`, LEAVE_NOTIFY_IDS]
    ).catch((err: Error) => console.error('[leave] Failed to create notification:', err));
    logAudit(pool, { actorId: me.id, actorName: me.name, action: 'leave_requested', entity: 'Leave', entityRef: `${r.type} leave (${r.from} to ${r.to})`, entityId: String(id), meta: { type: r.type, fromDate: r.from, toDate: r.to, dayPart: r.part, proposed: splitText(split) } });
    res.json({ success: true, data: { message: 'Leave request submitted.', id, split: shown(split) }, error: null });
  } catch (e: any) {
    if (!e?.status) console.error('[leave] DB error:', e.message);
    res.status(e?.status ?? 500).json({ success: false, data: null, error: e?.status ? e.message : 'Your leave request was not saved. Please try again.' });
  }
});

// GET /preview - what a request would use, before it is sent
router.get('/preview', handle(async (req, res, pool) => {
  const r = readRequest(req.query);
  res.json(await tx(pool, async db => {
    const p = await loadPolicy(db); checkType(p, r.type);
    await lockLeave(db, req.user.id); await syncLeave(db, req.user.id, p);
    const clash = await clashingLeave(db, req.user.id, r.from, r.to, r.part);
    return { ...shown(await splitLeave(db, req.user.id, p, r)), calendarDays: calendarDays(r.from, r.to, r.part), clash: clash && { status: clash.status, from: clash.from_date, to: clash.to_date } };
  }));
}));

router.get('/me', handle(async (req, res, pool) => { res.json((await pool.query(`${LIST} WHERE l.user_id = $1 ORDER BY l.created_at DESC, l.id DESC`, [req.user.id])).rows); }));

// GET /balance - own balance, or another person's for HR and leadership
router.get('/balance', handle(async (req, res, pool) => {
  const userId = clip(req.query.userId, 20) ?? req.user.id;
  if (userId !== req.user.id && !canManageHr(req.user)) throw new Refusal(403, 'Forbidden');
  const who = await personInScope(pool, req.user, userId);
  if (!who) throw new Refusal(404, 'Employee not found');
  res.json(await tx(pool, async db => {
    const p = await loadPolicy(db), missing = missingForLeave(p);
    await lockLeave(db, userId); await syncLeave(db, userId, p);
    const start = missing.length ? null : leaveYearOf(businessDay(), p.leave_year_start!);
    return { userId, name: who.name, ready: !missing.length, missing, joiningDateMissing: !who.joined, year: start && { start, next: nextYear(start) }, trackingFrom: p.leave_tracking_from, balances: await balancesOf(db, userId, p),
      types: (p.leave_types ?? []).filter(t => t.active).map(t => ({ code: t.code, name: t.name, paid: t.paid })) };
  }));
}));
router.get('/ledger', handle(async (req, res, pool) => {
  const userId = clip(req.query.userId, 20) ?? req.user.id;
  if (userId !== req.user.id && !canManageHr(req.user)) throw new Refusal(403, 'Forbidden');
  if (!(await personInScope(pool, req.user, userId))) throw new Refusal(404, 'Employee not found');
  res.json((await pool.query(`SELECT id, leave_type AS "type", entry, days::float, unpaid_days::float AS "unpaidDays", effective_date AS date, reason, actor_name AS "actorName", request_id AS "requestId", created_at AS "createdAt",
      (sum(days) OVER (PARTITION BY leave_type ORDER BY effective_date, seq))::float AS balance FROM public.leave_ledger WHERE user_id = $1 ORDER BY effective_date DESC, seq DESC LIMIT 500`, [userId])).rows);
}));
// POST /ledger - HR enters an opening balance (once per leave type) or an adjustment, always with a reason, never for themselves
router.post('/ledger', requireAccess(canManageHr), handle(async (req, res, pool) => {
  const { userId, type, entry } = req.body ?? {}, reason = clip(req.body?.reason, 500), days = Number(req.body?.days);
  if (!['opening', 'adjustment'].includes(entry)) throw new Refusal(400, 'Choose an opening balance or an adjustment');
  if (!reason) throw new Refusal(400, 'Write the reason. It stays in the leave ledger.');
  if (!Number.isInteger(days * 2) || Math.abs(days) > 366 || (entry === 'adjustment' && !days) || (entry === 'opening' && days < 0)) throw new Refusal(400, 'Enter days in steps of half a day');
  const who = typeof userId === 'string' ? await personInScope(pool, req.user, userId) : null;
  if (!who) throw new Refusal(404, 'Employee not found');
  if (who.id === req.user.id) throw new Refusal(403, 'You cannot change your own balance');
  const me = own(req);
  await tx(pool, async db => {
    const p = await loadPolicy(db), missing = missingForLeave(p);
    if (missing.length) throw new Refusal(409, `Balances start once the company has decided: ${missing.join(', ')}.`);
    if (!p.leave_types!.some(t => t.code === type && t.paid)) throw new Refusal(400, 'Choose a paid leave type');
    await lockLeave(db, who.id);
    const r = await addLedger(db, { userId: who.id, type, entry, days, date: entry === 'opening' ? p.leave_tracking_from! : businessDay(), period: entry === 'opening' ? 'opening' : null, reason, actorId: me.id, actorName: me.name });
    if (!r.rowCount) throw new Refusal(409, 'This person already has an opening balance for this leave type. Add an adjustment instead.');
    await syncLeave(db, who.id, p);
  });
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: `leave_${entry}`, entity: 'Leave', entityRef: `${who.name}: ${type} ${days > 0 ? '+' : ''}${days}`, entityId: who.id, meta: { days, reason } });
  await notify(pool, { to: [who.id], actorId: me.id, type: 'status_change', message: `Your ${type} leave balance was changed by ${days > 0 ? '+' : ''}${days} days: ${reason}` });
  res.status(201).json({ ok: true });
}));
// GET /balances - everyone's current balances for HR
router.get('/balances', requireAccess(canManageHr), handle(async (req, res, pool) => {
  const people = (await pool.query(`SELECT u.id, u.name, u.department::text AS department, er.joining_date AS joined FROM public.users u LEFT JOIN public.employee_records er ON er.user_id = u.id
     WHERE ${scopeSql('u', 1)} AND u.role <> 'viewer' AND u.account_status <> 'disabled' ORDER BY u.name`, scopeArgs(req.user))).rows;
  const p = await loadPolicy(pool), missing = missingForLeave(p), rows = [];
  if (!missing.length) for (const u of people) rows.push({ ...u, balances: await tx(pool, async db => { await lockLeave(db, u.id); await syncLeave(db, u.id, p); return balancesOf(db, u.id, p); }) });
  res.json({ ready: !missing.length, missing, people: rows });
}));

// GET /absences?from&to - who is away: approved leave in scope. Dates only; the type and reason stay with the people who decide.
router.get('/absences', handle(async (req, res, pool) => {
  const { from, to } = req.query;
  if (!isDay(from) || !isDay(to) || to < from || daysBetween(from, to) > 366) throw new Refusal(400, 'Choose a valid period');
  res.json((await pool.query(`SELECT l.id, l.user_id AS "userId", u.name, u.department::text AS department, l.from_date AS "from", l.to_date AS "to", l.day_part AS "dayPart" FROM public.leave_requests l JOIN public.users u ON u.id = l.user_id
     WHERE l.status = 'approved' AND l.from_date <= $6 AND l.to_date >= $5 AND ${scopeSql('u', 1)} ORDER BY l.from_date, u.name`, [...scopeArgs(req.user), from, to])).rows);
}));

// GET / - the requests this person may see. Everyone's for operations, HR and leadership; a head's department only when heads decide leave; otherwise their own.
router.get('/', handle(async (req, res, pool) => {
  const p = await loadPolicy(pool), all = canSeePeople(req.user), scope = scopeArgs(req.user), decides = all || (peopleScope(req.user) === 'department' && p.heads_decide_leave === true);
  if (!decides) scope[0] = 'self';
  const rows = (await pool.query(`${LIST} WHERE ${scopeSql('u', 1)} ORDER BY l.created_at DESC, l.id DESC LIMIT 2000`, scope)).rows;
  res.json({ canSeeAll: all, canDecide: decides, requests: rows.map(r => ({ ...r, canDecide: r.user_id !== req.user.id && decides })) });
}));

async function lockedRequest(db: any, req: any) {
  if (!/^\d{1,9}$/.test(req.params.id)) throw new Refusal(404, 'Leave request not found');
  const uid = (await db.query('SELECT user_id FROM public.leave_requests WHERE id = $1', [req.params.id])).rows[0]?.user_id;
  if (!uid) throw new Refusal(404, 'Leave request not found');
  await lockLeave(db, uid);
  return (await db.query(`SELECT l.*, u.department::text AS department, u.demo_group FROM public.leave_requests l LEFT JOIN public.users u ON u.id = l.user_id WHERE l.id = $1 FOR UPDATE OF l`, [req.params.id])).rows[0];
}
const sameGroup = (req: any, r: any) => (r.demo_group ?? null) === (req.user.demoGroup ?? null);
const auditLeave = (pool: any, req: any, action: string, r: any, meta: object) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Leave', entityRef: `${r.user_name} — ${r.type} (${span(r)})`, entityId: String(r.id), meta });

// PATCH /:id - approve or reject. The split is worked out again at this moment; if it is no longer what the reviewer saw, nothing is saved.
/** The clients of somebody who will be away need cover. Nothing is moved: operations and the person themselves are told to arrange it. */
async function askForCover(pool: any, req: any, row: any) {
  const open = (await coverNeeds(pool, 'l.id = $1', [row.id]).catch(e => { console.error('cover check:', e); return []; })).filter(n => !n.settled);
  if (open.length) await notify(pool, { to: [row.user_id, ...(await pool.query(`SELECT id FROM public.users WHERE is_active AND role = 'ops' AND demo_group IS NOT DISTINCT FROM $1::text`, [req.user.demoGroup ?? null])).rows.map((r: any) => r.id)], actorId: req.user.id, type: 'status_change', message: `${row.user_name} is away ${span(row)}. Leave cover is needed for ${open.map(n => n.clientName).join(', ')}` });
}
router.patch('/:id', handle(async (req, res, pool) => {
  const { status, expected } = req.body ?? {}, note = clip(req.body?.note, 1000), me = own(req);
  if (!['approved', 'rejected'].includes(status)) throw new Refusal(400, 'status must be approved or rejected');
  let fresh: { id: number; split: Split } | null = null;
  const { row, split } = await tx(pool, async db => {
    const p = await loadPolicy(db);
    if (!canSeePeople(req.user) && !(peopleScope(req.user) === 'department' && p.heads_decide_leave === true)) throw new Refusal(403, 'Forbidden');
    const r = await lockedRequest(db, req);
    if (r.user_id === me.id) throw new Refusal(403, 'You cannot decide your own leave request');
    if (!sameGroup(req, r) || !mayDecide(req.user, { id: r.user_id, department: r.department }, p.heads_decide_leave)) throw new Refusal(403, 'You cannot decide this request');
    if (r.status !== 'pending') throw new Refusal(409, `This request was already ${r.status}. An approved request can be cancelled, which gives the days back.`);
    let s: Split | null = null;
    if (status === 'approved') {
      await syncLeave(db, r.user_id, p);
      s = await splitLeave(db, r.user_id, p, { type: r.type, from: r.from_date, to: r.to_date, part: r.day_part, id: r.id });
      if (expected && (expected.paidDays !== s.paid || expected.unpaidDays !== s.unpaid)) { fresh = { id: r.id, split: s }; throw new Refusal(409, `The balance has changed. This request would now be ${splitText(s)}. Check it and approve again.`, { split: shown(s) }); }
      await storeSplit(db, r.id, s);
      await postLeave(db, r, p, s, me, `Approved leave, ${span(r)}`);
    }
    await db.query('UPDATE public.leave_requests SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1', [r.id, status, me.id, note]);
    return { row: r, split: s };
  }).catch(async e => {
    // the request keeps the new split, so the reviewer sees it after reloading and can approve; otherwise every try would compare with the old one
    if (fresh) await tx(pool, async db => { const now = await lockedRequest(db, req); if (now.status === 'pending') await storeSplit(db, fresh!.id, fresh!.split); });
    throw e;
  });
  await auditLeave(pool, req, `leave_${status}`, row, { note, ...(split ? { split: splitText(split) } : {}) });
  await notify(pool, { to: [row.user_id], actorId: me.id, type: 'status_change', message: `Your ${row.type} leave request (${span(row)}) was ${status}${split?.decided ? `: ${splitText(split)}` : ''}${note ? `. ${note}` : ''}` });
  if (status === 'approved') await askForCover(pool, req, row);
  res.json((await pool.query(`${LIST} WHERE l.id = $1`, [row.id])).rows[0]);
}));

// POST /:id/cancel - the employee before the leave starts; HR, operations and leadership at any time with a reason. Approved days go back to the balance.
router.post('/:id/cancel', handle(async (req, res, pool) => {
  const me = own(req), reason = clip(req.body?.reason, 500);
  const row = await tx(pool, async db => {
    const p = await loadPolicy(db), r = await lockedRequest(db, req), mine = r.user_id === me.id;
    if (!mine && (!sameGroup(req, r) || !mayDecide(req.user, { id: r.user_id, department: r.department }, p.heads_decide_leave))) throw new Refusal(404, 'Leave request not found');
    if (!['pending', 'approved'].includes(r.status)) throw new Refusal(409, `This request was already ${r.status}.`);
    if (mine && r.status === 'approved' && r.from_date <= businessDay()) throw new Refusal(409, 'This leave has started. Ask HR to cancel it.');
    if ((!mine || r.status === 'approved') && !reason) throw new Refusal(400, 'Write why the leave is cancelled.');
    if (r.status === 'approved') await restoreLeave(db, r, me, `Cancelled: ${reason}`);
    await db.query(`UPDATE public.leave_requests SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1`, [r.id, me.id, reason]);
    await syncLeave(db, r.user_id, p); // a day given back in a closed leave year may lapse
    return r;
  });
  for (const k of await dropCover(pool, row.id)) await notify(pool, { to: [k.coverId], actorId: me.id, type: 'status_change', message: `You no longer need to cover ${k.client} (${span(row)}): the leave was cancelled` });
  await auditLeave(pool, req, 'leave_cancelled', row, { was: row.status, reason, daysRestored: row.status === 'approved' ? row.paid_days : 0 });
  await notify(pool, { to: row.user_id === me.id ? [row.status === 'approved' ? row.decided_by : null] : [row.user_id], actorId: me.id, type: 'status_change', message: `${row.user_id === me.id ? `${me.name} cancelled` : `${me.name} cancelled your`} ${row.type} leave (${span(row)})${reason ? `: ${reason}` : ''}` });
  res.json((await pool.query(`${LIST} WHERE l.id = $1`, [row.id])).rows[0]);
}));

// POST /:id/settle - leave approved before the policy was: HR works out paid and unpaid days now, one request at a time, never in bulk.
router.post('/:id/settle', requireAccess(canManageHr), handle(async (req, res, pool) => {
  const me = own(req);
  const { row, split } = await tx(pool, async db => {
    const p = await loadPolicy(db), r = await lockedRequest(db, req);
    if (r.user_id === me.id || !sameGroup(req, r)) throw new Refusal(403, 'You cannot decide this request');
    if (r.status !== 'approved' || r.paid_days !== null) throw new Refusal(409, 'Only approved leave that is not decided yet can be worked out');
    await syncLeave(db, r.user_id, p);
    const s = await splitLeave(db, r.user_id, p, { type: r.type, from: r.from_date, to: r.to_date, part: r.day_part, id: r.id });
    if (!s.decided) throw new Refusal(409, s.why!);
    await storeSplit(db, r.id, s); await postLeave(db, r, p, s, me, `Worked out under the approved policy, ${span(r)}`);
    return { row: r, split: s };
  });
  await auditLeave(pool, req, 'leave_settled', row, { split: splitText(split) });
  await notify(pool, { to: [row.user_id], actorId: me.id, type: 'status_change', message: `Your ${row.type} leave (${span(row)}) was worked out: ${splitText(split)}` });
  res.json(shown(split));
}));

export default router;
