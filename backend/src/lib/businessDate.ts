// Business days are Indian days. The server may run in UTC, where "today" is still yesterday until 05:30 IST.
export const BUSINESS_TZ = 'Asia/Kolkata';
export const TODAY_SQL = `(now() AT TIME ZONE '${BUSINESS_TZ}')::date`;
/** Start of the current Indian week / month as an instant. */
export const PERIOD_START_SQL = (unit: 'week' | 'month') => `(date_trunc('${unit}', now() AT TIME ZONE '${BUSINESS_TZ}') AT TIME ZONE '${BUSINESS_TZ}')`;
export const businessDay = (d: Date = new Date()): string => d.toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ });

/** Calendar day of a stored deadline. No time (or 00:00) means a date-only deadline; a real time is stored in UTC and read in India. */
export function deadlineDay(date: string | null | undefined, time?: string | null): string | null {
  if (!date) return null;
  const day = String(date).slice(0, 10);
  if (!time || /^00:00/.test(time)) return day;
  return businessDay(new Date(`${day}T${time.slice(0, 8)}Z`));
}
export const deadlineDaySql = (alias: string) =>
  `(CASE WHEN ${alias}.deadline_time IS NULL OR ${alias}.deadline_time = '00:00' THEN ${alias}.deadline_date
         ELSE ((${alias}.deadline_date + ${alias}.deadline_time) AT TIME ZONE 'UTC' AT TIME ZONE '${BUSINESS_TZ}')::date END)`;
/** Whole days from a to b. */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** A real calendar day written YYYY-MM-DD. */
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= '2000-01-01' && v < '2100-01-01'
  && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export const isMonth = (v: unknown): v is string => typeof v === 'string' && isDay(`${v}-01`);
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
export const addMonths = (day: string, n: number) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10);
export const eachDay = (from: string, to: string) => Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));
/** Minutes since midnight in India. India has no daylight saving. */
export const minuteOfDay = (d: Date) => Math.floor(((d.getTime() + 5.5 * 3_600_000) % 86_400_000) / 60_000);
/** A day and a time in India as an instant. */
export const indiaInstant = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`);
