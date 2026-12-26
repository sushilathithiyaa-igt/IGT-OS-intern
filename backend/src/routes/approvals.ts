import { Router } from 'express';
import type { NextFunction } from 'express';
import type { Pool } from 'pg';
import { requireAccess, requireAuth } from '../middleware/auth';
import { isLeadershipRole } from '../lib/access';
import { Act, ADAPTERS, Cx, forPerson, isKind, Item, KINDS, loadRules, Me, needsMe, pendingItems, PLANNED, STALE } from '../lib/approvals';
import { logAudit } from '../lib/auditLog';
import { isDay } from '../lib/businessDate';
import { handle, own, Refusal, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { sweep, sweepSoon } from '../lib/reminders';
import { safeText } from '../lib/secretText';
import { UUID } from '../lib/registers';

// One inbox over the existing approval workflows. Reading happens here; deciding is handed to the workflow the item belongs to.
const router = Router();
router.use(requireAuth);
const OUTCOMES = ['approved', 'verified', 'corrections', 'rejected'];
const waiting = async (db: Db, me: Me) => {
  const cx = await Cx.open(db), rules = await loadRules(db);
  return (await pendingItems(cx)).map(i => forPerson(cx, i, me, rules)).filter((i): i is Item => !!i).sort((a, b) => new Date(a.since).getTime() - new Date(b.since).getTime());
};

// GET / - everything waiting that this person may decide, may see, or asked for themselves
router.get('/', handle(async (req, res, pool) => {
  const items = await waiting(pool, req.user);
  sweepSoon(pool);
  res.json({ asOf: new Date(), items: items.map(i => ({ ...i, forMe: needsMe(i, req.user) })), leadership: isLeadershipRole(req.user.role) });
}));
// GET /summary - a few numbers for My Day and the Command Centre, from the same list
router.get('/summary', handle(async (req, res, pool) => {
  const skip = String(req.query.skip ?? '').split(','); // My Day shows work and posts to review in their own panels
  const items = (await waiting(pool, req.user)).filter(i => !skip.includes(i.kind)), mine = items.filter(i => needsMe(i, req.user)), others = items.filter(i => i.actions.length && !needsMe(i, req.user));
  const count = (list: Item[]) => KINDS.map(k => ({ kind: k, count: list.filter(i => i.kind === k).length })).filter(k => k.count);
  res.json({ asOf: new Date(), forMe: mine.length, late: mine.filter(i => i.late).length, escalated: items.filter(i => i.late === 'escalated' && i.decidable).length, oldestHours: mine.length ? Math.max(...mine.map(i => i.hours)) : null, byKind: count(mine), canDecide: others.length,
    sent: items.filter(i => i.mine && !i.returned).length, returned: items.filter(i => i.mine && i.returned !== null).length, top: mine.slice(0, 4).map(i => ({ key: i.key, kind: i.kind, title: i.title, clientName: i.clientName, requester: i.requester?.name ?? null, hours: i.hours, late: i.late })) });
}));
// GET /history - past decisions this person took, asked for, or is allowed to oversee
router.get('/history', handle(async (req, res, pool) => {
  const me = req.user as Me, f = req.query as Record<string, string>, args: unknown[] = [me.id, me.demoGroup ?? null], where: string[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
  if (f.kind) { if (!isKind(f.kind)) throw new Refusal(400, 'Unknown type'); add('h.kind = ?', f.kind); }
  if (f.client) { if (!UUID.test(f.client)) throw new Refusal(400, 'Unknown client'); add('h.client_id = ?', f.client); }
  if (f.person) add('h.requester_id = ?', f.person);
  if (f.department) add('r.department::text = ?', f.department);
  if (f.outcome) { if (!OUTCOMES.includes(f.outcome)) throw new Refusal(400, 'Unknown result'); add('h.outcome = ?', f.outcome); }
  if (f.mine === 'sent') where.push('h.requester_id = $1'); else if (f.mine === 'decided') where.push('h.decider_id = $1');
  for (const [k, sql] of [['from', 'h.at >= ?::date'], ['to', 'h.at < ?::date + 1']] as const) if (f[k]) { if (!isDay(f[k])) throw new Refusal(400, 'Enter a valid date'); add(sql, f[k]); }
  const limit = 200, all = KINDS.map(k => `SELECT x.*, ${ADAPTERS[k].seesAll(me) ? 'true' : 'false'} AS oversees FROM (${ADAPTERS[k].history}) x`).join(' UNION ALL ');
  const rows = (await pool.query(`SELECT h.kind, h.id, h.title, h.client_id AS "clientId", c.name AS "clientName", h.requester_id AS "requesterId", r.name AS "requesterName", r.department::text AS department, d.name AS "deciderName", h.decider_id = $1 AS "byMe", h.outcome, h.at, h.note, h.version, h.task_id AS "taskId", h.link
    FROM (${all}) h LEFT JOIN public.users r ON r.id = h.requester_id LEFT JOIN public.users d ON d.id = h.decider_id LEFT JOIN public.clients c ON c.id = h.client_id
    WHERE (h.decider_id = $1 OR h.requester_id = $1 OR (h.oversees AND (h.kind IN ('task', 'creative', 'client', 'time') OR r.demo_group IS NOT DISTINCT FROM $2::text))) ${where.map(w => `AND ${w}`).join(' ')}
    ORDER BY h.at DESC LIMIT ${limit + 1}`, args)).rows;
  res.json({ items: rows.slice(0, limit), more: rows.length > limit, limit });
}));

// ---- when people are reminded ----
const NAMES = [...KINDS, 'commitment'], TARGETS = ['primary', 'backup', 'operations', 'leadership'];
const lead = requireAccess(u => isLeadershipRole(u.role));
router.get('/rules', lead, handle(async (_req, res, pool) => { const rules = await loadRules(pool); res.json(NAMES.map(k => rules.get(k)).filter(Boolean)); }));
router.put('/rules/:kind', VIEW_ONLY, lead, handle(async (req, res, pool) => {
  const { kind } = req.params, b = req.body ?? {}, hours = (v: unknown, max: number) => { if (v === null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > max) throw new Refusal(400, `Enter whole hours from 1 to ${max}, or leave it empty to switch it off`); return n; };
  if (!NAMES.includes(kind)) throw new Refusal(404, 'Unknown type');
  const remind = hours(b.remindAfter, 720), escalate = hours(b.escalateAfter, 1440), to = kind === 'commitment' ? b.escalateTo : ['leadership'], soon = kind === 'commitment' ? Number(b.soonDays) : null;
  if (remind && escalate && escalate < remind) throw new Refusal(400, 'Escalation cannot come before the reminder');
  if (!Array.isArray(to) || !to.length || to.some(t => !TARGETS.includes(t))) throw new Refusal(400, 'Choose who is told');
  if (kind === 'commitment' && (!Number.isInteger(soon) || soon! < 1 || soon! > 60)) throw new Refusal(400, 'Enter 1 to 60 days');
  const before = (await loadRules(pool)).get(kind);
  await pool.query(`INSERT INTO public.approval_rules (kind, remind_after_hours, escalate_after_hours, escalate_to, soon_days, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (kind) DO UPDATE SET remind_after_hours = $2, escalate_after_hours = $3, escalate_to = $4, soon_days = $5, updated_by = $6, updated_at = now()`, [kind, remind, escalate, [...new Set(to)], soon, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'approval_rule_changed', entity: 'Approvals', entityRef: kind, entityId: kind, meta: { remind, escalate, to, soon, before: before && { remind: before.remindAfter, escalate: before.escalateAfter } } });
  await sweep(pool);
  res.json((await loadRules(pool)).get(kind));
}));
export default router;

// ---- deciding ----
const ACTS: Act[] = ['approve', 'reject', 'corrections', 'give'];
/** POST /api/approvals/:kind/:id/decision. Checks that this person may decide this version of this item, then passes the request on to the route that owns it. That route checks again, inside its own transaction. */
export const decide = [requireAuth, VIEW_ONLY, async (req: any, res: any, next: NextFunction) => {
  const pool: Pool = req.app.locals.pool;
  try {
    const { kind, id } = req.params, b = req.body ?? {}, act = b.action as Act, note = safeText(b.note, 1000);
    if (PLANNED.includes(kind)) throw new Refusal(409, 'This kind of approval is not built yet');
    if (!isKind(kind) || !/^[\w-]{1,40}$/.test(id)) throw new Refusal(404, 'Request not found');
    if (!ACTS.includes(act)) throw new Refusal(400, 'Choose approve, reject or corrections');
    const cx = await Cx.open(pool), item = (await ADAPTERS[kind].pending(cx, id))[0], answer = item ? item.may(req.user) : null;
    if (!item) {
      const past = (await pool.query(`SELECT h.requester_id, h.decider_id, d.name FROM (${ADAPTERS[kind].history}) h LEFT JOIN public.users d ON d.id = h.decider_id WHERE h.id = $1 ORDER BY h.at DESC LIMIT 1`, [id])).rows[0];
      if (past && (ADAPTERS[kind].seesAll(req.user) || [past.requester_id, past.decider_id].includes(req.user.id))) throw new Refusal(409, `This was already decided${past.name ? ` by ${past.name}` : ''}.`);
      throw new Refusal(404, 'Request not found');
    }
    if (answer === null && item.requesterId !== req.user.id) throw new Refusal(404, 'Request not found');
    if (answer !== true) throw new Refusal(403, answer ?? 'You cannot decide your own request');
    if (item.returned != null) throw new Refusal(409, 'This was sent back and waits for the person who asked');
    if (typeof b.version !== 'string') throw new Refusal(400, 'version is required');
    if (b.version !== item.version) throw new Refusal(409, STALE);
    if (item.waitsFor) throw new Refusal(409, item.waitsFor);
    if (!item.acts.includes(act)) throw new Refusal(400, 'This cannot be done with this request');
    if ((act === 'reject' || act === 'corrections') && !note) throw new Refusal(400, act === 'reject' ? 'Write why it is rejected' : 'Write what has to be corrected');
    if (kind === 'offboarding' && item.version === 'verify' && !note) throw new Refusal(400, 'Write what you checked');
    if (kind === 'client' && act === 'approve') { // the client has no login here: an employee records who said yes and how
      if (!safeText(b.clientApprovedBy, 120)) throw new Refusal(400, 'Write who approved it at the client');
      if (!note) throw new Refusal(400, 'Write how the client confirmed it, for example "email of 3 May"');
    }
    const to = ADAPTERS[kind].forward({ act, item, note, body: b });
    req.method = to.method; req.url = to.url; req.body = to.body;
    next();
  } catch (e: any) {
    if (e?.status) return res.status(e.status).json({ error: e.message, ...(e.extra ?? {}) });
    console.error('approvals decision:', e); res.status(500).json({ error: 'Internal server error' });
  }
}];
