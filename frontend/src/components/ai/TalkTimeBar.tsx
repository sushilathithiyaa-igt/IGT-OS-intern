'use client';

import { TalkParticipant } from '@/lib/meetingTypes';

interface Props {
  participants: TalkParticipant[];
  clientTalkPercent: number;
  invictusTalkPercent: number;
  conversationBalance: string;
  balanceNote: string;
}

const SENTIMENT_STYLES: Record<string, { bg: string; color: string }> = {
  positive:   { bg: 'var(--c-success-soft)', color: 'var(--c-success)' },
  neutral:    { bg: 'var(--c-surface-3)',    color: 'var(--c-text-2)' },
  cautious:   { bg: 'var(--c-warning-soft)', color: 'var(--c-warning)' },
  frustrated: { bg: 'var(--c-error-soft)',   color: 'var(--c-error)' },
  confused:   { bg: 'var(--c-warning-soft)', color: 'var(--c-warning)' },
};

const BALANCE_STYLES: Record<string, { label: string; color: string; bg: string }> = {
  balanced:       { label: 'Balanced',         color: 'var(--c-success)', bg: 'var(--c-success-soft)' },
  invictus_heavy: { label: 'Invictus-heavy',   color: 'var(--c-warning)', bg: 'var(--c-warning-soft)' },
  client_heavy:   { label: 'Client-heavy',     color: 'var(--c-info)',    bg: 'var(--c-info-soft)' },
};

// Chart series colours (paired with the legend + per-row names, never colour alone).
const SIDE_COLOR = { invictus: 'var(--c-primary)', client: 'var(--c-secondary)', external: 'var(--c-text-3)' };

export default function TalkTimeBar({ participants, clientTalkPercent, invictusTalkPercent, conversationBalance, balanceNote }: Props) {
  const balance = BALANCE_STYLES[conversationBalance] || BALANCE_STYLES.balanced;

  return (
    <div>
      {/* Legend */}
      <div className="flex items-center gap-4 mb-4">
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded-full" style={{ background: SIDE_COLOR.invictus }} />
          <span className="text-xs font-medium text-text-2 tabular-nums">Invictus ({invictusTalkPercent}%)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded-full" style={{ background: SIDE_COLOR.client }} />
          <span className="text-xs font-medium text-text-2 tabular-nums">Client ({clientTalkPercent}%)</span>
        </div>
        <span 
          className="ml-auto text-[11px] font-semibold px-2 py-0.5 rounded-sm"
          style={{ background: balance.bg, color: balance.color }}
        >
          {balance.label}
        </span>
      </div>

      {/* Participant bars */}
      <div className="space-y-3 mb-4">
        {participants.map(p => {
          const sentStyle = SENTIMENT_STYLES[p.sentimentTone] || SENTIMENT_STYLES.neutral;
          const barColor = p.side === 'client' ? SIDE_COLOR.client : p.side === 'external' ? SIDE_COLOR.external : SIDE_COLOR.invictus;

          return (
            <div key={p.name} className="flex items-center gap-3">
              <span 
                className="text-[12px] font-semibold truncate text-text-2 w-[100px] flex-shrink-0"
              >
                {p.name}
              </span>
              <div 
                className="flex-1 rounded-full overflow-hidden h-2 bg-surface-3"
              >
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{ width: `${p.estimatedPercent}%`, background: barColor }}
                />
              </div>
              <span 
                className="text-[12px] font-semibold text-right text-text tabular-nums w-[36px] flex-shrink-0"
              >
                {p.estimatedPercent}%
              </span>
              <span
                className="text-[11px] font-semibold px-1.5 py-0.5 rounded-sm flex-shrink-0"
                style={{ background: sentStyle.bg, color: sentStyle.color }}
              >
                {p.sentimentTone}
              </span>
            </div>
          );
        })}
      </div>

      {/* Balance note */}
      {balanceNote && (
        <p 
          className="text-[12px] rounded-md px-3 py-2 italic border"
          style={{ color: balance.color, background: balance.bg, borderColor: balance.color }}
        >
          {balanceNote}
        </p>
      )}
    </div>
  );
}
