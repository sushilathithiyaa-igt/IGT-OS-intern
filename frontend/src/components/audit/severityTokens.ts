import type { Severity } from '@/lib/auditSeverity';

// Pulse OS: audit severity uses the semantic status tokens (never raw hex).
// Severity is always shown with a text label next to the colour.
export const SEVERITY_TOKENS: Record<Severity, { color: string; soft: string; className: string }> = {
  critical: { color: 'var(--c-error)', soft: 'var(--c-error-soft)', className: 'bg-error-soft text-error' },
  warning: { color: 'var(--c-warning)', soft: 'var(--c-warning-soft)', className: 'bg-warning-soft text-warning' },
  info: { color: 'var(--c-info)', soft: 'var(--c-info-soft)', className: 'bg-info-soft text-info' },
  success: { color: 'var(--c-success)', soft: 'var(--c-success-soft)', className: 'bg-success-soft text-success' },
};
