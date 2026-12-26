import type { Task } from '@/lib/data';

/**
 * Token maps for task priority + status.
 * Colour is always paired with a text label by the caller (HIG: never colour alone).
 * `fg` = text / dot / bar colour, `bg` = soft chip background. All values are CSS variables so both
 * data-theme values stay legible.
 */
export interface ToneTokens { fg: string; bg: string }

const tone = (name: 'error' | 'warning' | 'success' | 'info'): ToneTokens => ({
  fg: `var(--c-${name})`,
  bg: `var(--c-${name}-soft)`,
});
const neutral: ToneTokens = { fg: 'var(--c-text-2)', bg: 'var(--c-surface-3)' };

export const PRIORITY_TOKENS: Record<Task['priority'], ToneTokens> = {
  critical: tone('error'),
  high: tone('warning'),
  medium: tone('info'),
  low: neutral,
};

export const STATUS_TOKENS: Record<Task['status'], ToneTokens> = {
  todo: neutral,
  in_progress: { fg: 'var(--c-primary)', bg: 'var(--c-primary-soft)' },
  paused: neutral,
  rework: tone('error'),
  in_review: tone('info'),
  blocked: tone('error'),
  done: tone('success'),
  cancelled: { fg: 'var(--c-text-3)', bg: 'var(--c-surface-3)' },
};

export const priorityTone = (p: Task['priority']): ToneTokens => PRIORITY_TOKENS[p] ?? neutral;
export const statusTone = (s: Task['status']): ToneTokens => STATUS_TOKENS[s] ?? neutral;
