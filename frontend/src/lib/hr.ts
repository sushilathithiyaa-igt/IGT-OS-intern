import { api, ApiError } from '@/lib/adminApi';
import { shortDate } from '@/lib/format';
import type { ChipTone } from '@/components/ui/StatusChip';

// Shapes and words shared by the attendance, leave, timesheet and HR screens. Every figure comes from the server; nothing is worked out here.
interface Me { id: string; role: string; department?: string; isHead?: boolean }
const LEAD = ['admin', 'super_admin'];
/** Mirrors backend/src/lib/access.ts. The server decides; this only avoids offering what it would refuse. */
export const managesHr = (u?: Me | null) => !!u && (LEAD.includes(u.role) || (u.department === 'hr' && u.role !== 'viewer'));
export const seesPeople = (u?: Me | null) => !!u && (managesHr(u) || u.role === 'ops');
export const seesTeam = (u?: Me | null) => seesPeople(u) || (!!u?.isHead && u.role === 'team');

export const send = <T = unknown>(path: string, json?: unknown, method = 'POST') => api<T>(path, { method, ...(json instanceof FormData ? { body: json } : { json: json ?? {} }) });
export const problem = (e: unknown) => (e instanceof ApiError ? e.message : 'The server could not be reached.');
export const days = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('en', { maximumFractionDigits: 2 })} ${n === 1 ? 'day' : 'days'}`);
export const num = (n: number | null | undefined) => (n == null ? '—' : (n || 0).toLocaleString('en', { maximumFractionDigits: 2 }));
export const span = (from: string, to: string, part?: string) => `${shortDate(from)}${to !== from ? ` to ${shortDate(to)}` : ''}${part && part !== 'full' ? `, ${PART[part].toLowerCase()}` : ''}`;
export const duration = (min: number | null | undefined) => (min == null ? '—' : min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`);
export const monthName = (m: string) => new Date(`${m}-01`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });
export const shiftMonth = (m: string, n: number) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
export const weekday = (d: string, style: 'short' | 'long' = 'short') => new Date(d).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: style });

export const PART: Record<string, string> = { full: 'Full day', first_half: 'First half', second_half: 'Second half' };
export const REQUEST_TONE: Record<string, ChipTone> = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral', withdrawn: 'neutral', submitted: 'warning', returned: 'danger', reimbursed: 'info' };
export const REQUEST_WORD: Record<string, string> = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', withdrawn: 'Withdrawn', submitted: 'Waiting', returned: 'Returned', reimbursed: 'Reimbursed' };
export const EMPLOYMENT: Record<string, string> = { probation: 'On probation', confirmed: 'Confirmed', notice: 'Serving notice', exited: 'Left' };
export const EMPLOYMENT_TYPE: Record<string, string> = { full_time: 'Full time', part_time: 'Part time', intern: 'Intern', contract: 'Contract' };
export const EXPENSE: Record<string, string> = { travel: 'Travel', meals: 'Meals', office: 'Office', software: 'Software', client: 'Client work', training: 'Training', other: 'Other' };
export const DOCUMENT: Record<string, string> = { identity: 'Identity', contract: 'Contract', education: 'Education', policy: 'Policy', exit: 'Leaving', other: 'Other' };

export interface Balance { code: string; name: string; paid: boolean; yearlyDays: number; accrual: string; carryMax: number; carryMonths: number | null; opening: number; accrued: number; expired: number; adjusted: number; used: number; unpaidUsed: number; remaining: number; pending: number; available: number }
export interface BalanceAnswer { userId: string; name: string; ready: boolean; missing: string[]; joiningDateMissing: boolean; year: { start: string; next: string } | null; trackingFrom: string | null; balances: Balance[]; types: { code: string; name: string; paid: boolean }[] }
export interface Split { decided: boolean; why: string | null; days: number | null; paidDays: number | null; unpaidDays: number | null; available: number | null; exhausted: boolean; message: string | null; calendarDays?: number; clash?: { status: string; from: string; to: string } | null }
export interface LeaveRequest { id: number; user_id: string; user_name: string; type: string; from_date: string; to_date: string; day_part: string; days: number | null; paid_days: number | null; unpaid_days: number | null; reason: string; status: string; created_at: string; decided_at: string | null; decision_note: string | null; decided_by_name: string | null; cancel_reason: string | null; department: string | null; canDecide?: boolean }
export interface LedgerRow { id: string; type: string; entry: string; days: number; unpaidDays: number; date: string; reason: string; actorName: string; balance: number }

export type DayState = 'present' | 'leave' | 'holiday' | 'off' | 'no_record' | 'today' | 'upcoming' | 'outside';
export interface Session { id: string; clockIn: string; clockOut: string | null; breakMinutes: number; workedMinutes: number | null; missed: boolean; corrected: boolean }
export interface AttendanceDay { date: string; state: DayState; label: string | null; sessions: Session[]; workedMinutes: number; late: number; early: number; short: boolean; missed: boolean; leave: { id: number; type: string; portion: number; paid: number | null; part: string } | null }
export interface Totals { present: number; late: number; early: number; missed: number; short: number; workedMinutes: number; leaveDays: number; paidLeave: number | null; unpaidLeave: number | null; undecidedLeave: number | null; holidays: number; off: number; noRecord: number; workingDays: number | null; unpaidDays: number | null }
export interface Correction { id: string; userId: string; name: string; department: string | null; date: string; clockIn: string; clockOut: string; originalIn: string | null; originalOut: string | null; reason: string; status: string; decisionNote: string | null; decidedByName: string | null; canDecide?: boolean }
export interface Approval { byName: string | null; at: string; note: string | null; changedSince: boolean }
export interface MonthAnswer { userId: string; name: string; month: string; today: string; days: AttendanceDay[]; totals: Totals; corrections: Correction[]; approval: Approval | null; canDecide: boolean; rules: { start: number | null; end: number | null; grace: number; daysOffDecided: boolean; holidaysDecided: boolean; unpaid: string } }

export const DAY_WORD: Record<DayState, string> = { present: 'Present', leave: 'On leave', holiday: 'Holiday', off: 'Day off', no_record: 'No record', today: 'Not clocked in yet', upcoming: '', outside: '' };
type DayLike = { state: DayState; late: number; early: number; missed: boolean };
/** The one word and tone for a day. A missed clock-out matters most, then late, then early. */
export const dayLook = (d: DayLike): { word: string; tone: ChipTone; glyph: string } =>
  d.missed ? { word: 'Missed clock-out', tone: 'danger', glyph: '!' } : d.state === 'present' ? (d.late ? { word: 'Late', tone: 'warning', glyph: 'L' } : d.early ? { word: 'Left early', tone: 'warning', glyph: 'E' } : { word: 'Present', tone: 'success', glyph: 'P' })
    : d.state === 'leave' ? { word: 'On leave', tone: 'info', glyph: 'V' } : d.state === 'holiday' ? { word: 'Holiday', tone: 'neutral', glyph: 'H' } : d.state === 'off' ? { word: 'Day off', tone: 'neutral', glyph: '·' }
      : d.state === 'no_record' ? { word: 'No record', tone: 'neutral', glyph: '?' } : { word: DAY_WORD[d.state], tone: 'neutral', glyph: '' };
