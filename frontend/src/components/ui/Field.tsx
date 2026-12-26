import React from 'react';

// 36px filter-bar controls with a visible label (never placeholder-only). Use inside <FilterBar>.
export function SelectField({ label, value, onChange, children, className = '' }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 min-w-[9rem] ${className}`}>
      <span className="text-meta font-medium text-[var(--c-text-2)]">{label}</span>
      <select value={value} onChange={e => onChange(e.target.value)} className="input-base h-9 !py-0 pr-8">{children}</select>
    </label>
  );
}

export function SearchField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="flex flex-col gap-1 min-w-[12rem] flex-1">
      <span className="text-meta font-medium text-[var(--c-text-2)]">{label}</span>
      <input type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} className="input-base h-9 !py-0" />
    </label>
  );
}

export function FilterBar({ children, onReset, active }: { children: React.ReactNode; onReset?: () => void; active?: boolean }) {
  return (
    <div role="group" aria-label="Filters" className="kpi-card flex flex-wrap items-end gap-3 p-3 md:p-4">
      {children}
      {onReset && <button type="button" onClick={onReset} disabled={!active} className="btn-ghost h-9 disabled:opacity-40">Reset</button>}
    </div>
  );
}
