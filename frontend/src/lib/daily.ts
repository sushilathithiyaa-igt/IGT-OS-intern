import type { ChipTone } from '@/components/ui/StatusChip';
import { hours, plural } from '@/lib/format';

/** Short times in minutes, so that five minutes of work do not read as nothing. */
export const spent = (m: number) => (m < 1 ? 'under a minute' : m < 60 ? `${m} min` : hours(m));

// Daily reports as the server builds them from the records. A missing value stays "not recorded"; it is never shown as zero.
export interface Line { id: string; title: string; client: string | null; at: string; what?: string; by?: string | null; reason?: string | null; due?: string | null; late?: boolean }
export interface Facts {
  day: string; finished: Line[]; submitted: Line[]; returned: Line[]; blocked: Line[]; started: Line[]; reviewed: Line[]; created: Line[]; posts: Line[]; projects: Line[]; promises: Line[];
  time: { minutes: number; running: boolean; tasks: { id: string; title: string; minutes: number }[] } | null;
  attendance: { state: string; label: string | null; clockIn: string | null; clockOut: string | null; workedMinutes: number | null; missed: boolean } | null;
  now: { working: Line[]; blocked: Line[]; late: number; next: Line[]; nextDay: string } | null;
}
export type DailyState = 'confirmed' | 'changed' | 'draft' | 'missing' | 'away' | 'none';
export interface Report {
  day: string; today: string; person: { id: string; name: string; department: string | null }; mine: boolean; facts: Facts; digest: string; empty: boolean; state: DailyState; canConfirm: boolean; earlier?: string | null;
  confirmed: { version: number; note: string | null; at: string; facts: Facts } | null; versions: { version: number; note: string | null; at: string }[];
}
interface Counts { finished: number; submitted: number; posts: number; blocked: number; minutes: number | null }
export interface MyDays { today: string; days: ({ day: string; state: DailyState; version: number | null; canConfirm: boolean; label: string | null } & Counts)[] }
export interface Shared { id: string; title: string; client: string | null; reason: string | null; what: string | null; people: string[] }
export interface Team {
  day: string; today: string; scope: 'all' | 'department'; live: boolean; people: ({ person: { id: string; name: string; department: string | null }; state: DailyState; note: string | null; confirmedAt: string | null; label: string | null } & Counts)[];
  digest: { finished: Shared[]; submitted: Shared[]; posts: Shared[]; blocked: Shared[]; promises: Shared[]; confirmed: number; open: number; missing: number; away: number; nothing: number };
}
export const DAILY: Record<DailyState, [string, ChipTone]> = { confirmed: ['Confirmed', 'success'], changed: ['Changed since', 'warning'], draft: ['Not confirmed yet', 'neutral'], missing: ['Not confirmed', 'warning'], away: ['Away', 'neutral'], none: ['Nothing recorded', 'neutral'] };
/** What the day looks like in a few words. Only things that were recorded are named. */
export const inShort = (c: Counts) => [c.finished && `${c.finished} finished`, c.submitted && `${c.submitted} sent for review`, c.posts && plural(c.posts, 'post'), c.blocked && `${c.blocked} blocked`, c.minutes !== null && c.minutes >= 1 && `${spent(c.minutes)} logged`].filter(Boolean).join(', ');
export const countsOf = (f: Facts): Counts => ({ finished: f.finished.length, submitted: f.submitted.length, posts: f.posts.length, blocked: f.now ? f.now.blocked.length : f.blocked.length, minutes: f.time?.minutes ?? null });
