import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { isLeadershipRole } from '../lib/access';
import { logAudit } from '../lib/auditLog';
import { addDays, businessDay, daysBetween, isDay } from '../lib/businessDate';
import { activity, digestOf, Facts, factsFor, loadSettings, peopleFor, remindTime, reportScope, stateOf } from '../lib/dailyReport';
import { handle, own, Refusal, tx } from '../lib/hrPeople';
import { Db, holidayOn, isWeeklyOff, loadPolicy } from '../lib/hrPolicy';
import { CHANGED } from '../lib/registers';
import { safeText } from '../lib/secretText';

// Daily reports. GET builds them from the records every time, so opening one twice or late never creates anything. Only a confirmation is stored.
const router = Router();
router.use(requireAuth, (req: any, res, next) => (req.user.role === 'viewer' ? res.status(403).json({ error: 'View-only accounts have no daily report' }) : next()));
const BACK = 7; // days a report can still be confirmed or corrected
const theDay = (v: unknown) => { const d = v ?? businessDay(); if (!isDay(d) || d > businessDay()) throw new Refusal(400, 'Choose today or an earlier day'); return d; };
const COLS = `r.user_id, r.version, r.facts, r.digest, r.note, r.confirmed_at AS "confirmedAt"`;
const latest = async (db: Db, ids: string[], day: string): Promise<Map<string, any>> => new Map((await db.query(`SELECT DISTINCT ON (r.user_id) ${COLS} FROM public.daily_reports r WHERE r.user_id = ANY($1) AND r.day = $2 ORDER BY r.user_id, r.version DESC`, [ids, day])).rows.map(r => [r.user_id, r]));

async function one(db: Db, me: any, userId: string, day: string) {
  const [person] = await peopleFor(db, me, day, userId); if (!person) throw new Refusal(404, 'Report not found');
  const [policy, s] = await Promise.all([loadPolicy(db), loadSettings(db)]), facts = (await factsFor(db, [person], day, policy)).get(person.id)!, versions = (await db.query(`SELECT ${COLS} FROM public.daily_reports r WHERE r.user_id = $1 AND r.day = $2 ORDER BY r.version DESC`, [person.id, day])).rows, last = versions[0], mine = person.id === me.id;
  return { day, today: businessDay(), person: { id: person.id, name: person.name, department: person.department }, mine, facts, digest: digestOf(facts), empty: !activity(facts), state: stateOf(facts, last, s.startsOn), canConfirm: mine && daysBetween(day, businessDay()) <= BACK,
    confirmed: last ? { version: last.version, note: last.note, at: last.confirmedAt, facts: last.facts } : null, versions: versions.map(v => ({ version: v.version, note: v.note, at: v.confirmedAt })) };
}
router.get('/me', handle(async (req, res, pool) => {
  const day = theDay(req.query.day), r = await one(pool, req.user, req.user.id, day);
  if (day !== businessDay()) return res.json(r);
  const p = await loadPolicy(pool); let before = addDays(day, -1); for (let i = 0; i < BACK - 1 && (isWeeklyOff(p, before) || holidayOn(p, before)); i++) before = addDays(before, -1); // the last working day, in case it was forgotten
  res.json({ ...r, earlier: req.user.role !== 'super_admin' && (await one(pool, req.user, req.user.id, before)).state === 'missing' ? before : null });
}));

// GET /mine - the last two weeks of my own reports, to find a day that is still open
router.get('/mine', handle(async (req, res, pool) => {
  const today = businessDay(), policy = await loadPolicy(pool), s = await loadSettings(pool), [person] = await peopleFor(pool, req.user, today, req.user.id), days = Array.from({ length: 14 }, (_, i) => addDays(today, -i));
  const out = [];
  for (const day of days) { // one after another: a page of history must not take every database connection
    const f = (await factsFor(pool, [person], day, policy)).get(person.id)!, last = (await latest(pool, [person.id], day)).get(person.id);
    out.push({ day, state: stateOf(f, last, s.startsOn), version: last?.version ?? null, canConfirm: daysBetween(day, today) <= BACK, ...counts(f), label: f.attendance?.label ?? null });
  }
  res.json({ today, days: out });
}));
const counts = (f: Facts) => ({ finished: f.finished.length, submitted: f.submitted.length, posts: f.posts.length, blocked: f.now ? f.now.blocked.length : f.blocked.length, minutes: f.time?.minutes ?? null });

// GET /team?day= - for department heads (their department) and for operations and leadership (everybody). In order of names: this is not a ranking.
router.get('/team', handle(async (req, res, pool) => {
  if (reportScope(req.user) === 'self') throw new Refusal(403, 'Department heads, operations and leadership read the team summary');
  const day = theDay(req.query.day), [people, policy, s] = await Promise.all([peopleFor(pool, req.user, day), loadPolicy(pool), loadSettings(pool)]), [facts, saved] = await Promise.all([factsFor(pool, people, day, policy), latest(pool, people.map(p => p.id), day)]);
  const rows = people.map(p => { const f = facts.get(p.id)!, last = saved.get(p.id); return { person: { id: p.id, name: p.name, department: p.department }, state: stateOf(f, last, s.startsOn), ...counts(f), note: last?.note ?? null, confirmedAt: last?.confirmedAt ?? null, label: f.attendance?.label ?? null }; });
  // a task done by two people is one finished task
  const all = people.map(p => facts.get(p.id)!), join = (pick: (f: Facts) => any[]) => { const m = new Map<string, any>(); people.forEach((p, i) => pick(all[i]).forEach(l => { const old = m.get(l.id); m.set(l.id, old ? { ...old, people: [...old.people, p.name] } : { id: l.id, title: l.title, client: l.client, reason: l.reason ?? null, what: l.what ?? null, people: [p.name] }); })); return [...m.values()]; };
  const count = (...x: string[]) => rows.filter(r => x.includes(r.state)).length;
  res.json({ day, today: businessDay(), scope: reportScope(req.user), people: rows, live: day === businessDay(),
    digest: { finished: join(f => f.finished), submitted: join(f => f.submitted), posts: join(f => f.posts), blocked: join(f => (f.now ? f.now.blocked : f.blocked)), promises: join(f => f.promises), confirmed: count('confirmed', 'changed'), open: count('draft'), missing: count('missing'), away: count('away'), nothing: count('none') } });
}));

const mayset = (req: any) => { if (!isLeadershipRole(req.user.role)) throw new Refusal(403, 'Leadership sets the reminder'); };
router.get('/settings', handle(async (req, res, pool) => { mayset(req); const s = await loadSettings(pool), p = await loadPolicy(pool); res.json({ ...s, workEnd: p.work_end, effective: remindTime(s, p) }); }));
router.put('/settings', handle(async (req, res, pool) => {
  mayset(req); const { reminders, remindAt } = req.body ?? {};
  if (typeof reminders !== 'boolean') throw new Refusal(400, 'Say whether people are reminded');
  if (remindAt != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(remindAt)) throw new Refusal(400, 'Enter a time such as 18:00');
  const before = await loadSettings(pool);
  await pool.query('UPDATE public.daily_report_settings SET reminders = $1, remind_at = $2, updated_by = $3, updated_at = now()', [reminders, remindAt ?? null, req.user.id]);
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'daily_report_settings_changed', entity: 'Daily report', entityRef: 'Reminder', entityId: 'settings', meta: { reminders, remindAt: remindAt ?? null, before } });
  const s = await loadSettings(pool), p = await loadPolicy(pool); res.json({ ...s, workEnd: p.work_end, effective: remindTime(s, p) });
}));

// POST /confirm { day, digest, note } - stores what the person saw. The same confirmation sent twice stays one; a change afterwards becomes a new version.
router.post('/confirm', handle(async (req, res, pool) => {
  const day = theDay(req.body?.day), note = safeText(req.body?.note, 1000), me = own(req);
  if (daysBetween(day, businessDay()) > BACK) throw new Refusal(409, `A report can be confirmed for ${BACK} days. Ask your manager to note a later correction.`);
  const saved = await tx(pool, async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`daily:${me.id}:${day}`]);
    const [person] = await peopleFor(db, req.user, day, me.id), facts = (await factsFor(db, [person], day)).get(me.id)!, digest = digestOf(facts), last = (await latest(db, [me.id], day)).get(me.id);
    if (req.body?.digest !== digest) throw new Refusal(409, `${CHANGED} Something was recorded after you opened this day.`);
    if (last && last.digest === digest && (last.note ?? null) === note) return null;
    if (!activity(facts) && facts.attendance?.state !== 'present' && !note) throw new Refusal(400, 'Nothing is recorded for this day. Write a note about what you did.');
    await db.query('INSERT INTO public.daily_reports (user_id, day, version, facts, digest, note) VALUES ($1, $2, $3, $4, $5, $6)', [me.id, day, (last?.version ?? 0) + 1, JSON.stringify(facts), digest, note]);
    return (last?.version ?? 0) + 1;
  });
  if (saved) await logAudit(pool, { actorId: me.id, actorName: me.name, action: saved === 1 ? 'daily_report_confirmed' : 'daily_report_amended', entity: 'Daily report', entityRef: day, entityId: `${me.id}:${day}`, meta: { version: saved } });
  res.status(saved ? 201 : 200).json(await one(pool, req.user, me.id, day));
}));
// last, so that the words above are not taken for a person
router.get('/:userId', handle(async (req, res, pool) => { res.json(await one(pool, req.user, req.params.userId, theDay(req.query.day))); }));
export default router;
