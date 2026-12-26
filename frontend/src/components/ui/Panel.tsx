import React from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

/** A quiet "see more" link for a panel header. */
export function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="inline-flex items-center gap-0.5 whitespace-nowrap text-label font-medium text-[var(--c-primary)] hover:underline underline-offset-[3px] max-lg:min-h-11">{children}<ChevronRight aria-hidden className="h-3.5 w-3.5" /></Link>;
}

// Standard content surface: opaque, 18px radius, no outline or shadow. The title sits directly above the content; actions on the right.
export default function Panel({ title, subtitle, actions, children, className = '', bodyClassName = 'px-4 pb-5 pt-3 md:px-[22px]', id }: {
  title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode;
  className?: string; bodyClassName?: string; id?: string;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section id={id} aria-labelledby={title && id ? headingId : undefined} className={`kpi-card min-w-0 ${className}`}>
      {(title || actions) && (
        <header className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pt-5 md:px-[22px] ${/\bp[ty]?-0\b/.test(bodyClassName) ? 'pb-3' : ''}`}>
          <div className={subtitle && actions ? 'min-w-0 flex-1 basis-60' : 'min-w-0'}>
            {title && <h2 id={headingId} className="text-panel font-semibold tracking-[-.01em] text-[var(--c-text)]">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-label text-[var(--c-text-2)]">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2 text-label text-[var(--c-text-2)]">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
