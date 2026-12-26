import React from 'react';

/** One cell of a connected metric strip. Wrap a row of cards in <MetricStrip>. */
export function MetricStrip({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-[var(--c-border)] bg-[var(--c-border)] shadow-[var(--shadow-card)] ${className}`}>
      {children}
    </div>
  );
}

interface DashboardCardProps {
  title: string;
  value: string | number;
  icon?: string;
  subtitle?: string;
  trend?: { value: number; label: string; };
}

export function DashboardCard({ title, value, icon, subtitle, trend }: DashboardCardProps) {
  return (
    <div className="bg-[var(--c-surface)] p-4 flex flex-col justify-between min-w-0">
      <div className="flex justify-between items-start mb-3">
        <h3 className="text-[var(--c-text-2)] font-semibold text-xs">{title}</h3>
        {icon && <span aria-hidden="true" className="material-symbols-outlined text-[var(--c-text-3)] text-xl">{icon}</span>}
      </div>
      <div>
        <p className="text-xl font-semibold tabular-nums text-[var(--c-text)]">{value}</p>
        {subtitle && <p className="text-[var(--c-text-2)] text-xs mt-1">{subtitle}</p>}
        {trend && (
          <p className={`text-xs mt-2 font-medium tabular-nums ${trend.value >= 0 ? 'text-[var(--c-success)]' : 'text-[var(--c-error)]'}`}>
            {trend.value >= 0 ? '▲' : '▼'} {trend.value > 0 ? '+' : ''}{trend.value}% {trend.label}
          </p>
        )}
      </div>
    </div>
  );
}
