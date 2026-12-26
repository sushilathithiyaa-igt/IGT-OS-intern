import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';

interface CampaignCardProps {
  id: string;
  clientCode: string;
  clientName: string;
  channelName: string;
  status: 'LIVE' | 'PROOF WINDOW' | 'NEEDS ATTENTION' | 'PAUSED';
  weekSpend: number;
  budget: number;
  weekLeads: number;
  cpl: number;
  targetCpl?: number;
  lastOptimized: string;
  trend?: {
    value: number; // e.g. 8 for +8%, -5 for -5%
    label: string; // e.g. "vs last week"
  };
  proofDeadline?: string;
  reminderText?: string;
  onLogNumbers?: () => void;
  onOptimize?: () => void;
  onOpen?: () => void;
}

export function CampaignCard(props: CampaignCardProps) {
  const isNeedsAttention = props.status === 'NEEDS ATTENTION';
  const isProofWindow = props.status === 'PROOF WINDOW';
  
  const statusColor = 
    props.status === 'LIVE' ? 'text-success' :
    props.status === 'PROOF WINDOW' ? 'text-error' :
    props.status === 'NEEDS ATTENTION' ? 'text-warning' :
    'text-[var(--c-text-2)]';

  const cardBorder = 
    isNeedsAttention ? 'border-[var(--c-warning)]' :
    isProofWindow ? 'border-[var(--c-error)]' :
    'border-[var(--c-border)]';

  return (
    <div className={`w-full bg-[var(--c-surface)] border ${cardBorder} rounded-lg shadow-[var(--shadow-card)] p-4 mb-4`}>
      <div className="flex items-center justify-between mb-4">
        <h4 className="font-semibold text-[var(--c-text)]">
          <span className="text-[var(--c-text-2)] text-xs mr-2">[{props.clientCode}]</span>
          {props.clientName} — {props.channelName}
        </h4>
        <div className={`flex items-center gap-1.5 text-xs font-semibold ${statusColor}`}>
          <span className="text-[11px]" aria-hidden="true">●</span>
          {props.status}
        </div>
      </div>

      {!isNeedsAttention ? (
        <div className="space-y-2 text-sm text-[var(--c-text-2)]">
          <div className="flex items-center justify-between">
            <span>Week spend: ₹{props.weekSpend.toLocaleString()} / ₹{props.budget.toLocaleString()} budget</span>
            {props.weekSpend <= props.budget ? (
              <span className="inline-flex items-center gap-1 text-success font-semibold"><CheckCircle2 size={14} aria-hidden="true" /> Pacing OK</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-error font-semibold"><AlertTriangle size={14} aria-hidden="true" /> Over pacing</span>
            )}
          </div>
          
          <div className="flex items-center gap-2">
            <span>Week leads: {props.weekLeads}</span>
            <span className="text-[var(--c-border)]">|</span>
            <span>CPL ₹{props.cpl.toLocaleString()}</span>
            
            {props.targetCpl && props.cpl > props.targetCpl && (
              <>
                <span className="text-[var(--c-border)]">|</span>
                <span className="inline-flex items-center gap-1 text-warning font-semibold">Target: ₹{props.targetCpl} <AlertTriangle size={12} aria-hidden="true" /></span>
              </>
            )}
            
            {props.trend && (
              <>
                <span className="text-[var(--c-border)]">|</span>
                <span className={props.trend.value > 0 ? 'text-error' : 'text-success'}>
                  {props.trend.value > 0 ? '▲' : '▼'} {props.trend.value > 0 ? '+' : ''}{props.trend.value}%
                </span>
                <span className="text-xs">{props.trend.label}</span>
              </>
            )}
          </div>

          <div className="flex items-center justify-between mt-4 pt-4 border-t border-[var(--c-border)]">
            {isProofWindow && props.proofDeadline ? (
              <span className="inline-flex items-center gap-1 text-error font-semibold">
                <Clock size={14} aria-hidden="true" /> Proof deadline: {props.proofDeadline}
              </span>
            ) : (
              <span>Last optimized: {props.lastOptimized}</span>
            )}
            
            <button 
              onClick={isProofWindow ? props.onOptimize : props.onLogNumbers}
              className="text-[var(--c-primary)] font-semibold text-xs hover:underline underline-offset-2 min-h-8 px-1 rounded-sm"
            >
              {isProofWindow ? '[Optimize Now →]' : '[Log Numbers →]'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2 text-sm text-[var(--c-text-2)]">
          <div>Last optimized: {props.lastOptimized}</div>
          <div className="text-warning font-medium">Reminder: {props.reminderText || 'Campaign needs attention'}</div>
          <div className="flex justify-end mt-2">
            <button 
              onClick={props.onOpen}
              className="text-warning font-semibold text-xs hover:underline underline-offset-2 min-h-8 px-1 rounded-sm"
            >
              [Open →]
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
