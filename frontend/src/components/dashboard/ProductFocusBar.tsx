import { AlertTriangle, CheckCircle2, Zap } from 'lucide-react';

interface ProductFocusBarProps {
  productPercent: number;
  clientPercent: number;
}

export function ProductFocusBar({ productPercent, clientPercent }: ProductFocusBarProps) {
  const isOffTrack = productPercent < 80;

  return (
    <div className={`w-full bg-[var(--c-surface)] border rounded-lg shadow-[var(--shadow-card)] p-5 mb-6 transition-colors ${isOffTrack ? 'border-[var(--c-warning)]' : 'border-[var(--c-border)]'}`}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-[var(--c-text)] text-sm">
          PRODUCT FOCUS — This Week
        </h3>
        {isOffTrack && (
          <span className="inline-flex items-center gap-1 text-warning font-semibold text-xs bg-warning-soft px-2 py-1 rounded-sm">
            <AlertTriangle size={12} aria-hidden="true" /> NEEDS ATTENTION
          </span>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {/* Product Bar */}
        <div className="flex items-center gap-4">
          <div className="flex-1 h-3 bg-[var(--c-surface-3)] rounded-full overflow-hidden flex">
            <div 
              className="h-full bg-[var(--c-primary)] transition-all duration-200"
              style={{ width: `${productPercent}%` }}
            />
          </div>
          <div className="w-48 text-sm flex items-center justify-between">
            <span className="font-semibold tabular-nums text-[var(--c-text)]">{productPercent}%</span>
            <span className="text-[var(--c-text-2)]">WhatsNexus product</span>
          </div>
        </div>

        {/* Client Bar */}
        <div className="flex items-center gap-4">
          <div className="flex-1 h-3 bg-[var(--c-surface-3)] rounded-full overflow-hidden flex">
            <div 
              className="h-full bg-[var(--c-text-3)] transition-all duration-200"
              style={{ width: `${clientPercent}%` }}
            />
          </div>
          <div className="w-48 text-sm flex items-center justify-between">
            <span className="font-semibold tabular-nums text-[var(--c-text)]">{clientPercent}%</span>
            <span className="text-[var(--c-text-2)]">Client delivery</span>
          </div>
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-[var(--c-border)] flex items-center justify-between text-sm">
        <div className="flex items-center gap-2">
          <span className="text-[var(--c-text-2)]">Target: ≥80% product focus</span>
          {isOffTrack ? (
            <span className="inline-flex items-center gap-1 text-warning font-semibold"><AlertTriangle size={14} aria-hidden="true" /> OFF TRACK</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-success font-semibold"><CheckCircle2 size={14} aria-hidden="true" /> ON TRACK</span>
          )}
        </div>
        <div className="inline-flex items-center gap-1 text-[var(--c-text-2)] text-xs">
          <Zap size={12} aria-hidden="true" /> Any week under 80% triggers an alert to leadership
        </div>
      </div>
    </div>
  );
}
