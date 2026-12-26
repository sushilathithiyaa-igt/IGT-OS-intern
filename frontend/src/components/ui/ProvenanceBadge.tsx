import React from 'react';

// Data provenance classes (docs/igt-os/DATA_PROVENANCE.md). Every management-facing number should carry one.
export type Provenance = 'LIVE API' | 'DATABASE' | 'DERIVED' | 'VALIDATED MANUAL IMPORT' | 'DEMO / SEED' | 'UNKNOWN' | 'ACCESS REQUIRED';

const TONE: Record<Provenance, string> = {
  'LIVE API': 'var(--c-success)',
  DATABASE: 'var(--c-text-2)',
  DERIVED: 'var(--c-text-2)',
  'VALIDATED MANUAL IMPORT': 'var(--c-text-2)',
  'DEMO / SEED': 'var(--c-warning)',
  UNKNOWN: 'var(--c-warning)',
  'ACCESS REQUIRED': 'var(--c-warning)',
};

const LABEL: Record<Provenance, string> = {
  'LIVE API': 'Live', DATABASE: 'From the database', DERIVED: 'Calculated', 'VALIDATED MANUAL IMPORT': 'Checked import',
  'DEMO / SEED': 'Sample data', UNKNOWN: 'Source unknown', 'ACCESS REQUIRED': 'Not connected',
};

export default function ProvenanceBadge({ kind, note }: { kind: Provenance; note?: string }) {
  return (
    <span
      title={note ?? kind}
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-meta font-medium whitespace-nowrap"
      style={{ color: TONE[kind], background: `color-mix(in srgb, ${TONE[kind]} 10%, transparent)` }}
    >
      {LABEL[kind]}
    </span>
  );
}
