'use client';

import Link from 'next/link';
import { Loading } from '@/components/hr/shared';
import Panel, { PanelLink } from '@/components/ui/Panel';
import { KIND, waited, type Summary } from '@/lib/approvals';
import { plural } from '@/lib/format';
import { useApi } from '@/lib/useApi';

/** What waits for this person's decision. The Command Centre always shows all of it; My Day lists work and posts to review in their own panels, so here it shows only the rest, and only when there is something. */
export default function ApprovalsPanel({ always }: { always?: boolean }) {
  const { data: d, error, reload } = useApi<Summary>(`/api/approvals/summary${always ? '' : '?skip=task,creative,client'}`);
  if (!d) return always || error ? <Panel id="approvals" title="Approvals"><Loading error={error} reload={reload} what="Approvals" /></Panel> : null;
  if (!always && !d.forMe && !d.returned) return null;
  return (
    <Panel id="approvals" title="Approvals" actions={<PanelLink href="/people/approvals">All approvals</PanelLink>}>
      <p className="ws-fig">{d.forMe ? <><b>{d.forMe}</b> waiting for you{d.late ? `, ${d.late} late` : ''}</> : 'Nothing is waiting for you.'}</p>
      {d.top.length > 0 && <ul className="mt-2">{d.top.map(t => <li key={t.key} className="border-b border-border py-2 last:border-0 [overflow-wrap:anywhere]"><Link href="/people/approvals" className="font-medium hover:text-primary">{t.title}</Link><small className={`block text-label ${t.late ? 'text-warning' : 'text-text-2'}`}>{[KIND[t.kind], t.clientName, t.requester].filter(Boolean).join(' · ')}, {waited(t.hours)}</small></li>)}</ul>}
      {always && d.escalated > 0 && <p className="mt-2 text-label text-error">{plural(d.escalated, 'request')} escalated because nobody answered in time.</p>}
      {d.returned > 0 && <p className="mt-2 text-label"><Link href="/people/approvals?tab=sent" className="font-medium text-warning underline-offset-2 hover:underline">{plural(d.returned, 'request')} came back to you</Link></p>}
    </Panel>
  );
}
