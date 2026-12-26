import type { Pool, PoolClient } from 'pg';
import { addDays, eachDay, isDay } from './businessDate';

// Company rules for attendance and leave. Nothing here is a default: a rule that leadership has not approved is null, and whatever needs it says
// "not decided" instead of guessing. The only values that exist without approval are the three the application already applied (migration 0014).
export type Db = Pick<Pool | PoolClient, 'query'>;
export interface LeaveType { code: string; name: string; paid: boolean; yearlyDays: number; accrual: 'yearly' | 'monthly'; carryMax: number; carryMonths: number | null; active: boolean }
export interface Shift { id: string; name: string; start: string; end: string; grace: number }
export interface Policy {
  work_start: string | null; grace_minutes: number | null; work_end: string | null; full_day_minutes: number | null; shifts: Shift[] | null;
  weekly_off: { days: number[]; saturdays: number[] } | null; holidays: { date: string; name: string }[] | null; no_record_unpaid: boolean | null;
  leave_types: LeaveType[] | null; leave_year_start: number | null; leave_tracking_from: string | null; count_off_days: boolean | null;
  heads_decide_leave: boolean | null; heads_decide_attendance: boolean | null; heads_decide_timesheets: boolean | null;
}
export type PolicyKey = keyof Policy;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const whole = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const half = (v: unknown, max: number) => typeof v === 'number' && v >= 0 && v <= max && Number.isInteger(v * 2);
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const list = (v: unknown, max: number): v is any[] => Array.isArray(v) && v.length <= max;
const unique = (v: unknown[]) => new Set(v).size === v.length;
const yesNo = (v: unknown) => (typeof v === 'boolean' ? null : 'Answer yes or no');

/** label, what it is for, and a check that returns the problem or null. */
export const POLICIES: Record<PolicyKey, { group: 'Attendance' | 'Leave' | 'Approvals'; label: string; help: string; check: (v: any) => string | null }> = {
  work_start: { group: 'Attendance', label: 'Working day starts', help: 'Used to mark a late arrival.', check: v => (TIME.test(v) ? null : 'Enter a time such as 10:00') },
  grace_minutes: { group: 'Attendance', label: 'Grace period', help: 'Minutes after the start before an arrival counts as late.', check: v => (whole(v, 0, 180) ? null : 'Enter 0 to 180 minutes') },
  work_end: { group: 'Attendance', label: 'Working day ends', help: 'Used to mark an early departure.', check: v => (TIME.test(v) ? null : 'Enter a time such as 18:00') },
  full_day_minutes: { group: 'Attendance', label: 'Working time for a full day', help: 'Breaks are not counted. A shorter day is flagged, nothing is deducted.', check: v => (whole(v, 30, 960) ? null : 'Enter 30 to 960 minutes') },
  shifts: { group: 'Attendance', label: 'Shifts', help: 'For people whose hours differ from the normal working day.',
    check: v => (list(v, 20) && v.every(s => text(s?.id, 40) && text(s?.name, 60) && TIME.test(s?.start) && TIME.test(s?.end) && s.end > s.start && whole(s?.grace, 0, 180)) && unique(v.map(s => s.id)) ? null : 'Each shift needs a name, a start, a later end and a grace period') },
  weekly_off: { group: 'Attendance', label: 'Weekly days off', help: 'Days nobody is expected to work.',
    check: v => (v && list(v.days, 6) && v.days.every((d: unknown) => whole(d, 0, 6)) && unique(v.days) && list(v.saturdays, 5) && v.saturdays.every((n: unknown) => whole(n, 1, 5)) && unique(v.saturdays) ? null : 'Choose the days off') },
  holidays: { group: 'Attendance', label: 'Company holidays', help: 'One date and name for each holiday.',
    check: v => (list(v, 200) && v.every(h => isDay(h?.date) && text(h?.name, 80)) && unique(v.map(h => h.date)) ? null : 'Each holiday needs its own date and a name') },
  no_record_unpaid: { group: 'Attendance', label: 'A working day with no attendance and no leave is unpaid', help: 'If not, such days are only listed for HR to check.', check: yesNo },
  leave_types: { group: 'Leave', label: 'Leave types and yearly entitlement', help: 'What each kind of leave gives, how it is credited and what carries forward.',
    check: v => (list(v, 20) && v.length > 0 && v.every(t => /^[a-z][a-z0-9_]{0,29}$/.test(t?.code) && text(t?.name, 60) && typeof t?.paid === 'boolean' && typeof t?.active === 'boolean' && half(t?.yearlyDays, 366)
      && ['yearly', 'monthly'].includes(t?.accrual) && half(t?.carryMax, 366) && (t?.carryMonths === null || whole(t?.carryMonths, 1, 12))) && unique(v.map(t => t.code)) ? null : 'Each leave type needs a name, days per year in steps of half a day, and a carry-forward limit') },
  leave_year_start: { group: 'Leave', label: 'Leave year starts in', help: 'The month entitlements renew.', check: v => (whole(v, 1, 12) ? null : 'Choose a month') },
  leave_tracking_from: { group: 'Leave', label: 'Balances are kept from', help: 'Leave before this date is never recalculated. Enter earlier balances as opening balances.', check: v => (isDay(v) ? null : 'Enter a date') },
  count_off_days: { group: 'Leave', label: 'Days off inside a leave count as leave', help: 'If yes, a weekend or holiday between two leave days uses leave too.', check: yesNo },
  heads_decide_leave: { group: 'Approvals', label: 'Department heads approve leave', help: 'For their own department. HR, operations and leadership can always decide.', check: yesNo },
  heads_decide_attendance: { group: 'Approvals', label: 'Department heads approve attendance corrections', help: 'For their own department.', check: yesNo },
  heads_decide_timesheets: { group: 'Approvals', label: 'Department heads approve timesheets', help: 'For their own department.', check: yesNo },
};
export const POLICY_KEYS = Object.keys(POLICIES) as PolicyKey[];

/** Rules in force. A key without a value is null: undecided. */
export async function loadPolicy(db: Db): Promise<Policy> {
  const rows = (await db.query('SELECT key, value FROM public.hr_policies')).rows;
  return Object.fromEntries(POLICY_KEYS.map(k => [k, rows.find(r => r.key === k)?.value ?? null])) as unknown as Policy;
}
/** The decisions a paid/unpaid calculation needs, that nobody has taken yet. */
export const missingForLeave = (p: Policy) => (['leave_types', 'leave_year_start', 'leave_tracking_from', 'weekly_off', 'count_off_days'] as const).filter(k => p[k] === null).map(k => POLICIES[k].label);

export const holidayOn = (p: Policy, day: string) => p.holidays?.find(h => h.date === day)?.name ?? null;
export function isWeeklyOff(p: Policy, day: string): boolean {
  if (!p.weekly_off) return false;
  const wd = new Date(day).getUTCDay();
  return p.weekly_off.days.includes(wd) || (wd === 6 && p.weekly_off.saturdays.includes(Math.ceil(+day.slice(8) / 7)));
}
export interface CountedDay { date: string; portion: number }
/** The days of a request that use leave. */
export const countedDays = (p: Policy, from: string, to: string, part: string): CountedDay[] => {
  const free = (d: string) => isWeeklyOff(p, d) || !!holidayOn(p, d), all = eachDay(from, to);
  // days off count only between two leave days, never at the edge of a request
  const work = all.filter(d => !free(d)), first = work[0], last = work[work.length - 1];
  return (p.count_off_days ? all.filter(d => d >= first && d <= last) : work).map(date => ({ date, portion: part === 'full' ? 1 : 0.5 }));
};

const toMinutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
export interface Hours { start: number | null; end: number | null; grace: number }
export function hoursFor(p: Policy, shiftId?: string | null): Hours {
  const s = shiftId ? p.shifts?.find(x => x.id === shiftId) : undefined;
  if (s) return { start: toMinutes(s.start), end: toMinutes(s.end), grace: s.grace };
  return { start: p.work_start ? toMinutes(p.work_start) : null, end: p.work_end ? toMinutes(p.work_end) : null, grace: p.grace_minutes ?? 0 };
}
/** Late from start + grace onwards; the minutes are counted from the start. 0 = on time, null = no rule. */
export const lateBy = (h: Hours, minute: number) => (h.start === null ? null : minute >= h.start + h.grace ? Math.max(1, minute - h.start) : 0);
/** `nextDay` = the clock-out happened after midnight, which is never early. */
export const earlyBy = (h: Hours, minute: number, nextDay = false) => (h.end === null ? null : !nextDay && minute < h.end ? h.end - minute : 0);

/** First day of the leave year a day falls in. */
export const leaveYearOf = (day: string, startMonth: number) => `${+day.slice(5, 7) >= startMonth ? +day.slice(0, 4) : +day.slice(0, 4) - 1}-${String(startMonth).padStart(2, '0')}-01`;
export const nextYear = (start: string) => `${+start.slice(0, 4) + 1}${start.slice(4)}`;
export const dayBefore = (d: string) => addDays(d, -1);
