'use client';

import { MeetingQuality } from '@/lib/meetingTypes';

// Colour is always paired with the rating word and a glyph (never colour alone).
const RATING_CONFIG = {
  excellent: { glyph: '●', color: 'var(--c-success)', bg: 'var(--c-success-soft)' },
  good:      { glyph: '●', color: 'var(--c-success)', bg: 'var(--c-success-soft)' },
  average:   { glyph: '◐', color: 'var(--c-warning)', bg: 'var(--c-warning-soft)' },
  poor:      { glyph: '▲', color: 'var(--c-error)',   bg: 'var(--c-error-soft)'   },
  alarming:  { glyph: '▲', color: 'var(--c-error)',   bg: 'var(--c-error-soft)'   },
};

const FLAG_LABELS: Record<string, string> = {
  client_dissatisfied: 'Client Dissatisfied',
  talk_imbalance:      'Talk Imbalance',
  no_next_step:        'No Next Step',
  budget_dispute:      'Budget Dispute',
  decision_conflict:   'Decision Conflict',
  client_silent:       'Client Silent',
  meeting_derailed:    'Meeting Derailed',
  deal_at_risk:        'Deal at Risk',
  scope_change:        'Scope Change',
  payment_mentioned:   'Payment Mentioned',
};

interface Props {
  quality: MeetingQuality;
}

export default function MeetingQualityBadge({ quality }: Props) {
  const cfg = RATING_CONFIG[quality.rating] || RATING_CONFIG.average;

  return (
    <div 
      className="rounded-lg p-4 border"
      style={{ background: cfg.bg, borderColor: cfg.color }}
    >
      {/* Score + rating row */}
      <div className="flex items-center gap-4 mb-3">
        <div className="flex items-baseline gap-1">
          <span className="text-4xl font-bold tabular-nums" style={{ color: cfg.color }}>{quality.score}</span>
          <span className="text-lg font-semibold tabular-nums" style={{ color: cfg.color }}>/10</span>
        </div>
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <span aria-hidden="true" className="text-[12px]" style={{ color: cfg.color }}>{cfg.glyph}</span>
            <span className="text-[15px] font-semibold capitalize" style={{ color: cfg.color }}>
              {quality.rating}
            </span>
          </div>
          <p className="text-[12px] text-text-2">Meeting Quality Score</p>
        </div>

        {/* Score bar */}
        <div className="flex-1 ml-4">
          <div className="h-2 rounded-full overflow-hidden bg-surface-3" role="img" aria-label={`Quality score ${quality.score} out of 10`}>
            <div 
              className="h-full rounded-full transition-all duration-200"
              style={{ width: `${quality.score * 10}%`, background: cfg.color }}
            />
          </div>
        </div>
      </div>

      {/* Narrative */}
      {quality.narrative && (
        <p className="text-[13px] mb-3 leading-relaxed text-text-2">
          {quality.narrative}
        </p>
      )}

      {/* Flags */}
      {quality.flags && quality.flags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {quality.flags.map(flag => (
            <span
              key={flag}
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-sm bg-error-soft text-error border border-error/30"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[13px]">warning</span>
              {FLAG_LABELS[flag] || flag}
            </span>
          ))}
        </div>
      )}

      {/* Positives */}
      {quality.positives && quality.positives.length > 0 && (
        <div className="space-y-1">
          {quality.positives.map((p, i) => (
            <p key={i} className="text-[12px] flex items-start gap-1.5 text-success">
              <span aria-hidden="true" className="mt-0.5 flex-shrink-0">✓</span> {p}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
