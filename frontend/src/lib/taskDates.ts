import type { Task } from '@/lib/data';

// The one definition of "overdue" (docs/igt-os/OVERDUE_DEFINITION.md). Every screen uses these helpers; do not compare deadlines anywhere else.
//   overdue = the deadline's calendar day is before today AND the task is still open (not done, not cancelled)
// Which clients count is a separate question: see inWorkload() in lib/clientEngagement.ts.
type Dated = Pick<Task, 'deadline' | 'status'>;

/** Business days are Indian days (Asia/Kolkata, UTC+5:30, no daylight saving), whatever the computer or server is set to. */
export const BUSINESS_TZ = 'Asia/Kolkata';
const IST_MS = 5.5 * 3_600_000;
export const localDay = (d: Date = new Date()) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
/** The day a calendar cell stands for: its own year, month and day, whatever timezone the computer uses. */
export const calendarDay = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
/** Hour (0-23) and minute in India. */
export const istTime = (d: Date = new Date()) => { const t = new Date(d.getTime() + IST_MS); return { h: t.getUTCHours(), m: t.getUTCMinutes() }; };
/** A day and a time in India as a stored instant. */
export const istInstant = (day: string, h: number, m: number) => new Date(Date.parse(day) + (h * 60 + m) * 60_000 - IST_MS).toISOString();
export const isDateOnly = (v?: string | null) => !!v && /^\d{4}-\d{2}-\d{2}($|T00:00:00(\.000)?Z$)/.test(v);

/** Calendar day of a stored date. Date-only values and the API's midnight-UTC form of them keep their day; a value with a real time is read in Indian time. */
export const dayOf = (v?: string | null): string => {
  if (!v) return '';
  if (isDateOnly(v)) return v.slice(0, 10);
  const d = new Date(v);
  return isNaN(d.getTime()) ? '' : localDay(d);
};

export const isOpenTask = (t: Pick<Task, 'status'>) => t.status !== 'done' && t.status !== 'cancelled';
export const isOverdue = (t: Dated, today: string = localDay()) => isOpenTask(t) && !!dayOf(t.deadline) && dayOf(t.deadline) < today;
export const isDueToday = (t: Dated, today: string = localDay()) => isOpenTask(t) && dayOf(t.deadline) === today;

/** Whole days from a to b (positive when b is later). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export const daysLate = (t: Dated, today: string = localDay()) => (isOverdue(t, today) ? daysBetween(dayOf(t.deadline), today) : 0);
