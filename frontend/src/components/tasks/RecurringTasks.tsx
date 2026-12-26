'use client';

import { useState } from 'react';
import { Pause, Play, Trash2 } from 'lucide-react';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { API_BASE, useApi } from '@/lib/useApi';
import { shortDate } from '@/lib/format';
import { localDay } from '@/lib/taskDates';

interface Template { id: string; title: string; clientId: string; assignedTo: string[]; frequency: 'daily' | 'every_15_days' | 'monthly'; isActive: boolean; startsOn: string; lastGeneratedDate: string | null; priority: string }
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const EVERY = { daily: () => 'Every day', every_15_days: () => 'Every 15 days', monthly: (t: Template) => `Monthly on the ${ordinal(Number(t.startsOn.slice(8, 10)))}${Number(t.startsOn.slice(8, 10)) > 28 ? ' (or the last day)' : ''}` };

/** Recurring schedules: what repeats, for whom, and pause / resume / stop. Tasks already created are never touched. */
export default function RecurringTasks() {
  const { state, showNotice, reloadData } = useApp();
  const confirm = useConfirm();
  const { data, error, loading, reload } = useApi<Template[]>('/api/loop-tasks');
  const [busy, setBusy] = useState('');
  const names = (ids: string[]) => ids.map(i => state.teamMembers.find(m => m.id === i)?.name).filter(Boolean).join(', ') || 'Nobody';

  const change = async (t: Template, method: 'PATCH' | 'DELETE', body?: object) => {
    setBusy(t.id);
    try {
      const r = await fetch(`${API_BASE}/api/loop-tasks/${t.id}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      if (!r.ok) showNotice(`The schedule was not changed: ${(await r.json().catch(() => ({}))).error || r.status}`);
      else { reload(); reloadData(); }
    } catch { showNotice('The schedule was not changed: the server could not be reached.'); }
    setBusy('');
  };

  return (
    <Panel id="recurring" title="Recurring tasks" subtitle="Each schedule creates one task per occurrence. Pausing or stopping never removes tasks that already exist.">
      {loading ? <p role="status" className="text-text-2">Loading…</p> : error ? <p role="alert" className="text-error">{error} <button type="button" className="link-btn" onClick={reload}>Try again</button></p>
        : !data?.length ? <p className="text-text-2">Nothing repeats yet. Choose Repeat when you create a task.</p>
        : <ul>{data.map(t => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 last:border-0">
            <div className="min-w-0 flex-1 basis-60">
              <p className="font-semibold [overflow-wrap:anywhere]">{t.title}</p>
              <p className="text-label text-text-2 [overflow-wrap:anywhere]">{state.clients.find(c => c.id === t.clientId)?.name ?? 'Client not visible to you'} · {names(t.assignedTo)}</p>
              <p className="text-label text-text-2">{EVERY[t.frequency](t)} · {t.lastGeneratedDate ? `last created ${shortDate(t.lastGeneratedDate)}` : `starts ${t.startsOn > localDay() ? shortDate(t.startsOn) : 'today'}`}</p>
            </div>
            <StatusChip tone={t.isActive ? 'success' : 'neutral'}>{t.isActive ? 'Running' : 'Paused'}</StatusChip>
            <div className="flex gap-2">
              <button type="button" disabled={busy === t.id} className="btn-secondary btn-sm" onClick={() => change(t, 'PATCH', { isActive: !t.isActive })}>{t.isActive ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}{t.isActive ? 'Pause' : 'Resume'}<span className="sr-only">: {t.title}</span></button>
              <button type="button" disabled={busy === t.id} className="btn-secondary btn-sm" onClick={async () => { if (await confirm(`Stop '${t.title}' for good? Tasks already created stay.`, { danger: true, confirmLabel: 'Stop' })) change(t, 'DELETE'); }}><Trash2 className="h-4 w-4" aria-hidden />Stop<span className="sr-only">: {t.title}</span></button>
            </div>
          </li>))}</ul>}
    </Panel>
  );
}
