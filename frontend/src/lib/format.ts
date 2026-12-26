import { addDays, BUSINESS_TZ, dayOf, daysBetween, isDateOnly, istTime, localDay } from '@/lib/taskDates';

export const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
/** "26 Dec", with the year only when it is not this year. */
export const shortDate = (day: string) => new Date(day).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(day.slice(0, 4) !== localDay().slice(0, 4) ? { year: 'numeric' } : {}) });
export const longDate = (d = new Date()) => d.toLocaleDateString('en-GB', { timeZone: BUSINESS_TZ, weekday: 'long', day: 'numeric', month: 'long' });
export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: BUSINESS_TZ, hour: '2-digit', minute: '2-digit' });
export const hours = (minutes: number) => `${(minutes / 60).toLocaleString('en', { maximumFractionDigits: 1 })}h`;
/** A deadline in words: "2 days late", "Today", "Tomorrow", "28 Dec". */
export const dueText = (day: string, today = localDay()) => {
  if (!day) return 'No date';
  const late = daysBetween(day, today);
  return late > 0 ? `${plural(late, 'day')} late` : late === 0 ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : shortDate(day);
};
export const greeting = (name = '', h = istTime().h) => `${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}${name ? `, ${name.split(' ')[0]}` : ''}`;
export const openTask = (taskId: string) => window.dispatchEvent(new CustomEvent('open-task-drawer', { detail: { taskId } }));
/** A stored deadline as "25 Dec" or "25 Dec, 18:00". Date-only deadlines are stored as midnight UTC and have no time to show. */
export const deadlineText = (v?: string | null) => {
  const day = dayOf(v);
  if (!v || !day) return 'No date';
  return isDateOnly(v) ? shortDate(day) : `${shortDate(day)}, ${clockTime(v)}`;
};
