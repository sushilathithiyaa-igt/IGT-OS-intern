'use client';

import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import { useConfirm } from '@/contexts/ConfirmContext';
import { monthName, problem, shiftMonth } from '@/lib/hr';

/** A dialog with one form: shows the server's refusal inside, blocks double sending, and asks before typed work is lost. */
export function FormDialog({ title, subtitle, submit, danger, disabled, size, onSend, onClose, children }: {
  title: string; subtitle?: React.ReactNode; submit: string; danger?: boolean; disabled?: boolean; size?: 'sm' | 'md' | 'lg'; onSend: (f: FormData) => Promise<unknown>; onClose: () => void; children: React.ReactNode;
}) {
  const id = React.useId(), confirm = useConfirm(), dirty = useRef(false);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const close = async () => { if (!dirty.current || (await confirm('Discard what you entered?', { confirmLabel: 'Discard', danger: true }))) onClose(); };
  const save = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const data = new FormData(e.currentTarget); setBusy(true); setError('');
    try { await onSend(data); onClose(); } catch (err) { setError(problem(err)); setBusy(false); }
  };
  return (
    <Dialog title={title} subtitle={subtitle} size={size} onClose={close} footer={<><button type="button" className="btn-secondary" onClick={close}>Close</button><button form={id} className={danger ? 'btn-danger' : 'btn-primary'} disabled={busy || disabled}>{busy ? 'Saving…' : submit}</button></>}>
      <form id={id} onSubmit={save} onChange={() => { dirty.current = true; }} className="grid gap-3 sm:grid-cols-2">
        {children}
        {error && <p role="alert" className="text-error sm:col-span-2">{error}</p>}
      </form>
    </Dialog>
  );
}
/** A labelled control inside FormDialog. */
export const Lbl = ({ label, wide, hint, children }: { label: string; wide?: boolean; hint?: React.ReactNode; children: React.ReactNode }) => (
  <div className={wide ? 'sm:col-span-2' : ''}><label className="block text-label font-medium text-text-2">{label}<span className="mt-1 block">{children}</span></label>{hint && <p className="mt-1 text-meta text-text-3">{hint}</p>}</div>
);
export const INPUT = 'input-base w-full';

export function Stepper({ label, text, onPrev, onNext, next = true }: { label: string; text: string; onPrev: () => void; onNext: () => void; next?: boolean }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      <button type="button" className="icon-btn" aria-label={`Previous ${label.toLowerCase()}`} onClick={onPrev}><ChevronLeft aria-hidden className="h-4 w-4" /></button>
      <span className="min-w-[8.5rem] text-center font-medium" aria-live="polite">{text}</span>
      <button type="button" className="icon-btn disabled:opacity-40" disabled={!next} aria-label={`Next ${label.toLowerCase()}`} onClick={onNext}><ChevronRight aria-hidden className="h-4 w-4" /></button>
    </div>
  );
}
export const MonthStepper = ({ month, onChange, max }: { month: string; onChange: (m: string) => void; max?: string }) =>
  <Stepper label="Month" text={monthName(month)} onPrev={() => onChange(shiftMonth(month, -1))} onNext={() => onChange(shiftMonth(month, 1))} next={!max || month < max} />;

/** A wide table scrolls inside its own box, reachable by keyboard. */
export const TableBox = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={label}>{children}</div>;

export function Loading({ error, reload, what }: { error: string | null; reload?: () => void; what: string }) {
  return error ? <p role="alert" className="text-text-2">{what} could not be loaded. {error} {reload && <button type="button" className="btn-secondary btn-sm ml-2" onClick={reload}>Try again</button>}</p> : <p role="status" className="text-text-2">Loading…</p>;
}
/** Says plainly that a company decision is still open. */
export const PolicyNote = ({ children }: { children: React.ReactNode }) => <p role="note" className="rounded-[var(--radius-control)] border border-border bg-surface px-4 py-3 text-warning">{children}</p>;
export const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => <div><dt className="text-text-2">{label}</dt><dd className="tabular text-right font-medium">{children}</dd></div>;
