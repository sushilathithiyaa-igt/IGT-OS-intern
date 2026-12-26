'use client';

import { useState } from 'react';
import Link from 'next/link';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { dueText } from '@/lib/format';
import { dayOf, localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

export interface OpenStage { id: string; project_id: string; name: string; kind: string; status: string; due_date: string | null; blocked_reason: string | null; revisions: number; owner_name: string | null; project_name: string; workflow: string | null; client_name: string; branch_name: string | null }
const FILTERS = [['all', 'All'], ['client_approval', 'With the client'], ['review', 'Internal check'], ['work', 'In work'], ['release', 'Ready to release'], ['blocked', 'Blocked']] as const;

/** Where every open project stands right now: the current stage, who holds it and until when. `workflow` narrows it to one kind of work. */
export default function OpenStages({ workflow, title = 'Approvals and current stages' }: { workflow?: string; title?: string }) {
  const { data, error, loading, reload } = useApi<OpenStage[]>('/api/projects/stages/open');
  const [filter, setFilter] = useState<string>('all');
  const today = localDay(), rows = (data ?? []).filter(s => !workflow || s.workflow === workflow);
  const match = (s: OpenStage, k: string) => k === 'all' || (k === 'blocked' ? s.status === 'blocked' : s.kind === k);
  const shown = rows.filter(s => match(s, filter));
  return (
    <Panel id="open-stages" title={title}>
      {error ? <p role="alert" className="text-error">{error} <button type="button" className="link-btn" onClick={reload}>Try again</button></p> : loading ? <p role="status" className="text-text-2">Loading…</p> : !rows.length ? <p className="text-text-2">No open project has milestones yet. Choose a workflow when you create a project, or add milestones on its page.</p> : <>
        <div className="seg" role="group" aria-label="Filter stages">{FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} <span className="tabular font-normal">{rows.filter(s => match(s, k)).length}</span></button>)}</div>
        {!shown.length ? <p className="pt-4 text-text-2">Nothing here right now.</p> : <ul className="mt-2">{shown.map(s => { const due = dayOf(s.due_date); return (
          <li key={s.id} className="border-b border-border last:border-0"><Link href={`/projects/${s.project_id}`} className="grid items-center gap-x-4 gap-y-1 py-3 hover:text-primary sm:grid-cols-[minmax(0,1fr)_minmax(0,150px)_110px]">
            <span className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium">{s.name}</b> {s.status === 'blocked' && <StatusChip tone="danger">Blocked</StatusChip>}<small className="block text-label text-text-2">{s.project_name} · {s.client_name}{s.branch_name ? `, ${s.branch_name}` : ''}{s.blocked_reason ? ` · ${s.blocked_reason}` : ''}</small></span>
            <span className="text-label text-text-2">{s.owner_name ?? 'No owner'}</span><span className={`text-label ${due && due < today ? 'text-error' : 'text-text-2'}`}>{dueText(due, today)}</span></Link></li>); })}</ul>}
      </>}
    </Panel>
  );
}
