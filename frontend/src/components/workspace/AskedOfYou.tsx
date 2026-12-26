'use client';

import Link from 'next/link';
import { CoverAnswer } from '@/components/clients/OwnershipPanel';
import Panel from '@/components/ui/Panel';
import { plural, shortDate } from '@/lib/format';
import { span } from '@/lib/hr';
import { useApi } from '@/lib/useApi';

interface Mine { cover: { id: string; clientId: string; clientName: string; ownerName: string; from: string; to: string; status: string; note: string | null; steps: { done: boolean }[] }[]; handovers: { id: string; clientId: string; clientName: string; role: string; fromName: string; lastDay: string }[] }
/** Clients this person was asked to cover or take over, and the ones they cover now. */
export default function AskedOfYou() {
  const { data, reload } = useApi<Mine>('/api/ownership/mine');
  if (!data || !(data.cover.length + data.handovers.length)) return null;
  const asked = data.cover.filter(c => c.status === 'asked').length + data.handovers.length;
  const row = 'flex flex-wrap items-center justify-between gap-x-3 border-b border-border py-2.5 last:border-0';
  return (
    <Panel id="asked" title="Client cover" actions={asked ? `${plural(asked, 'answer')} needed` : undefined}><ul>
      {data.handovers.map(h => <li key={h.id} className={row}><span className="min-w-0 flex-1 basis-56"><b className="block font-semibold">Take over {h.clientName} as {h.role}</b><small className="block text-label text-text-2">From {h.fromName}, who leaves on {shortDate(h.lastDay)}</small></span><CoverAnswer id={h.id} client={h.clientName} path={`/api/offboarding/handover/${h.id}/answer`} onDone={reload} /></li>)}
      {data.cover.map(c => <li key={c.id} className={row}><span className="min-w-0 flex-1 basis-56"><b className="block font-semibold">{c.status === 'accepted' ? <Link href={`/clients/${c.clientId}#ownership`} className="hover:text-primary">You cover {c.clientName}</Link> : `Cover ${c.clientName}`}</b><small className="block text-label text-text-2 [overflow-wrap:anywhere]">For {c.ownerName}, {span(c.from, c.to)}{c.steps.length ? `. Handover ${c.steps.filter(s => s.done).length} of ${c.steps.length} done` : ''}{c.note ? `. ${c.note}` : ''}</small></span>
        {c.status === 'asked' && <CoverAnswer id={c.id} client={c.clientName} onDone={reload} />}</li>)}</ul></Panel>
  );
}
