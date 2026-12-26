import { Router } from 'express';
import type { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { isLeadershipRole } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { addDays, businessDay, isDay, isMonth } from '../lib/businessDate';
import { CONTRACT_MIRROR } from '../lib/clientEngagement';
import { handle, own, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import type { Db } from '../lib/hrPolicy';
import { notify } from '../lib/notify';
import { ablePerson, ownerProblem, setOwner } from '../lib/ownership';
import { createStages, WORKFLOW_NAMES } from '../lib/projectStages';
import { CHANGED, event, history, UUID } from '../lib/registers';
import { sweepSoon } from '../lib/reminders';
import { addsProspects, lastMonths, loadProspects, loadSalesSettings, LOST, OPEN_STAGES, ownsProspects, Prospect, report, SalesSettings, seesAllProspects, seesValue, SERVICES, similar, SOURCES } from '../lib/sales';
import { safeText } from '../lib/secretText';
import { projectProblem } from './projects';

// The agency's own sales pipeline. Nothing here writes to a prospect: calls, messages and proposals happen outside and are written down by a person.
const router = Router();
router.use(requireAuth, VIEW_ONLY, (req: any, res: any, next: any) => handle(async (_q, _s, pool) => { if (!addsProspects(req.user) && !(await ownsProspects(pool, req.user.id))) throw new Refusal(403, 'You do not work with prospects'); next(); })(req, res));

const need = (yes: boolean, message: string) => { if (!yes) throw new Refusal(403, message); };
const amountOf = (v: unknown, what: string) => {
  if (v === null || v === undefined || v === '') return null; // not known is an answer; it is never turned into zero
  const n = typeof v === 'boolean' ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-4) throw new Refusal(400, `Enter ${what} as an amount`);
  return n;
};
const dayIn = (v: unknown, message: string, min: string, max: string) => { if (!isDay(v) || v < min || v > max) throw new Refusal(400, message); return v; };
const pastDay = (v: unknown, message: string) => dayIn(v ?? businessDay(), message, addDays(businessDay(), -365), businessDay());
const nextOf = (b: any) => {
  const step = safeText(b.nextStep, 300); if (!step) throw new Refusal(400, 'Write the next step');
  return { next_step: step, next_on: dayIn(b.nextOn, 'Choose the day of the next step: today or later', businessDay(), addDays(businessDay(), 365)) };
};
const audit = (pool: Pool, req: any, action: string, p: { id: string; organisation: string; number: number }, meta: object = {}) => logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action, entity: 'Prospect', entityRef: `Prospect ${p.number}`, entityId: p.id, meta });
const one = async (db: Db, req: any, s: SalesSettings, id = req.params.id): Promise<Prospect> => {
  const p = UUID.test(id) ? (await loadProspects(db, req.user, s, id))[0] : null; if (!p) throw new Refusal(404, 'Prospect not found');
  return p;
};
const full = async (pool: Pool, req: any, s: SalesSettings, id = req.params.id) => {
  const p = await one(pool, req, s, id);
  const activities = (await pool.query(`SELECT a.id, a.kind, a.happened_on AS "happenedOn", a.people, a.summary, u.name AS "by", a.created_at AS at FROM public.prospect_activities a LEFT JOIN public.users u ON u.id = a.recorded_by WHERE a.prospect_id = $1 ORDER BY a.happened_on DESC, a.created_at DESC LIMIT 200`, [p.id])).rows;
  const proposals = (await pool.query(`SELECT x.id, x.number, x.title, x.link, x.one_time::float AS "oneTime", x.monthly::float AS monthly, x.status, x.sent_on AS "sentOn", x.valid_until AS "validUntil", (x.status = 'sent' AND x.valid_until < $2) AS expired, x.answered_on AS "answeredOn", x.answer_note AS "answerNote", x.version, u.name AS "by" FROM public.proposals x LEFT JOIN public.users u ON u.id = x.created_by WHERE x.prospect_id = $1 ORDER BY x.created_at DESC`, [p.id, businessDay()])).rows
    .map(({ oneTime, monthly, ...x }) => (p.valueVisible ? { ...x, oneTime, monthly } : x));
  return { ...p, activities, proposals, history: await history(pool, 'prospect_id', p.id) };
};
/** One change: locks the prospect, checks the version the person saw, and writes the change with its history. */
async function change(pool: Pool, req: any, right: keyof Prospect['rights'] | null, kind: string, work: (db: Db, p: Prospect, s: SalesSettings) => Promise<{ set?: Record<string, any>; note?: string | null; changes?: object | null }>) {
  const s = await loadSalesSettings(pool);
  const out = await tx(pool, async db => {
    if (UUID.test(req.params.id)) await db.query('SELECT 1 FROM public.prospects WHERE id = $1 FOR UPDATE', [req.params.id]);
    const p = await one(db, req, s); if (Number(req.body?.version) !== p.version) throw new Refusal(409, CHANGED);
    if (right === 'setUp' && !p.rights.setUp && p.stage === 'won' && !p.setUpAt) throw new Refusal(403, 'Leadership sets up a won client');
    if (right && !p.rights[right]) { const open = OPEN_STAGES.includes(p.stage); throw new Refusal(open ? 403 : 409, open ? (right === 'setUp' ? 'Only a won prospect becomes a client' : right === 'reopen' ? 'This prospect is still open' : 'Only the owner, the head of sales or leadership does this') : p.setUpAt ? 'This client is already set up' : 'This prospect is closed'); }
    const { set = {}, note = null, changes = null } = await work(db, p, s), cols = Object.keys(set);
    await db.query(`UPDATE public.prospects SET ${cols.map((c, i) => `${c} = $${i + 2}, `).join('')}version = version + 1, updated_at = now() WHERE id = $1`, [p.id, ...Object.values(set)]);
    await event(db, 'prospect_id', p.id, p.version + 1, kind, req.user.id, note, changes);
    return p;
  });
  await audit(pool, req, `prospect_${kind}`, out);
  return { p: out, s };
}

router.get('/', handle(async (req, res, pool) => {
  sweepSoon(pool);
  const u = req.user, settings = await loadSalesSettings(pool), prospects = await loadProspects(pool, u, settings), lead = isLeadershipRole(u.role), want = Number(req.query.months), months = lastMonths([3, 6, 12].includes(want) ? want : 6);
  const people = seesAllProspects(u) ? (await pool.query(`SELECT id, name, department FROM public.users WHERE is_active AND role <> 'viewer' AND demo_group IS NOT DISTINCT FROM $1::text ORDER BY (department::text IN ('sales', 'bd')) DESC, name`, [u.demoGroup ?? null])).rows : [];
  res.json({ today: businessDay(), settings, prospects, people, report: await report(pool, u, prospects, months), rights: { add: addsProspects(u), assign: seesAllProspects(u), value: lead, settings: lead } });
}));
router.put('/settings', handle(async (req, res, pool) => {
  need(isLeadershipRole(req.user.role), 'Leadership decides this');
  const days = Number(req.body?.stalledDays), sees = req.body?.ownerSeesValue;
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Refusal(400, 'Enter whole days, from 1 to 90');
  if (typeof sees !== 'boolean') throw new Refusal(400, 'Choose who sees the amounts');
  const before = await loadSalesSettings(pool);
  await pool.query('UPDATE public.sales_settings SET stalled_days = $1, owner_sees_value = $2, confirmed_by = $3, confirmed_at = now()', [days, sees, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'sales_rules_confirmed', entity: 'Prospect', entityRef: 'Rules', entityId: 'settings', meta: { before, stalledDays: days, ownerSeesValue: sees } });
  res.json(await loadSalesSettings(pool));
}));
router.put('/targets', handle(async (req, res, pool) => {
  need(isLeadershipRole(req.user.role), 'Leadership sets the targets');
  const b = req.body ?? {}, one = amountOf(b.oneTime, 'the project target'), monthly = amountOf(b.monthly, 'the monthly target'), wins = b.wins === null || b.wins === undefined || b.wins === '' ? null : Number(b.wins);
  if (!isMonth(b.month)) throw new Refusal(400, 'Choose a month');
  if (wins !== null && (!Number.isInteger(wins) || wins < 0 || wins > 1000)) throw new Refusal(400, 'Enter the number of new clients as a whole number');
  if (one === null && monthly === null && wins === null) throw new Refusal(400, 'Enter at least one target');
  await pool.query('INSERT INTO public.sales_targets (month, one_time, monthly, wins, demo_group, recorded_by) VALUES ($1, $2, $3, $4, $5, $6)', [`${b.month}-01`, one, monthly, wins, req.user.demoGroup ?? null, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'sales_target_set', entity: 'Prospect', entityRef: `Target ${b.month}`, entityId: b.month, meta: {} });
  res.status(201).json({ month: b.month, oneTime: one, monthly, wins });
}));

// ---- the prospect itself ----
const details = (b: any) => {
  const organisation = safeText(b.organisation, 160), services = Array.isArray(b.services) ? [...new Set(b.services)] : [], email = safeText(b.contactEmail, 160), phone = safeText(b.contactPhone, 40);
  if (!organisation) throw new Refusal(400, 'Enter the name of the company');
  if (!SOURCES.includes(b.source)) throw new Refusal(400, 'Choose where the prospect comes from');
  if (!services.length || !services.every(x => SERVICES.includes(x as string))) throw new Refusal(400, 'Choose at least one service');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Refusal(400, 'That e-mail address is not complete');
  if (phone && !/^[+\d][\d ()-]{5,}$/.test(phone)) throw new Refusal(400, 'Enter the phone number with digits only');
  return { organisation, contact_name: safeText(b.contactName, 120), contact_phone: phone, contact_email: email, city: safeText(b.city, 80), source: b.source as string, services, need: safeText(b.need, 1000) } as Record<string, any>;
};
/** Amounts are written only by somebody who may see them. */
const valueOf = (b: any, may: boolean): Record<string, any> => {
  if (!('oneTime' in b) && !('monthly' in b)) return {};
  need(may, 'Leadership writes the amounts');
  return { one_time: amountOf(b.oneTime, 'the project fee'), monthly: amountOf(b.monthly, 'the monthly fee') };
};
router.post('/', handle(async (req, res, pool) => {
  need(addsProspects(req.user), 'Sales or leadership adds prospects');
  const b = req.body ?? {}, s = await loadSalesSettings(pool), key = b.key || null, f = { ...details(b), ...nextOf(b) } as Record<string, any>, ownerId = b.ownerId || req.user.id;
  if (key && !UUID.test(key)) throw new Refusal(400, 'Please open the form again');
  need(ownerId === req.user.id || seesAllProspects(req.user), 'The head of sales or leadership gives a prospect to somebody else');
  Object.assign(f, valueOf(b, seesValue(req.user, s, { ownerId })));
  const made = await tx(pool, async db => {
    if (key) await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const again = key && (await db.query('SELECT id, created_by FROM public.prospects WHERE request_key = $1', [key])).rows[0];
    if (again) { if (again.created_by !== req.user.id) throw new Refusal(409, 'Please open the form again'); return { id: again.id as string, isNew: false }; }
    const owner = await ablePerson(db, ownerId, req.user.demoGroup);
    if (b.anyway !== true) {
      const x = await similar(db, f.organisation, req.user.demoGroup);
      if (x.clients.length || x.prospects.length) throw new Refusal(409, x.prospects.length ? `${x.prospects[0].name} is already a prospect${x.prospects[0].owner ? ` of ${x.prospects[0].owner}` : ''}.` : `${x.clients[0].name} is already a client${x.clients[0].archived ? ', archived' : ''}.`, { similar: true });
    }
    const row: Record<string, any> = { ...f, owner_id: owner.id, request_key: key, demo_group: req.user.demoGroup ?? null, created_by: req.user.id }, cols = Object.keys(row);
    const id = (await db.query(`INSERT INTO public.prospects (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(row))).rows[0].id as string;
    await event(db, 'prospect_id', id, 1, 'added', req.user.id);
    return { id, isNew: true };
  });
  if (made.isNew) {
    const n = (await pool.query('SELECT id, number, organisation FROM public.prospects WHERE id = $1', [made.id])).rows[0]; await audit(pool, req, 'prospect_added', n);
    await notify(pool, { to: [ownerId], actorId: req.user.id, type: 'assignment', message: `${own(req).name} gave you the prospect ${f.organisation}. Next step: ${f.next_step}, ${f.next_on}` });
  }
  res.status(made.isNew ? 201 : 200).json(await full(pool, req, s, made.id));
}));
router.get('/:id', handle(async (req, res, pool) => res.json(await full(pool, req, await loadSalesSettings(pool)))));
router.patch('/:id', handle(async (req, res, pool) => {
  const b = req.body ?? {}, f = details(b), { s } = await change(pool, req, 'work', 'edited', async (_db, p) => { const v = valueOf(b, p.valueVisible), was = p as any, name: Record<string, string> = { contact_name: 'contactName', contact_phone: 'contactPhone', contact_email: 'contactEmail', one_time: 'oneTime' }, set = { ...f, ...v } as Record<string, any>;
    // the history names what changed; amounts themselves stay out of it, because the history is read by people who may not see them
    return { set, changes: { fields: Object.keys(set).filter(k => JSON.stringify(set[k] ?? null) !== JSON.stringify(was[name[k] ?? k] ?? null)) } }; });
  res.json(await full(pool, req, s));
}));
router.post('/:id/activity', handle(async (req, res, pool) => {
  const b = req.body ?? {}, kind = b.kind, summary = safeText(b.summary, 2000), stage = b.stage || null, next = nextOf(b), day = pastDay(b.happenedOn, 'Choose the day it happened: today or earlier');
  if (!['call', 'meeting', 'message', 'note'].includes(kind)) throw new Refusal(400, 'Choose what happened');
  if (!summary) throw new Refusal(400, 'Write what was said or done');
  if (stage && !OPEN_STAGES.includes(stage)) throw new Refusal(400, 'Use Won or Lost to close a prospect');
  const { s } = await change(pool, req, 'work', stage ? 'moved' : 'contacted', async (db, p) => {
    await db.query('INSERT INTO public.prospect_activities (prospect_id, kind, happened_on, people, summary, recorded_by) VALUES ($1, $2, $3, $4, $5, $6)', [p.id, kind, day, safeText(b.people, 300), summary, req.user.id]);
    const moved = stage && stage !== p.stage;
    return { set: { ...next, ...(moved ? { stage, stage_since: new Date() } : {}) }, changes: { ...(moved ? { stage: { from: p.stage, to: stage } } : {}), next_on: { from: p.nextOn, to: next.next_on } } };
  });
  res.status(201).json(await full(pool, req, s));
}));
router.post('/:id/move', handle(async (req, res, pool) => {
  const b = req.body ?? {}; if (!OPEN_STAGES.includes(b.stage)) throw new Refusal(400, 'Choose a stage');
  const next = nextOf(b), { s } = await change(pool, req, 'work', 'moved', async (_db, p) => ({ set: { ...next, ...(b.stage !== p.stage ? { stage: b.stage, stage_since: new Date() } : {}) }, changes: { stage: { from: p.stage, to: b.stage }, next_on: { from: p.nextOn, to: next.next_on } } }));
  res.json(await full(pool, req, s));
}));
router.post('/:id/owner', handle(async (req, res, pool) => {
  let to = { id: '', name: '' }; const note = safeText(req.body?.note, 500);
  const { p, s } = await change(pool, req, 'assign', 'reassigned', async (db, p) => { to = await ablePerson(db, req.body?.ownerId, req.user.demoGroup); if (to.id === p.ownerId) throw new Refusal(400, `${to.name} is already the owner`); return { set: { owner_id: to.id }, note, changes: { owner_id: { from: p.ownerId, to: to.id } } }; });
  await notify(pool, { to: [to.id], actorId: req.user.id, type: 'assignment', message: `${own(req).name} gave you the prospect ${p.organisation}. Next step: ${p.nextStep}, ${p.nextOn}` });
  await notify(pool, { to: [p.ownerId], actorId: req.user.id, type: 'status_change', message: `${to.name} now looks after the prospect ${p.organisation}` });
  res.json(await full(pool, req, s));
}));
router.post('/:id/close', handle(async (req, res, pool) => {
  const b = req.body ?? {}, won = b.outcome === 'won', note = safeText(b.note, 1000), day = pastDay(b.closedOn, 'Choose the day it was decided: today or earlier');
  if (!won && b.outcome !== 'lost') throw new Refusal(400, 'Choose won or lost');
  if (!won && !LOST.includes(b.lostKind)) throw new Refusal(400, 'Choose why it was lost');
  const { p, s } = await change(pool, req, 'work', won ? 'won' : 'lost', async (db, p) => {
    if (day < businessDay(new Date(p.createdAt))) throw new Refusal(400, 'The decision cannot be earlier than the prospect');
    if (won) await db.query(`UPDATE public.proposals SET status = 'accepted', answered_on = GREATEST($2::date, sent_on), version = version + 1 WHERE id = (SELECT id FROM public.proposals WHERE prospect_id = $1 AND status = 'sent' ORDER BY created_at DESC LIMIT 1)`, [p.id, day]);
    return { set: { stage: b.outcome, stage_since: new Date(), closed_on: day, lost_kind: won ? null : b.lostKind, close_note: note, ...valueOf(b, p.valueVisible) }, note, changes: { stage: { from: p.stage, to: b.outcome } } };
  });
  if (won) await notify(pool, { to: await leaders(pool, req), actorId: req.user.id, type: 'status_change', message: `Won: ${p.organisation}. Please confirm the client and the first project on the Sales page.` });
  res.json(await full(pool, req, s));
}));
const leaders = async (pool: Pool, req: any) => (await pool.query(`SELECT id FROM public.users WHERE is_active AND role IN ('admin', 'super_admin') AND demo_group IS NOT DISTINCT FROM $1::text`, [req.user.demoGroup ?? null])).rows.map(r => r.id as string);
router.post('/:id/reopen', handle(async (req, res, pool) => {
  const next = nextOf(req.body ?? {}), { s } = await change(pool, req, 'reopen', 'reopened', async (db, p) => { if (p.ownerId) await ablePerson(db, p.ownerId, req.user.demoGroup); return { set: { ...next, stage: 'contacted', stage_since: new Date(), closed_on: null, lost_kind: null, close_note: null }, note: safeText(req.body?.note, 500), changes: { stage: { from: 'lost', to: 'contacted' } } }; });
  res.json(await full(pool, req, s));
}));

// ---- proposals ----
const readProposal = (b: any, may: boolean) => {
  const title = safeText(b.title, 200), link = safeText(b.link, 1000); if (!title) throw new Refusal(400, 'Name the proposal');
  if (link && !/^https?:\/\/\S+$/i.test(link)) throw new Refusal(400, 'The link has to start with http:// or https://');
  return { title, link, ...valueOf(b, may) } as Record<string, any>;
};
const findProposal = async (db: Db, p: Prospect, id: string) => { const x = UUID.test(id) ? (await db.query('SELECT * FROM public.proposals WHERE id = $1 AND prospect_id = $2 FOR UPDATE', [id, p.id])).rows[0] : null; if (!x) throw new Refusal(404, 'Proposal not found'); return x; };
router.post('/:id/proposals', handle(async (req, res, pool) => {
  const { s } = await change(pool, req, 'work', 'proposal_drafted', async (db, p) => {
    const f = readProposal(req.body ?? {}, p.valueVisible), cols = Object.keys(f);
    await db.query(`INSERT INTO public.proposals (${cols.join(', ')}, prospect_id, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, $${cols.length + 2})`, [...Object.values(f), p.id, req.user.id]);
    return { note: f.title };
  });
  res.status(201).json(await full(pool, req, s));
}));
router.patch('/:id/proposals/:proposalId', handle(async (req, res, pool) => {
  const { s } = await change(pool, req, 'work', 'proposal_changed', async (db, p) => {
    const x = await findProposal(db, p, req.params.proposalId), f = readProposal(req.body ?? {}, p.valueVisible), cols = Object.keys(f); if (x.status !== 'draft') throw new Refusal(409, 'This proposal was already sent. Withdraw it and write a new one.');
    await db.query(`UPDATE public.proposals SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, version = version + 1 WHERE id = $1`, [x.id, ...Object.values(f)]);
    return { note: f.title };
  });
  res.json(await full(pool, req, s));
}));
/** "Sent" means that a person sent it. IGT OS sends nothing. The prospect moves to Proposal and gets a day to follow up. */
router.post('/:id/proposals/:proposalId/status', handle(async (req, res, pool) => {
  const b = req.body ?? {}, to = b.status as string, from = ({ sent: ['draft'], accepted: ['sent'], declined: ['sent'], withdrawn: ['draft', 'sent'] } as Record<string, string[]>)[to]; if (!from) throw new Refusal(400, 'Choose what happened with the proposal');
  const day = pastDay(b.day, 'Choose a day: today or earlier'), note = safeText(b.note, 500);
  const { s } = await change(pool, req, 'work', `proposal_${to}`, async (db, p) => {
    const x = await findProposal(db, p, req.params.proposalId); if (!from.includes(x.status)) throw new Refusal(409, 'Somebody else changed this proposal meanwhile. Look at it again.');
    if (to === 'sent') {
      const until = b.validUntil ? dayIn(b.validUntil, 'The proposal has to be valid after the day it was sent', day, addDays(day, 365)) : null, next = nextOf(b);
      await db.query(`UPDATE public.proposals SET status = 'sent', sent_on = $2, valid_until = $3, version = version + 1 WHERE id = $1`, [x.id, day, until]);
      return { set: { ...next, ...(['prospect', 'contacted', 'discovery'].includes(p.stage) ? { stage: 'proposal', stage_since: new Date() } : {}) }, note: x.title, changes: { next_on: { from: p.nextOn, to: next.next_on } } };
    }
    if (to !== 'withdrawn' && day < x.sent_on) throw new Refusal(400, 'The answer cannot be earlier than the day it was sent');
    await db.query(`UPDATE public.proposals SET status = $2, answered_on = $3, answer_note = $4, version = version + 1 WHERE id = $1`, [x.id, to, to === 'withdrawn' ? null : day, note]);
    return { note: note ? `${x.title}: ${note}` : x.title };
  });
  res.json(await full(pool, req, s));
}));

// ---- a won prospect becomes a client, once a person confirms it ----
router.get('/:id/set-up', handle(async (req, res, pool) => {
  const p = await one(pool, req, await loadSalesSettings(pool)); if (!p.rights.setUp) throw new Refusal(p.setUpAt ? 409 : 403, p.setUpAt ? 'This client is already set up' : 'Leadership sets up a won client');
  const x = await similar(pool, p.organisation, req.user.demoGroup, p.id), used = new Set((await pool.query('SELECT short_code FROM public.clients')).rows.map(r => r.short_code));
  const letters = p.organisation.toUpperCase().replace(/[^A-Z]/g, ''), base = (letters.slice(0, 1) + letters.slice(1).replace(/[AEIOU]/g, '') + letters.slice(1) + 'XXXX').slice(0, 4); let code = base;
  for (let i = 2; used.has(code) && i < 100; i++) code = `${base.slice(0, i < 10 ? 3 : 2)}${i}`;
  res.json({ similar: x.clients, code, workflow: p.services.includes('website') ? 'website' : p.services.includes('performance_marketing') ? 'campaign' : p.services.includes('video') ? 'video' : p.services.includes('design') ? 'design' : 'general' });
}));
router.post('/:id/set-up', handle(async (req, res, pool) => {
  const b = req.body ?? {}, made: { client?: any; project?: any; isNew?: boolean; noOwner?: string | null } = {}, ownerReason = safeText(b.ownerReason, 500);
  if (!!b.clientId === !!b.newClient) throw new Refusal(400, 'Choose a client that exists, or enter a new one');
  const { p, s } = await change(pool, req, 'setUp', 'set_up', async (db, p) => {
    if (b.clientId) {
      made.client = UUID.test(b.clientId) ? (await db.query('SELECT id, name, engagement_status FROM public.clients WHERE id = $1 AND archived_at IS NULL AND ($2::boolean OR NOT COALESCE(is_test_fixture, false)) FOR UPDATE', [b.clientId, req.user.demoGroup === 'fixture'])).rows[0] : null;
      if (!made.client) throw new Refusal(400, 'Choose a client');
    } else {
      const name = safeText(b.newClient.name, 160), code = String(b.newClient.code || '').trim().toUpperCase(), status = b.newClient.engagement as string;
      if (!name) throw new Refusal(400, 'Enter the name of the client');
      if (!/^[A-Z0-9]{3,4}$/.test(code)) throw new Refusal(400, 'The short code has 3 or 4 letters or digits');
      if (!['Active Retainer', 'Active Project'].includes(status)) throw new Refusal(400, 'Choose whether this is a retainer or a project');
      await db.query(`SELECT pg_advisory_xact_lock(hashtext('client-from-sales'))`);
      const like = (await similar(db, name, req.user.demoGroup, p.id)).clients; if (like.length && b.newClient.anyway !== true) throw new Refusal(409, `${like[0].name} is already a client${like[0].archived ? ', archived' : ''}. Link it, or confirm that this is a different company.`, { similar: like });
      if ((await db.query('SELECT 1 FROM public.clients WHERE short_code = $1', [code])).rowCount) throw new Refusal(409, `The short code ${code} is already used`);
      made.isNew = true; // a client made by a demo person is a test client wherever real people work; in the isolated demo it is an ordinary fictional one
      made.client = (await db.query(`INSERT INTO public.clients (name, short_code, category, primary_contact_name, primary_contact_email, primary_contact_phone, engagement_status, contract_status, engagement_confirmed_on, data_source, source_reference, is_test_fixture)
        VALUES ($1, $2, 'other', $3, $4, $5, $6, $7::contract_status, $8, 'sales', $9, $10::boolean AND EXISTS (SELECT 1 FROM public.users WHERE demo_group IS NULL)) RETURNING id, name, engagement_status`, [name, code, p.contactName, p.contactEmail, p.contactPhone, status, CONTRACT_MIRROR[status as keyof typeof CONTRACT_MIRROR], businessDay(), `Prospect ${p.number}`, req.user.demoGroup === 'fixture'])).rows[0];
    }
    if (b.ownerId) { const person = await ablePerson(db, b.ownerId, req.user.demoGroup); await setOwner(db, { clientId: made.client.id, fn: 'account_owner', userId: person.id, from: businessDay(), reason: 'Set when the client was won', actorId: req.user.id }); }
    if (b.project) {
      const x = b.project, name = safeText(x.name, 200), workflow = x.workflow, target = isDay(x.targetDate) ? x.targetDate as string : null; if (!name) throw new Refusal(400, 'Name the first project');
      if (!WORKFLOW_NAMES.includes(workflow)) throw new Refusal(400, 'Choose the kind of project');
      if (!target || target < businessDay()) throw new Refusal(400, 'Choose the target date of the project');
      const lead = await ablePerson(db, x.leadId, req.user.demoGroup), problem = await projectProblem(db as any, made.client.id, { leadId: lead.id }, true); if (problem) throw new Refusal(400, problem);
      made.noOwner = await ownerProblem(db, made.client.id); if (made.noOwner && !ownerReason) throw new Refusal(409, `${made.client.name} has no confirmed owner. Choose one, or write why this cannot wait.`, { ownerNeeded: true });
      made.project = (await db.query(`INSERT INTO public.projects (client_id, name, description, status, start_date, target_date, lead_id, created_by, workflow) VALUES ($1, $2, $3, 'active', $4, $5, $6, $7, $8) RETURNING id, name`, [made.client.id, name, p.need, businessDay(), target, lead.id, req.user.id, workflow])).rows[0];
      await createStages(db as any, made.project.id, workflow, lead.id, target);
      await db.query(`INSERT INTO public.project_events (project_id, event_type, note, actor_id) VALUES ($1, 'created', $2, $3)`, [made.project.id, `Project created from prospect ${p.number}`, req.user.id]);
      made.project.leadId = lead.id;
    }
    return { set: { client_id: made.client.id, project_id: made.project?.id ?? null, set_up_at: new Date() }, note: [made.isNew ? `New client: ${made.client.name}` : `Linked to ${made.client.name}`, made.project && `project ${made.project.name}`].filter(Boolean).join(', ') };
  });
  const by = { actorId: req.user.id, actorName: own(req).name, clientName: made.client.name };
  if (made.isNew) await logAudit(pool, { ...by, action: 'client_created', entity: 'Client', entityRef: made.client.name, entityId: made.client.id, meta: { from: `Prospect ${p.number}`, engagement: made.client.engagement_status } });
  if (made.project) { await logAudit(pool, { ...by, action: 'project_created', entity: 'Project', entityRef: made.project.name, entityId: made.project.id, meta: { from: `Prospect ${p.number}`, ...(made.noOwner ? { withoutOwner: ownerReason } : {}) } }); await notify(pool, { to: [made.project.leadId], actorId: req.user.id, type: 'assignment', message: `You lead the new project ${made.project.name} for ${made.client.name}` }); }
  if (b.ownerId) await notify(pool, { to: [b.ownerId], actorId: req.user.id, type: 'assignment', message: `You are now responsible for ${made.client.name}` });
  res.json(await full(pool, req, s));
}));
export default router;
