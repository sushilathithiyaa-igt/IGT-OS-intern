'use client';

import { Suspense, useDeferredValue, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loading, TableBox } from '@/components/hr/shared';
import DocDialog, { NewDoc } from '@/components/knowledge/DocDialog';
import { FilterBar, SearchField, SelectField } from '@/components/ui/Field';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useAuth } from '@/contexts/AuthContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { shortDate } from '@/lib/format';
import { CATEGORY, docState, type Doc, type DocList } from '@/lib/knowledge';
import { useApi } from '@/lib/useApi';

const SHOW: [string, string, (d: Doc) => boolean][] = [['live', 'Published', d => !!d.publishedVersion && !d.archivedAt], ['open', 'In preparation', d => !!d.openStatus && !d.archivedAt], ['due', 'Review due', d => d.reviewLate], ['old', 'Archived', d => !!d.archivedAt]];
function Knowledge() {
  const { user } = useAuth(), q = useSearchParams(), [text, setText] = useState(''), asked = useDeferredValue(text.trim()), [show, setShow] = useState('live'), [kind, setKind] = useState('all'), [open, setOpen] = useState<string | null>(q.get('doc')), [adding, setAdding] = useState(false);
  const { data, error, reload } = useApi<DocList>(`/api/knowledge${asked ? `?q=${encodeURIComponent(asked)}` : ''}`), all = data?.documents ?? [], rows = all.filter(d => SHOW.find(([k]) => k === show)![2](d) && (kind === 'all' || d.category === kind)), viewer = user?.role === 'viewer';
  return <div className="ws">
    <PageHeader title="Knowledge base" subtitle="How we work, and what applies for each client." actions={!viewer && <button type="button" className="btn-primary" onClick={() => setAdding(true)}>New document</button>} />
    <div className="grid grid-cols-1 gap-[18px]">
      <FilterBar active={!!text || show !== 'live' || kind !== 'all'} onReset={() => { setText(''); setShow('live'); setKind('all'); }}><SearchField label="Search titles and text" value={text} onChange={setText} />
        <SelectField label="Show" value={show} onChange={setShow}>{SHOW.map(([k, w, t]) => <option key={k} value={k}>{w}{data ? ` (${all.filter(t).length})` : ''}</option>)}</SelectField><SelectField label="Kind" value={kind} onChange={setKind}><option value="all">All</option>{Object.entries(CATEGORY).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</SelectField></FilterBar>
      <Panel id="documents" title="Documents">
        {!data ? <Loading error={error} reload={reload} what="The documents" /> : !rows.length ? <p className="text-text-2">{text || kind !== 'all' || show !== 'live' ? 'Nothing matches these filters.' : 'No document is published yet.'}</p>
          : <TableBox label="Documents"><table className="ws-table"><thead><tr><th scope="col">Document</th><th scope="col">Status</th><th scope="col">Owner</th><th scope="col">Next review</th></tr></thead><tbody>{rows.map(d => { const [word, tone] = docState(d); return <tr key={d.id}><td className="min-w-[14rem] [overflow-wrap:anywhere]"><button type="button" className="text-left font-medium hover:text-primary" onClick={() => setOpen(d.id)}>{d.title}</button><small className="block text-label text-text-2">{[CATEGORY[d.category], d.clientName, d.department && DEPARTMENT_LABEL[d.department]].filter(Boolean).join(', ')}</small>{d.snippet && <small className="block text-label text-text-2">{d.snippet}</small>}</td>
            <td><StatusChip tone={tone}>{word}</StatusChip>{d.publishedVersion && d.openStatus && <small className="block text-label text-text-2">Version {d.openVersion} in preparation</small>}</td><td>{d.ownerName ?? 'Nobody'}</td><td className="tabular whitespace-nowrap">{d.reviewOn ? shortDate(d.reviewOn) : 'Not set'}</td></tr>; })}</tbody></table></TableBox>}
      </Panel>
    </div>
    {adding && <NewDoc onClose={() => setAdding(false)} onDone={d => { reload(); setShow('open'); setOpen(d.id); }} />}{open && <DocDialog key={open} id={open} onClose={() => setOpen(null)} onChanged={reload} />}
  </div>;
}
export default function KnowledgePage() { return <Suspense fallback={null}><Knowledge /></Suspense>; }
