import React from 'react';

// One predictable page head: optional date line, title, one sentence, optional meta row, actions on the right.
export default function PageHeader({ title, subtitle, actions, meta, eyebrow }: {
  title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; meta?: React.ReactNode; eyebrow?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 pb-6">
      <div className="min-w-0">
        {eyebrow && <p className="text-label text-[var(--c-text-2)]">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {subtitle && <div className="mt-1.5 max-w-[64ch] text-lead text-[var(--c-text-2)] md:text-[16px] md:leading-6 [&_b]:font-semibold [&_b]:text-[var(--c-text)]">{subtitle}</div>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2 text-label text-[var(--c-text-2)]">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 max-lg:w-full lg:flex-none">{actions}</div>}
    </header>
  );
}
