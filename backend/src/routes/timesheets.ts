import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { canSeePeople, isStaffRole, peopleScope, scopeArgs, scopeSql } from '../lib/access';
import { canAccessClient } from '../lib/clientAccess';
import { logAudit } from '../lib/auditLog';
import { notify } from '../lib/notify';
import { addDays, addMonths, businessDay, isDay, isMonth } from '../lib/businessDate';
import { Db, loadPolicy } from '../lib/hrPolicy';
import { clip, handle, mayDecide, own, personInScope, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';

// A timesheet is one week (Monday to Sunday) of the time the task timers already recorded, so nobody types it twice. A person adds only work that
// had no task, and corrects a timer that ran too long or too short with a reason. Corrections change the recorded time when the week is approved.
const router = Router();
router.use(requireAuth, VIEW_ONLY);
const monday = (d: string) => addDays(d, -((new Date(d).getUTCDay() + 6) % 7));
const DAY = `(l.started_at AT TIME ZONE 'Asia/Kolkata')::date`;
const ENTRIES = `SELECT 'timer' AS kind, l.id, to_char(${DAY}, 'YYYY-MM-DD') AS date, l.user_id AS "userId", l.task_id AS "taskId", t.title, t.client_id AS "clientId", c.name AS "clientName", p.name AS "projectName", COALESCE(l.corrected_minutes, l.duration_minutes, 0) AS minutes,
      COALESCE(l.recorded_minutes, l.duration_minutes, 0) AS "recordedMinutes", l.correction_reason AS "correctionReason", l.note, l.started_at AS "startedAt", l.ended_at IS NULL AS running
    FROM public.time_logs l JOIN public.tasks t ON t.id = l.task_id LEFT JOIN public.clients c ON c.id = t.client_id LEFT JOIN public.projects p ON p.id = t.project_id WHERE l.user_id = ANY($1) AND ${DAY} BETWEEN $2 AND $3
  UNION ALL SELECT 'added', w.id, to_char(w.date, 'YYYY-MM-DD'), w.user_id, NULL, w.description, w.client_id, c.name, p.name, w.minutes, w.minutes, NULL, NULL, w.created_at, false
    FROM public.work_entries w LEFT JOIN public.clients c ON c.id = w.client_id LEFT JOIN public.projects p ON p.id = w.project_id WHERE w.user_id = ANY($1) AND w.date BETWEEN $2 AND $3`;
const entries = async (db: Db, ids: string[], from: string, to: string) => (await db.query(`SELECT * FROM (${ENTRIES}) x ORDER BY date, "startedAt"`, [ids, from, to])).rows;
const sum = (rows: any[]) => rows.reduce((n, r) => n + (r.running ? 0 : Number(r.minutes)), 0);
const sheetOf = async (db: Db, userId: string, week: string) => (await db.query(`SELECT s.id, s.status, s.minutes, s.note, s.submitted_at AS "submittedAt", s.decided_at AS "decidedAt", s.decision_note AS "decisionNote", d.name AS "decidedByName" FROM public.timesheets s LEFT JOIN public.users d ON d.id = s.decided_by WHERE s.user_id = $1 AND s.week_start = $2`, [userId, week])).rows[0] ?? null;
const weekParam = (v: unknown) => { const w = v ? v : businessDay(); if (!isDay(w)) throw new Refusal(400, 'Choose a week'); return monday(w); };
/** An approved or submitted week is fixed; a returned one is open again. */
async function assertOpen(db: Db, userId: string, day: string) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('timesheet:' || $1))`, [userId]);
  const s = await sheetOf(db, userId, monday(day));
  if (s && s.status !== 'returned') throw new Refusal(409, s.status === 'approved' ? 'This week is already approved' : 'This week is waiting for approval. Ask for it to be returned first.');
}

router.get('/week', handle(async (req, res, pool) => {
  const week = weekParam(req.query.week), who = await personInScope(pool, req.user, clip(req.query.userId, 20) ?? req.user.id);
  if (!who) throw new Refusal(404, 'Employee not found');
  const rows = await entries(pool, [who.id], week, addDays(week, 6)), sheet = await sheetOf(pool, who.id, week), p = await loadPolicy(pool), mine = who.id === req.user.id;
  res.json({ userId: who.id, name: who.name, week, today: businessDay(), entries: rows, minutes: sum(rows), sheet, open: mine && (!sheet || sheet.status === 'returned'), canDecide: mayDecide(req.user, who, p.heads_decide_timesheets), changedSince: !!sheet && sheet.status === 'submitted' && sheet.minutes !== sum(rows) });
}));

// GET /month - totals by day, client and project for one person
router.get('/month', handle(async (req, res, pool) => {
  const month = req.query.month || businessDay().slice(0, 7);
  if (!isMonth(month)) throw new Refusal(400, 'Choose a month');
  const who = await personInScope(pool, req.user, clip(req.query.userId, 20) ?? req.user.id), from = `${month}-01`, to = addDays(addMonths(from, 1), -1);
  if (!who) throw new Refusal(404, 'Employee not found');
  const rows = (await entries(pool, [who.id], from, to)).filter(r => !r.running), by = (f: (r: any) => string) => Object.entries(rows.reduce((m: Record<string, number>, r) => ({ ...m, [f(r)]: (m[f(r)] ?? 0) + Number(r.minutes) }), {})).map(([name, minutes]) => ({ name, minutes })).sort((a, b) => b.minutes - a.minutes);
  const weeks = (await pool.query('SELECT week_start AS week, status FROM public.timesheets WHERE user_id = $1 AND week_start BETWEEN $2 AND $3 ORDER BY 1', [who.id, monday(from), to])).rows;
  res.json({ userId: who.id, name: who.name, month, minutes: sum(rows), days: new Set(rows.map(r => r.date)).size, clients: by(r => r.clientName ?? 'No client'), projects: by(r => (r.projectName ? `${r.projectName}` : 'No project')), weeks });
}));

// GET /review - submitted and recently decided weeks the caller may decide
router.get('/review', handle(async (req, res, pool) => {
  const p = await loadPolicy(pool), scope = scopeArgs(req.user);
  if (scope[0] === 'self' || (scope[0] === 'department' && !p.heads_decide_timesheets)) return res.json({ allowed: false, sheets: [] });
  res.json({ allowed: true, sheets: (await pool.query(`SELECT s.id, s.user_id AS "userId", u.name, u.department::text AS department, s.week_start AS week, s.status, s.minutes, s.note, s.submitted_at AS "submittedAt", s.decided_at AS "decidedAt" FROM public.timesheets s JOIN public.users u ON u.id = s.user_id
     WHERE ${scopeSql('u', 1)} AND u.id <> $2 AND (s.status = 'submitted' OR s.decided_at > now() - interval '30 days') ORDER BY (s.status = 'submitted') DESC, s.week_start DESC, u.name LIMIT 200`, scope)).rows });
}));

// Work without a task: a client meeting, training, internal work
router.post('/entries', handle(async (req, res, pool) => {
  const b = req.body ?? {}, text = clip(b.description, 300), minutes = Number(b.minutes);
  if (!isDay(b.date) || b.date > businessDay()) throw new Refusal(400, 'Choose today or an earlier date');
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new Refusal(400, 'Enter between 1 minute and 24 hours');
  if (!text) throw new Refusal(400, 'Write what you worked on');
  let clientId = b.clientId || null; const projectId = b.projectId || null;
  if (projectId) {
    const p = (await pool.query('SELECT client_id FROM public.projects WHERE id = $1', [projectId])).rows[0];
    if (!p || (clientId && p.client_id !== clientId)) throw new Refusal(400, 'This project belongs to a different client');
    clientId = p.client_id;
  }
  if (clientId && !(await canAccessClient(pool, req.user, clientId))) throw new Refusal(403, 'You do not work with this client');
  const id = await tx(pool, async db => { await assertOpen(db, req.user.id, b.date); return (await db.query('INSERT INTO public.work_entries (user_id, date, minutes, client_id, project_id, description) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [req.user.id, b.date, minutes, clientId, projectId, text])).rows[0].id; });
  res.status(201).json({ id });
}));
router.delete('/entries/:id', handle(async (req, res, pool) => {
  await tx(pool, async db => {
    const e = (await db.query('SELECT date FROM public.work_entries WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id])).rows[0];
    if (!e) throw new Refusal(404, 'Entry not found');
    await assertOpen(db, req.user.id, e.date); await db.query('DELETE FROM public.work_entries WHERE id = $1', [req.params.id]);
  });
  res.json({ ok: true });
}));
// PATCH /timers/:id - the right duration of one of my own timers. null takes the correction back.
router.patch('/timers/:id', handle(async (req, res, pool) => {
  const minutes = req.body?.minutes === null ? null : Number(req.body?.minutes), reason = clip(req.body?.reason, 500);
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440)) throw new Refusal(400, 'Enter between 0 minutes and 24 hours');
  if (minutes !== null && !reason) throw new Refusal(400, 'Write why the recorded time is wrong');
  const l = await tx(pool, async db => {
    const row = (await db.query(`SELECT l.*, to_char(${DAY}, 'YYYY-MM-DD') AS day, t.title FROM public.time_logs l JOIN public.tasks t ON t.id = l.task_id WHERE l.id = $1 AND l.user_id = $2`, [req.params.id, req.user.id])).rows[0];
    if (!row) throw new Refusal(404, 'Timer not found');
    if (!row.ended_at) throw new Refusal(409, 'Stop the timer first');
    await assertOpen(db, req.user.id, row.day);
    await db.query('UPDATE public.time_logs SET corrected_minutes = $2, correction_reason = $3 WHERE id = $1', [row.id, minutes, minutes === null ? null : reason]);
    return row;
  });
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: minutes === null ? 'time_correction_removed' : 'time_correction_entered', entity: 'Timesheet', entityRef: l.title, entityId: l.id, meta: { recorded: l.duration_minutes, corrected: minutes, reason } });
  res.json({ ok: true });
}));

router.post('/submit', handle(async (req, res, pool) => {
  const week = weekParam(req.body?.week), me = own(req), note = clip(req.body?.note, 500);
  if (week > businessDay()) throw new Refusal(400, 'This week has not started');
  const minutes = await tx(pool, async db => {
    await assertOpen(db, me.id, week);
    const rows = await entries(db, [me.id], week, addDays(week, 6)), n = sum(rows);
    if (rows.some(r => r.running)) throw new Refusal(409, 'A timer is still running. Stop it first.');
    if (!n) throw new Refusal(409, 'There is no time to submit for this week');
    await db.query(`INSERT INTO public.timesheets (user_id, week_start, status, minutes, note) VALUES ($1, $2, 'submitted', $3, $4) ON CONFLICT (user_id, week_start) DO UPDATE SET status = 'submitted', minutes = $3, note = $4, submitted_at = now(), decided_by = NULL, decided_at = NULL, decision_note = NULL`, [me.id, week, n, note]);
    return n;
  });
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: 'timesheet_submitted', entity: 'Timesheet', entityRef: `${me.name}, week of ${week}`, entityId: me.id, meta: { minutes } });
  const p = await loadPolicy(pool);
  const to = await pool.query(`SELECT u.id FROM public.users u, public.users me WHERE me.id = $1 AND u.is_active AND u.demo_group IS NOT DISTINCT FROM me.demo_group AND ((u.id = me.reporting_manager_id AND u.role IN ('admin', 'super_admin', 'ops')) OR ($2 AND u.is_head_of_department AND u.department = me.department) OR (u.department::text = 'hr' AND u.role <> 'viewer'))`, [me.id, p.heads_decide_timesheets === true]);
  await notify(pool, { to: to.rows.map(r => r.id), actorId: me.id, type: 'status_change', message: `${me.name} submitted a timesheet for the week of ${week}` });
  res.json({ ok: true, minutes });
}));

// POST /:id/decision - approve the total the reviewer saw, or return it with a reason. An approved week can be returned too.
router.post('/:id/decision', handle(async (req, res, pool) => {
  const { status, minutes } = req.body ?? {}, note = clip(req.body?.note, 500), me = own(req);
  if (!['approved', 'returned'].includes(status)) throw new Refusal(400, 'status must be approved or returned');
  if (status === 'returned' && !note) throw new Refusal(400, 'Write what needs to change');
  const s = await tx(pool, async db => {
    const row = (await db.query('SELECT * FROM public.timesheets WHERE id = $1', [req.params.id])).rows[0], who = row && await personInScope(db, req.user, row.user_id);
    if (!who) throw new Refusal(404, 'Timesheet not found');
    if (who.id === me.id) throw new Refusal(403, 'You cannot decide your own timesheet');
    if (!mayDecide(req.user, who, (await loadPolicy(db)).heads_decide_timesheets)) throw new Refusal(403, 'Forbidden');
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('timesheet:' || $1))`, [who.id]);
    const cur = (await db.query('SELECT status FROM public.timesheets WHERE id = $1 FOR UPDATE', [row.id])).rows[0].status;
    if (status === 'approved' ? cur !== 'submitted' : cur === 'returned') throw new Refusal(409, `This timesheet is already ${cur}`);
    const now = await entries(db, [who.id], row.week_start, addDays(row.week_start, 6)), total = sum(now);
    if (status === 'approved') {
      if (now.some(r => r.running)) throw new Refusal(409, 'A timer for this week is still running');
      if (Number(minutes) !== total) throw new Refusal(409, 'The time has changed since you opened it. Check it again.', { minutes: total });
      await db.query(`UPDATE public.time_logs l SET recorded_minutes = COALESCE(recorded_minutes, duration_minutes), duration_minutes = corrected_minutes, corrected_minutes = NULL WHERE l.user_id = $1 AND ${DAY} BETWEEN $2 AND $3 AND corrected_minutes IS NOT NULL`, [who.id, row.week_start, addDays(row.week_start, 6)]);
    }
    await db.query('UPDATE public.timesheets SET status = $2, minutes = $3, decided_by = $4, decided_at = now(), decision_note = $5 WHERE id = $1', [row.id, status, total, me.id, note]);
    return { ...row, name: who.name, total };
  });
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: `timesheet_${status}`, entity: 'Timesheet', entityRef: `${s.name}, week of ${s.week_start}`, entityId: s.user_id, meta: { minutes: s.total, note } });
  await notify(pool, { to: [s.user_id], actorId: me.id, type: 'status_change', message: `Your timesheet for the week of ${s.week_start} was ${status}${note ? `: ${note}` : ''}` });
  res.json({ ok: true });
}));

export default router;
