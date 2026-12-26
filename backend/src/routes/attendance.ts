import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import { requireAuth } from '../middleware/auth';
import { canSeePeople, peopleScope, scopeArgs, scopeSql } from '../lib/access';
import { addDays, addMonths, businessDay, indiaInstant, isDay, isMonth, minuteOfDay } from '../lib/businessDate';
import { earlyBy, hoursFor, lateBy, loadPolicy } from '../lib/hrPolicy';
import { approvalTotals, monthOf, Person, sameTotals, UNPAID_FORMULA } from '../lib/attendance';
import { clip, handle, mayDecide, own, peopleInScope, personInScope, Refusal, tx, VIEW_ONLY } from '../lib/hrPeople';
import { logAudit } from '../lib/auditLog';
import { notify } from '../lib/notify';
import { postAttendanceAlert } from '../lib/googleChat';
import { postAttendanceAlertDiscord } from '../lib/discord';

const router = Router();

const BREAK_BUFFER_MINUTES = 60;

// A session still open at 06:00 the next morning (or after 16 hours) is a missed clock-out. It is closed so a new day can start, and marked 'auto_closed': its hours are
// not counted anywhere until the person corrects the time. Working past midnight does not close anything.
async function autoCloseStaleSessions(pool: Pool) {
  try {
    await pool.query(
      `UPDATE public.attendance_logs
       SET clock_out = LEAST(NOW(), clock_in + INTERVAL '8 hours'), status = 'auto_closed'
       WHERE clock_out IS NULL AND (clock_in < NOW() - INTERVAL '16 hours' OR (date < CURRENT_DATE AND LOCALTIME >= '06:00'))`
    );
  } catch (err) {
    console.error('Error auto-closing stale attendance sessions:', err);
  }
}
/** The person's working hours under the rules in force now (their shift, or the normal working day). */
async function hoursOf(pool: Pick<Pool, 'query'>, userId: string) {
  const [p, r] = await Promise.all([loadPolicy(pool), pool.query('SELECT shift_id FROM public.employee_records WHERE user_id = $1', [userId])]);
  return hoursFor(p, r.rows[0]?.shift_id);
}
const clockText = (minute: number) => new Date(Date.UTC(2000, 0, 1, 0, minute)).toLocaleTimeString('en-US', { hour: 'numeric', minute: minute % 60 ? '2-digit' : undefined, timeZone: 'UTC' });

// `breaks` defaults to row.breaks (populated by the BREAKS_SUBQUERY list query below) so
// callers that already batched breaks via SQL don't need to pass them again; single-row
// routes (clock-in/break-start/etc.) still pass their own freshly-queried array explicitly.
function serializeAttendance(row: any, breaks: any[] = row.breaks || []) {
  return {
    id: row.id,
    userId: row.user_id,
    date: row.date,
    clockIn: row.clock_in,
    clockOut: row.clock_out,
    status: row.status,
    lateReturn: row.late_return,
    breaks: breaks.map((b: any) => ({
      id: b.id,
      breakStart: b.break_start ?? b.breakStart,
      breakEnd: b.break_end ?? b.breakEnd,
    })),
    isOnBreak: breaks.some((b: any) => !(b.break_end ?? b.breakEnd)),
  };
}

// Aggregates attendance_breaks per log in one query, same pattern as tasks.ts's
// ASSETS_SUBQUERY — avoids an N+1 query per row for what used to be a hardcoded breaks: [].
const BREAKS_SUBQUERY = `
  (SELECT COALESCE(json_agg(json_build_object(
      'id', ab.id, 'breakStart', ab.break_start, 'breakEnd', ab.break_end
    ) ORDER BY ab.break_start), '[]'::json)
   FROM public.attendance_breaks ab WHERE ab.attendance_id = al.id) AS breaks
`;

// GET /active-session — returns current user's open clock-in session and break status
router.get('/active-session', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    await autoCloseStaleSessions(pool);

    const openSession = await pool.query(
      `SELECT * FROM public.attendance_logs WHERE user_id = $1 AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1`,
      [req.user.id]
    );

    if (openSession.rows.length === 0) {
      return res.json({ activeSession: null });
    }

    const session = openSession.rows[0];
    const breaks = await pool.query(
      `SELECT * FROM public.attendance_breaks WHERE attendance_id = $1 ORDER BY break_start ASC`,
      [session.id]
    );

    res.json({
      activeSession: serializeAttendance(session, breaks.rows),
    });
  } catch (error: any) {
    console.error('Error fetching active session:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /clock-in — starts a new session for today.
router.post('/clock-in', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    await autoCloseStaleSessions(pool);

    const openSession = await pool.query(
      `SELECT * FROM public.attendance_logs WHERE user_id = $1 AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1`,
      [req.user.id]
    );
    if (openSession.rows.length > 0) {
      const session = openSession.rows[0];
      const breaks = await pool.query(
        `SELECT * FROM public.attendance_breaks WHERE attendance_id = $1 ORDER BY break_start ASC`,
        [session.id]
      );
      return res.json(serializeAttendance(session, breaks.rows));
    }

    const lastSession = await pool.query(
      `SELECT * FROM public.attendance_logs WHERE user_id = $1 AND date = CURRENT_DATE
       ORDER BY clock_in DESC LIMIT 1`,
      [req.user.id]
    );

    const isFirstSessionToday = lastSession.rows.length === 0;
    const late = isFirstSessionToday ? lateBy(await hoursOf(pool, req.user.id), minuteOfDay(new Date())) : null;
    const status = late ? 'late' : 'present';

    let lateReturn = false;
    if (!isFirstSessionToday && lastSession.rows[0].clock_out) {
      const minutesSinceClockOut = (Date.now() - new Date(lastSession.rows[0].clock_out).getTime()) / 60000;
      lateReturn = minutesSinceClockOut > BREAK_BUFFER_MINUTES;
    }

    const result = await pool.query(
      `INSERT INTO public.attendance_logs (user_id, date, clock_in, status, late_return, late_minutes)
       VALUES ($1, CURRENT_DATE, NOW(), $2, $3, $4)
       RETURNING *`,
      [req.user.id, status, lateReturn, late]
    );

    res.status(201).json(serializeAttendance(result.rows[0], []));
  } catch (error: any) {
    console.error('Error clocking in:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /break-start — starts a break for the active session (Gap 2 Fix)
router.post('/break-start', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const openSession = await pool.query(
      `SELECT * FROM public.attendance_logs WHERE user_id = $1 AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1`,
      [req.user.id]
    );

    if (openSession.rows.length === 0) {
      return res.status(400).json({ error: 'No active clock-in session found to start break' });
    }

    const session = openSession.rows[0];

    // Check if break already open
    const openBreak = await pool.query(
      `SELECT * FROM public.attendance_breaks WHERE attendance_id = $1 AND break_end IS NULL`,
      [session.id]
    );

    if (openBreak.rows.length === 0) {
      await pool.query(
        `INSERT INTO public.attendance_breaks (attendance_id, user_id, break_start)
         VALUES ($1, $2, NOW())`,
        [session.id, req.user.id]
      );
    }

    const breaks = await pool.query(
      `SELECT * FROM public.attendance_breaks WHERE attendance_id = $1 ORDER BY break_start ASC`,
      [session.id]
    );

    res.json(serializeAttendance(session, breaks.rows));
  } catch (error: any) {
    console.error('Error starting break:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /break-end — ends an active break (Gap 2 Fix)
router.post('/break-end', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const openSession = await pool.query(
      `SELECT * FROM public.attendance_logs WHERE user_id = $1 AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1`,
      [req.user.id]
    );

    if (openSession.rows.length === 0) {
      return res.status(400).json({ error: 'No active clock-in session found' });
    }

    const session = openSession.rows[0];

    await pool.query(
      `UPDATE public.attendance_breaks
       SET break_end = NOW()
       WHERE attendance_id = $1 AND break_end IS NULL`,
      [session.id]
    );

    const breaks = await pool.query(
      `SELECT * FROM public.attendance_breaks WHERE attendance_id = $1 ORDER BY break_start ASC`,
      [session.id]
    );

    res.json(serializeAttendance(session, breaks.rows));
  } catch (error: any) {
    console.error('Error ending break:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /clock-out — closes the active entry for today
router.post('/clock-out', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    const openSession = await pool.query(
      `SELECT * FROM public.attendance_logs WHERE user_id = $1 AND clock_out IS NULL ORDER BY clock_in DESC LIMIT 1`,
      [req.user.id]
    );

    if (openSession.rows.length === 0) {
      return res.status(404).json({ error: 'No open attendance entry found for today' });
    }

    const session = openSession.rows[0];

    const hours = await hoursOf(pool, req.user.id);
    const early = earlyBy(hours, minuteOfDay(new Date()), businessDay() > session.date);

    // Close any open break automatically when clocking out
    await pool.query(
      `UPDATE public.attendance_breaks
       SET break_end = NOW()
       WHERE attendance_id = $1 AND break_end IS NULL`,
      [session.id]
    );

    const result = await pool.query(
      `UPDATE public.attendance_logs
       SET clock_out = NOW(), early_minutes = $2
       WHERE id = $1
       RETURNING *`,
      [session.id, early]
    );

    const breaks = await pool.query(
      `SELECT * FROM public.attendance_breaks WHERE attendance_id = $1 ORDER BY break_start ASC`,
      [session.id]
    );

    if (early) {
      const timeStr = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
      const message = `⚠️ ${req.user.name} clocked out at ${timeStr} — before ${clockText(hours.end!)}.`;

      pool.query(
        `INSERT INTO public.notifications (user_id, actor_id, type, message)
         VALUES ($1, $1, 'status_change', $2)`,
        [req.user.id, `Warning: You have been clocked out before ${clockText(hours.end!)}.`]
      ).catch(err => console.error('Error creating early-clockout notification:', err));

      postAttendanceAlert(message).catch(err => console.error('Error posting attendance alert:', err));
      postAttendanceAlertDiscord(message).catch(err => console.error('Error posting Discord attendance alert:', err));
    }

    res.json(serializeAttendance(result.rows[0], breaks.rows));
  } catch (error: any) {
    console.error('Error clocking out:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /me — the logged-in user's own attendance history
router.get('/me', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    await autoCloseStaleSessions(pool);
    const days = Math.min(Number(req.query.days) || 30, 365);
    const result = await pool.query(
      `SELECT al.*, ${BREAKS_SUBQUERY} FROM public.attendance_logs al
       WHERE user_id = $1 AND date >= CURRENT_DATE - $2::int
       ORDER BY date DESC, clock_in DESC`,
      [req.user.id, days]
    );
    res.json(result.rows.map(row => serializeAttendance(row)));
  } catch (error: any) {
    console.error('Error fetching own attendance:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET / — all attendance for admin, operations and HR; own-only otherwise
router.get('/', requireAuth, async (req: Request, res: Response) => {
  const pool: Pool = req.app.locals.pool;
  if (!pool) return res.status(500).json({ error: 'Database not configured' });

  try {
    await autoCloseStaleSessions(pool);
    const { id } = req.user;
    const days = Math.min(Number(req.query.days) || 30, 365);

    let query = '';
    let params: any[] = [];

    if (canSeePeople(req.user)) {
      query = `SELECT al.*, ${BREAKS_SUBQUERY} FROM public.attendance_logs al WHERE date >= CURRENT_DATE - $1::int ORDER BY date DESC, clock_in DESC`;
      params = [days];
    } else {
      query = `SELECT al.*, ${BREAKS_SUBQUERY} FROM public.attendance_logs al WHERE user_id = $1 AND date >= CURRENT_DATE - $2::int ORDER BY date DESC, clock_in DESC`;
      params = [id, days];
    }

    const result = await pool.query(query, params);
    res.json(result.rows.map(row => serializeAttendance(row)));
  } catch (error: any) {
    console.error('Error fetching attendance:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---- months, corrections and approval (M6) ----
const correctionSql = `SELECT c.id, c.user_id AS "userId", u.name, u.department::text AS department, c.date, c.attendance_id AS "attendanceId", c.clock_in AS "clockIn", c.clock_out AS "clockOut", c.original_in AS "originalIn", c.original_out AS "originalOut",
    c.reason, c.status, c.decision_note AS "decisionNote", d.name AS "decidedByName", c.decided_at AS "decidedAt", c.created_at AS "createdAt" FROM public.attendance_corrections c JOIN public.users u ON u.id = c.user_id LEFT JOIN public.users d ON d.id = c.decided_by`;
const monthParam = (v: unknown) => { const m = v === undefined || v === '' ? businessDay().slice(0, 7) : v; if (!isMonth(m)) throw new Refusal(400, 'Choose a month'); return m; };
const approvalsFor = async (pool: Pick<Pool, 'query'>, ids: string[], month: string) => (await pool.query(`SELECT m.user_id, m.totals, m.approved_at, m.note, u.name FROM public.attendance_months m LEFT JOIN public.users u ON u.id = m.approved_by WHERE m.month = $2 AND m.user_id = ANY($1)`, [ids, `${month}-01`])).rows;
const approvalView = (a: any, now: any) => (a ? { byName: a.name, at: a.approved_at, note: a.note, changedSince: !sameTotals(a.totals, now) } : null);
/** Paid, unpaid and the kind of leave are between the employee and the people who administer leave; a department head sees attendance only. */
const forViewer = (me: any, userId: string, t: any) => (userId === me.id || canSeePeople(me) ? t : { ...t, paidLeave: null, unpaidLeave: null, undecidedLeave: null, unpaidDays: null });
const isApproved = async (db: Pick<Pool, 'query'>, userId: string, day: string) => !!(await db.query(`SELECT 1 FROM public.attendance_months WHERE user_id = $1 AND month = date_trunc('month', $2::date)`, [userId, day])).rowCount;

// GET /month - the calendar of one person: the caller, or someone in their scope
router.get('/month', requireAuth, handle(async (req, res, pool) => {
  const month = monthParam(req.query.month), who = await personInScope(pool, req.user, clip(req.query.userId, 20) ?? req.user.id);
  if (!who) throw new Refusal(404, 'Employee not found');
  await autoCloseStaleSessions(pool);
  const p = await loadPolicy(pool), { days, totals } = (await monthOf(pool, [who], month, p)).get(who.id)!, h = hoursFor(p, who.shift_id), mine = who.id === req.user.id;
  const [corrections, approvals] = await Promise.all([pool.query(`${correctionSql} WHERE c.user_id = $1 AND c.date BETWEEN $2 AND $3 ORDER BY c.created_at DESC`, [who.id, `${month}-01`, addDays(addMonths(`${month}-01`, 1), -1)]), approvalsFor(pool, [who.id], month)]);
  // a head sees that somebody is away, not which kind of leave
  const visible = mine || canSeePeople(req.user) ? days : days.map(d => (d.leave ? { ...d, leave: { ...d.leave, type: 'leave', paid: null } } : d));
  res.json({ userId: who.id, name: who.name, month, today: businessDay(), days: visible, totals: forViewer(req.user, who.id, totals), corrections: corrections.rows, approval: approvalView(approvals[0], approvalTotals(totals)), canDecide: mayDecide(req.user, who, p.heads_decide_attendance),
    rules: { start: h.start, end: h.end, grace: h.grace, daysOffDecided: !!p.weekly_off, holidaysDecided: !!p.holidays, unpaid: UNPAID_FORMULA(p) } });
}));

// GET /team - everyone in the caller's scope for one month
router.get('/team', requireAuth, handle(async (req, res, pool) => {
  const scope = peopleScope(req.user), month = monthParam(req.query.month);
  if (scope === 'self') throw new Refusal(403, 'Forbidden');
  await autoCloseStaleSessions(pool);
  const p = await loadPolicy(pool), people = await peopleInScope(pool, req.user, `${month}-01`, addDays(addMonths(`${month}-01`, 1), -1)), all = await monthOf(pool, people, month, p), approvals = await approvalsFor(pool, people.map(x => x.id), month);
  res.json({ month, today: businessDay(), scope, daysOffDecided: !!p.weekly_off, canApprove: canSeePeople(req.user), unpaidRule: UNPAID_FORMULA(p), people: people.map(u => {
    const { days, totals } = all.get(u.id)!;
    return { id: u.id, name: u.name, department: u.department, title: u.title, totals: forViewer(req.user, u.id, totals), approval: approvalView(approvals.find(a => a.user_id === u.id), approvalTotals(totals)),
      days: days.map(d => ({ date: d.date, state: d.state, label: d.label, late: d.late, early: d.early, missed: d.missed, half: d.leave ? d.leave.portion < 1 : false, onLeave: !!d.leave, in: d.sessions[0]?.clockIn ?? null, out: d.sessions[d.sessions.length - 1]?.clockOut ?? null, open: d.sessions.some(s => !s.clockOut && !s.missed) })) };
  }) });
}));

// GET /corrections - requests in the caller's scope: their own, and those they may decide
router.get('/corrections', requireAuth, handle(async (req, res, pool) => {
  const p = await loadPolicy(pool), scope = scopeArgs(req.user);
  if (scope[0] === 'department' && !p.heads_decide_attendance) scope[0] = 'self';
  const rows = (await pool.query(`${correctionSql} WHERE ${scopeSql('u', 1)} AND ($5::text IS NULL OR c.status = $5) ORDER BY (c.status = 'pending') DESC, c.created_at DESC LIMIT 300`, [...scope, clip(req.query.status, 20)])).rows;
  res.json(rows.map(r => ({ ...r, canDecide: r.status === 'pending' && r.userId !== req.user.id && scope[0] !== 'self' })));
}));

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
// POST /corrections - the right times for one day, with a reason. HR can enter one for an employee; it is applied at once and stays on record.
router.post('/corrections', requireAuth, VIEW_ONLY, handle(async (req, res, pool) => {
  const b = req.body ?? {}, me = own(req), reason = clip(b.reason, 1000), userId = clip(b.userId, 20) ?? me.id;
  if (!isDay(b.date) || b.date > businessDay()) throw new Refusal(400, 'Choose today or an earlier date');
  if (!HHMM.test(b.clockIn) || !HHMM.test(b.clockOut)) throw new Refusal(400, 'Enter both times');
  if (!reason) throw new Refusal(400, 'Write what happened');
  const clockIn = indiaInstant(b.date, b.clockIn), clockOut = indiaInstant(b.clockOut <= b.clockIn ? addDays(b.date, 1) : b.date, b.clockOut);
  if (clockOut.getTime() > Date.now()) throw new Refusal(400, 'The clock-out time is still to come');
  if (clockOut.getTime() - clockIn.getTime() > 16 * 3_600_000) throw new Refusal(400, 'That is more than 16 hours. Check the times.');
  const who = await personInScope(pool, req.user, userId), p = await loadPolicy(pool);
  if (!who || (who.id !== me.id && !mayDecide(req.user, who, p.heads_decide_attendance))) throw new Refusal(404, 'Employee not found');
  if ((who.joined && b.date < who.joined) || (who.left && b.date > who.left)) throw new Refusal(400, 'This date is outside the period of employment');
  const direct = who.id !== me.id;
  const id = await tx(pool, async db => {
    if (await isApproved(db as Pool, who.id, b.date)) throw new Refusal(409, 'This month is already approved. Ask HR to reopen it first.');
    const log = b.attendanceId ? (await db.query('SELECT id, clock_in, clock_out, status FROM public.attendance_logs WHERE id = $1 AND user_id = $2 AND date = $3', [b.attendanceId, who.id, b.date])).rows[0] : null;
    if (b.attendanceId && !log) throw new Refusal(404, 'That attendance record was not found');
    try {
      const saved = (await db.query(`INSERT INTO public.attendance_corrections (user_id, date, attendance_id, clock_in, clock_out, reason, original_in, original_out, requested_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [who.id, b.date, log?.id ?? null, clockIn, clockOut, reason, log?.clock_in ?? null, log && log.status !== 'auto_closed' ? log.clock_out : null, me.id])).rows[0];
      if (direct) await applyCorrection(db as Pool, saved, who.shift_id, me.id, null);
      return saved.id as string;
    } catch (e: any) { if (e.code === '23505') throw new Refusal(409, 'A correction for this day is already waiting for a decision'); throw e; }
  });
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: direct ? 'attendance_corrected' : 'attendance_correction_requested', entity: 'Attendance', entityRef: `${who.name}, ${b.date}`, entityId: id, meta: { clockIn: b.clockIn, clockOut: b.clockOut, reason } });
  if (direct) await notify(pool, { to: [who.id], actorId: me.id, type: 'status_change', message: `${me.name} corrected your attendance on ${b.date}: ${b.clockIn} to ${b.clockOut}. ${reason}` });
  else {
    const hr = await pool.query(`SELECT u.id FROM public.users u, public.users me WHERE me.id = $1 AND u.is_active AND u.demo_group IS NOT DISTINCT FROM me.demo_group AND ((u.department::text = 'hr' AND u.role <> 'viewer') OR ($2 AND u.is_head_of_department AND u.department = me.department))`, [me.id, p.heads_decide_attendance === true]);
    await notify(pool, { to: hr.rows.map((r: any) => r.id), actorId: me.id, type: 'status_change', message: `${me.name} asked for an attendance correction on ${b.date}` });
  }
  res.status(201).json({ id, status: direct ? 'approved' : 'pending' });
}));

async function applyCorrection(db: Pick<Pool, 'query'>, c: any, shiftId: string | null, actorId: string, note: string | null) {
  const rivals = (await db.query(`SELECT 1 FROM public.attendance_logs WHERE user_id = $1 AND id IS DISTINCT FROM $2 AND clock_in < $4 AND COALESCE(clock_out, now()) > $3`, [c.user_id, c.attendance_id, c.clock_in, c.clock_out])).rowCount;
  if (rivals) throw new Refusal(409, 'These times overlap another clock-in on record. Correct that record instead.');
  const h = hoursFor(await loadPolicy(db), shiftId), first = !(await db.query('SELECT 1 FROM public.attendance_logs WHERE user_id = $1 AND date = $2 AND id IS DISTINCT FROM $3 AND clock_in < $4', [c.user_id, c.date, c.attendance_id, c.clock_in])).rowCount;
  const late = first ? lateBy(h, minuteOfDay(new Date(c.clock_in))) : 0, early = earlyBy(h, minuteOfDay(new Date(c.clock_out)), businessDay(new Date(c.clock_out)) > c.date), status = late ? 'late' : 'present';
  let logId = c.attendance_id;
  if (logId) {
    await db.query('UPDATE public.attendance_logs SET clock_in = $2, clock_out = $3, status = $4, late_minutes = $5, early_minutes = $6, corrected_at = now() WHERE id = $1', [logId, c.clock_in, c.clock_out, status, late, early]);
    await db.query('DELETE FROM public.attendance_breaks WHERE attendance_id = $1 AND (break_start >= $3 OR COALESCE(break_end, $3) <= $2)', [logId, c.clock_in, c.clock_out]);
    await db.query('UPDATE public.attendance_breaks SET break_start = GREATEST(break_start, $2), break_end = LEAST(COALESCE(break_end, break_start), $3) WHERE attendance_id = $1', [logId, c.clock_in, c.clock_out]);
  } else logId = (await db.query('INSERT INTO public.attendance_logs (user_id, date, clock_in, clock_out, status, late_minutes, early_minutes, corrected_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now()) RETURNING id', [c.user_id, c.date, c.clock_in, c.clock_out, status, late, early])).rows[0].id;
  await db.query(`UPDATE public.attendance_corrections SET status = 'approved', attendance_id = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1`, [c.id, logId, actorId, note]);
}
router.post('/corrections/:id/decision', requireAuth, VIEW_ONLY, handle(async (req, res, pool) => {
  const { status } = req.body ?? {}, note = clip(req.body?.note, 500), me = own(req);
  if (!['approved', 'rejected'].includes(status)) throw new Refusal(400, 'status must be approved or rejected');
  if (status === 'rejected' && !note) throw new Refusal(400, 'Write why it is rejected');
  const { c, who } = await tx(pool, async db => {
    const row = (await db.query('SELECT * FROM public.attendance_corrections WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0], person = row && await personInScope(db, req.user, row.user_id);
    if (!person) throw new Refusal(404, 'Correction not found');
    if (row.user_id === me.id) throw new Refusal(403, 'You cannot decide your own correction');
    if (!mayDecide(req.user, person, (await loadPolicy(db)).heads_decide_attendance)) throw new Refusal(403, 'Forbidden');
    if (row.status !== 'pending') throw new Refusal(409, 'This correction was already decided');
    if (status === 'approved') {
      if (await isApproved(db as Pool, row.user_id, row.date)) throw new Refusal(409, 'This month is already approved. Reopen it first.');
      await applyCorrection(db as Pool, row, person.shift_id, me.id, note);
    } else await db.query(`UPDATE public.attendance_corrections SET status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1`, [row.id, me.id, note]);
    return { c: row, who: person };
  });
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: `attendance_correction_${status}`, entity: 'Attendance', entityRef: `${who.name}, ${c.date}`, entityId: c.id, meta: { reason: c.reason, note, originalIn: c.original_in, originalOut: c.original_out, clockIn: c.clock_in, clockOut: c.clock_out } });
  await notify(pool, { to: [c.user_id], actorId: me.id, type: 'status_change', message: `Your attendance correction for ${c.date} was ${status}${note ? `: ${note}` : ''}` });
  res.json({ id: c.id, status });
}));
router.post('/corrections/:id/withdraw', requireAuth, VIEW_ONLY, handle(async (req, res, pool) => {
  const r = await pool.query(`UPDATE public.attendance_corrections SET status = 'withdrawn', decided_at = now() WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING date`, [req.params.id, req.user.id]);
  if (!r.rowCount) throw new Refusal(404, 'No waiting correction was found');
  await logAudit(pool, { actorId: req.user.id, actorName: own(req).name, action: 'attendance_correction_withdrawn', entity: 'Attendance', entityRef: `${own(req).name}, ${r.rows[0].date}`, entityId: req.params.id });
  res.json({ ok: true });
}));

// Month approval: HR, operations or leadership confirm a finished month for one person. Corrections then need it reopened with a reason.
async function monthTarget(req: any, pool: Pool): Promise<{ who: Person; month: string }> {
  const month = req.body?.month, who = typeof req.body?.userId === 'string' ? await personInScope(pool, req.user, req.body.userId) : null;
  if (!isMonth(month)) throw new Refusal(400, 'Choose a month');
  if (!canSeePeople(req.user)) throw new Refusal(403, 'Forbidden');
  if (!who) throw new Refusal(404, 'Employee not found');
  if (who.id === req.user.id) throw new Refusal(403, 'You cannot approve your own attendance');
  return { who, month };
}
router.post('/months/approve', requireAuth, VIEW_ONLY, handle(async (req, res, pool) => {
  const { who, month } = await monthTarget(req, pool), me = own(req), start = `${month}-01`, end = addDays(addMonths(start, 1), -1), note = clip(req.body?.note, 500);
  if (end >= businessDay()) throw new Refusal(409, 'The month is not over yet');
  const waiting = (await pool.query(`SELECT (SELECT count(*) FROM public.attendance_corrections WHERE user_id = $1 AND status = 'pending' AND date BETWEEN $2 AND $3)::int AS c, (SELECT count(*) FROM public.leave_requests WHERE user_id = $1 AND status = 'pending' AND from_date <= $3 AND to_date >= $2)::int AS l`, [who.id, start, end])).rows[0];
  if (waiting.c || waiting.l) throw new Refusal(409, `Decide first: ${[waiting.c && `${waiting.c} attendance correction${waiting.c > 1 ? 's' : ''}`, waiting.l && `${waiting.l} leave request${waiting.l > 1 ? 's' : ''}`].filter(Boolean).join(' and ')} for this month`);
  const totals = approvalTotals((await monthOf(pool, [who], month, await loadPolicy(pool))).get(who.id)!.totals);
  if (totals.missed) throw new Refusal(409, `${totals.missed} missed clock-out${totals.missed > 1 ? 's' : ''} must be corrected first`);
  await pool.query(`INSERT INTO public.attendance_months (user_id, month, totals, approved_by, note) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, month) DO UPDATE SET totals = EXCLUDED.totals, approved_by = EXCLUDED.approved_by, approved_at = now(), note = EXCLUDED.note`, [who.id, start, JSON.stringify(totals), me.id, note]);
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: 'attendance_month_approved', entity: 'Attendance', entityRef: `${who.name}, ${month}`, entityId: who.id, meta: { totals, note } });
  await notify(pool, { to: [who.id], actorId: me.id, type: 'status_change', message: `Your attendance for ${month} was approved` });
  res.json({ ok: true });
}));
router.post('/months/reopen', requireAuth, VIEW_ONLY, handle(async (req, res, pool) => {
  const { who, month } = await monthTarget(req, pool), me = own(req), reason = clip(req.body?.reason, 500);
  if (!reason) throw new Refusal(400, 'Write why the month is reopened');
  const r = await pool.query('DELETE FROM public.attendance_months WHERE user_id = $1 AND month = $2 RETURNING totals', [who.id, `${month}-01`]);
  if (!r.rowCount) throw new Refusal(404, 'This month is not approved');
  await logAudit(pool, { actorId: me.id, actorName: me.name, action: 'attendance_month_reopened', entity: 'Attendance', entityRef: `${who.name}, ${month}`, entityId: who.id, meta: { reason, was: r.rows[0].totals } });
  await notify(pool, { to: [who.id], actorId: me.id, type: 'status_change', message: `Your attendance for ${month} was reopened: ${reason}` });
  res.json({ ok: true });
}));

export default router;
