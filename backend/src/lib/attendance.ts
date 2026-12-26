import { addDays, addMonths, businessDay, eachDay } from './businessDate';
import { Db, holidayOn, isWeeklyOff, Policy } from './hrPolicy';

// One month of attendance, one person at a time, from the punches, the approved leave and the approved rules. Used by the employee's calendar,
// the team view, the HR overview and the monthly report, so they cannot disagree.
export type DayState = 'present' | 'leave' | 'holiday' | 'off' | 'no_record' | 'today' | 'upcoming' | 'outside';
export interface Session { id: string; clockIn: string; clockOut: string | null; breakMinutes: number; workedMinutes: number | null; missed: boolean; corrected: boolean }
/** Minutes that two records of the same day both cover (imported or repeated records). Time is counted once. */
function overlap(sessions: Session[]): number {
  let end = 0, twice = 0;
  for (const s of sessions.filter(x => x.workedMinutes !== null).map(x => [new Date(x.clockIn).getTime(), new Date(x.clockOut!).getTime()]).sort((a, b) => a[0] - b[0])) { twice += Math.max(0, Math.min(end, s[1]) - s[0]); end = Math.max(end, s[1]); }
  return Math.round(twice / 60_000);
}
export interface Day { date: string; state: DayState; label: string | null; sessions: Session[]; workedMinutes: number; late: number; early: number; short: boolean; missed: boolean; leave: { id: number; type: string; portion: number; paid: number | null; part: string } | null }
export interface Totals { present: number; late: number; early: number; missed: number; short: number; workedMinutes: number; leaveDays: number; paidLeave: number; unpaidLeave: number; undecidedLeave: number; holidays: number; off: number; noRecord: number; workingDays: number | null; unpaidDays: number }
export interface Person { id: string; name: string; department: string | null; title: string | null; joined: string | null; left: string | null; createdDay: string }

export const PERSON_SQL = `u.id, u.name, u.department::text AS department, u.title, er.joining_date AS joined, er.exit_date AS left, to_char(u.created_at, 'YYYY-MM-DD') AS "createdDay"`;
/** Unpaid = leave approved as unpaid, plus days without any record only if leadership approved that rule. */
export const UNPAID_FORMULA = (p: Policy) => (p.no_record_unpaid ? 'Unpaid leave + working days with no record' : 'Unpaid leave only. Days with no record are listed for checking, not counted.');

export async function monthOf(db: Db, people: Person[], month: string, p: Policy): Promise<Map<string, { days: Day[]; totals: Totals }>> {
  const from = `${month}-01`, to = addDays(addMonths(from, 1), -1), today = businessDay(), ids = people.map(x => x.id);
  const [logs, leaves] = await Promise.all([
    db.query(`SELECT al.*, al.date::text AS day, COALESCE((SELECT sum(EXTRACT(EPOCH FROM (COALESCE(b.break_end, al.clock_out, now()) - b.break_start)) / 60) FROM public.attendance_breaks b WHERE b.attendance_id = al.id), 0)::int AS break_minutes
                FROM public.attendance_logs al WHERE al.user_id = ANY($1) AND al.date BETWEEN $2 AND $3 ORDER BY al.clock_in`, [ids, from, to]),
    db.query(`SELECT r.id, r.user_id, r.type, r.day_part, r.days, r.from_date, r.to_date, COALESCE((SELECT json_agg(json_build_object('date', d.date::text, 'portion', d.portion, 'paid', d.paid)) FROM public.leave_days d WHERE d.request_id = r.id), '[]'::json) AS counted
                FROM public.leave_requests r WHERE r.user_id = ANY($1) AND r.status = 'approved' AND r.from_date <= $3 AND r.to_date >= $2`, [ids, from, to]),
  ]);
  const out = new Map<string, { days: Day[]; totals: Totals }>();
  for (const u of people) {
    const mine = logs.rows.filter(l => l.user_id === u.id), away = leaves.rows.filter(l => l.user_id === u.id);
    const starts = u.joined ?? u.createdDay; // without a joining date the record starts with the account
    const days = eachDay(from, to).map((date): Day => {
      const own = mine.filter(l => l.day === date), holiday = holidayOn(p, date), off = isWeeklyOff(p, date);
      const sessions = own.map((l): Session => {
        const missed = l.status === 'auto_closed' || (!l.clock_out && date < today && Date.now() - new Date(l.clock_in).getTime() > 16 * 3_600_000);
        const worked = missed || !l.clock_out ? null : Math.max(0, Math.round((new Date(l.clock_out).getTime() - new Date(l.clock_in).getTime()) / 60_000) - l.break_minutes);
        return { id: l.id, clockIn: l.clock_in, clockOut: missed ? null : l.clock_out, breakMinutes: l.break_minutes, workedMinutes: worked, missed, corrected: !!l.corrected_at };
      });
      let leave = null as Day['leave'];
      for (const l of away) {
        const c = l.counted.find((x: any) => x.date === date);
        const part = c ? Number(c.portion) : !l.counted.length && l.from_date <= date && l.to_date >= date && !off && !holiday ? (l.day_part === 'full' ? 1 : 0.5) : 0;
        if (part) leave = leave ? { ...leave, portion: leave.portion + part, paid: leave.paid === null || c?.paid == null ? null : leave.paid + Number(c.paid) } : { id: l.id, type: l.type, portion: part, paid: c?.paid == null ? null : Number(c.paid), part: l.day_part };
      }
      const workedMinutes = Math.max(0, sessions.reduce((n, s) => n + (s.workedMinutes ?? 0), 0) - overlap(sessions)), last = own[own.length - 1], missed = sessions.some(s => s.missed), open = sessions.some(s => !s.clockOut && !s.missed);
      const state: DayState = own.length ? 'present' : leave ? 'leave' : date < starts || (u.left && date > u.left) ? 'outside' : holiday ? 'holiday' : off ? 'off' : date === today ? 'today' : date > today ? 'upcoming' : 'no_record';
      return {
        date, state, label: holiday, sessions, workedMinutes, missed, leave,
        late: own.length ? own[0].late_minutes ?? (own[0].status === 'late' ? 1 : 0) : 0, early: last && last.clock_out && last.status !== 'auto_closed' ? last.early_minutes ?? 0 : 0,
        short: !!p.full_day_minutes && !!own.length && !missed && !open && !leave && !holiday && !off && workedMinutes < p.full_day_minutes,
      };
    });
    const count = (f: (d: Day) => boolean) => days.filter(f).length, sum = (f: (d: Day) => number) => Math.round(days.reduce((n, d) => n + f(d), 0) * 100) / 100;
    const noRecord = sum(d => (d.state === 'no_record' ? 1 : d.state === 'leave' && d.date < today && d.leave!.portion < 1 ? 1 - d.leave!.portion : 0)), unpaidLeave = sum(d => (d.leave && d.leave.paid !== null ? d.leave.portion - d.leave.paid : 0));
    out.set(u.id, { days, totals: {
      present: count(d => d.state === 'present'), late: count(d => d.late > 0), early: count(d => d.early > 0), missed: count(d => d.missed), short: count(d => d.short), workedMinutes: sum(d => d.workedMinutes),
      leaveDays: sum(d => d.leave?.portion ?? 0), paidLeave: sum(d => d.leave?.paid ?? 0), unpaidLeave, undecidedLeave: sum(d => (d.leave && d.leave.paid === null ? d.leave.portion : 0)),
      holidays: count(d => d.state === 'holiday'), off: count(d => d.state === 'off'), noRecord,
      workingDays: p.weekly_off ? count(d => d.state !== 'outside' && !holidayOn(p, d.date) && !isWeeklyOff(p, d.date)) : null, unpaidDays: unpaidLeave + (p.no_record_unpaid ? noRecord : 0),
    } });
  }
  return out;
}
/** What a month approval fixes: compared later to notice a change after approval. */
export const approvalTotals = (t: Totals) => ({ present: t.present, late: t.late, early: t.early, missed: t.missed, workedMinutes: t.workedMinutes, paidLeave: t.paidLeave, unpaidLeave: t.unpaidLeave, undecidedLeave: t.undecidedLeave, noRecord: t.noRecord });
export const sameTotals = (a: any, b: any) => Object.keys(b).every(k => Number(a?.[k]) === Number(b[k]));
