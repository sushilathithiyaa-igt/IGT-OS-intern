import React from 'react';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';

// One hue per department (semantic --c-dept-* tokens, tuned per theme). Text label always accompanies the colour.
export default function DepartmentChip({ department }: { department: string | null | undefined }) {
  if (!department) return <span className="text-meta text-[var(--c-text-3)]">No department</span>;
  const c = `var(--c-dept-${department}, var(--c-text-2))`;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-chip)] px-2 py-0.5 text-meta font-medium whitespace-nowrap"
      style={{ color: c, background: `color-mix(in srgb, ${c} 12%, transparent)`, border: `1px solid color-mix(in srgb, ${c} 30%, transparent)` }}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-sm" style={{ background: c }} />
      {DEPARTMENT_LABEL[department] ?? department}
    </span>
  );
}
