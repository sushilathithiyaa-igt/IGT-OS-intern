'use client';

import React, { useRef } from 'react';

export interface TabDef { key: string; label: string; count?: number }

// Segmented tabs (WAI-ARIA): roving tabindex, Left/Right/Home/End. Panels are rendered by the caller with role="tabpanel" + aria-labelledby={`tab-${key}`}.
export default function Tabs({ tabs, value, onChange, label }: { tabs: TabDef[]; value: string; onChange: (k: string) => void; label: string }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next].key);
    refs.current[tabs[next].key]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="seg">
      {tabs.map((t, i) => (
        <button key={t.key} ref={el => { refs.current[t.key] = el; }} id={`tab-${t.key}`} role="tab" type="button" aria-selected={t.key === value} aria-controls={`panel-${t.key}`}
          tabIndex={t.key === value ? 0 : -1} onClick={() => onChange(t.key)} onKeyDown={e => onKey(e, i)}>
          {t.label}{t.count != null && <span className="ml-1.5 tabular">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
