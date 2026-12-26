'use client';

import { useState } from 'react';
import { Fact, INPUT, Lbl, Loading } from '@/components/hr/shared';
import { when } from '@/components/register/RecordParts';
import Dialog from '@/components/ui/Dialog';
import StatusChip from '@/components/ui/StatusChip';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { DAILY, spent, type Facts, type Line, type Report } from '@/lib/daily';
import { clockTime, longDate, shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { useApi } from '@/lib/useApi';

function Lines({ title, list, by }: { title: string; list: Line[]; by?: string }) {
  if (!list.length) return null;
  return <section aria-label={title}><h3 className="font-semibold">{title} <span className="tabular font-normal text-text-2">{list.length}</span></h3>
    <ul>{list.map(l => <li key={l.id} className="border-b border-border py-2 last:border-0 [overflow-wrap:anywhere]"><b className="block font-medium leading-5">{l.title}</b>
      <small className="block text-label text-text-2">{[l.client, l.what, l.by && `${by ?? 'by'} ${l.by}`, l.due && `${l.late ? 'late since' : 'due'} ${shortDate(l.due)}`].filter(Boolean).join(' · ')}</small>{l.reason && <span className="block text-label">{l.reason}</span>}</li>)}</ul></section>;
}
function attendance(f: Facts) {
  const a = f.attendance; if (!a) return 'Not recorded';
  if (a.clockIn) return a.missed ? `In at ${clockTime(a.clockIn)}, clock-out missing` : a.clockOut ? `${clockTime(a.clockIn)} to ${clockTime(a.clockOut)}` : `In at ${clockTime(a.clockIn)}`;
  return a.state === 'leave' ? `On leave (${a.label})` : a.state === 'holiday' ? `Holiday: ${a.label}` : a.state === 'off' ? 'Day off' : 'Not recorded';
}
export function DayFacts({ facts: f }: { facts: Facts }) {
  return <div className="grid grid-cols-1 gap-4">
    <dl className="ws-kv"><Fact label="Attendance">{attendance(f)}</Fact><Fact label="Time on tasks">{f.time ? `${spent(f.time.minutes)}${f.time.running ? ', timer still running' : ''}` : 'Not recorded'}</Fact></dl>
    <Lines title="Finished" list={f.finished} by="approved by" /><Lines title="Sent for review" list={f.submitted} /><Lines title="Came back" list={f.returned} by="from" /><Lines title="Blocked" list={f.now ? f.now.blocked : f.blocked} />
    <Lines title="Worked on" list={f.started} /><Lines title="Posts" list={f.posts} /><Lines title="Reviewed for others" list={f.reviewed} /><Lines title="Handed out" list={f.created} /><Lines title="Projects" list={f.projects} /><Lines title="Client commitments" list={f.promises} />
    {f.now ? <Lines title={`Next, from ${shortDate(f.now.nextDay)}`} list={f.now.next} /> : <p className="text-label text-text-2">What was open that evening is only recorded on the day itself.</p>}
    {f.time && f.time.tasks.length > 0 && <details><summary className="cursor-pointer py-1 font-medium">Time by task</summary><dl className="ws-kv">{f.time.tasks.map(t => <Fact key={t.id} label={t.title}>{spent(t.minutes)}</Fact>)}</dl></details>}
  </div>;
}
/** One person's day. The person themself can add a note and confirm it; everybody else only reads. */
export default function ReportDialog({ path, onClose, onChanged }: { path: string; onClose: () => void; onChanged?: () => void }) {
  const { data: r, error, reload } = useApi<Report>(path), { showNotice } = useApp(), confirm = useConfirm(), [note, setNote] = useState<string | null>(null), [busy, setBusy] = useState(false), [refused, setRefused] = useState('');
  const text = note ?? r?.confirmed?.note ?? '', typed = note !== null && note.trim() !== (r?.confirmed?.note ?? ''), again = !!r?.confirmed && !typed && r.state === 'confirmed';
  const close = async () => { if (!typed || (await confirm('Discard your note?', { confirmLabel: 'Discard', danger: true }))) onClose(); };
  const save = async () => {
    setBusy(true); setRefused('');
    try { await send('/api/daily-reports/confirm', { day: r!.day, digest: r!.digest, note: text }); showNotice('Your daily report is confirmed.'); onChanged?.(); onClose(); }
    catch (e) { setRefused(problem(e)); setBusy(false); reload(); }
  };
  if (!r) return <Dialog title="Daily report" onClose={onClose}><Loading error={error} reload={reload} what="This report" /></Dialog>;
  const [word, tone] = DAILY[r.state];
  return <Dialog title={r.mine ? 'Your daily report' : r.person.name} subtitle={longDate(new Date(`${r.day}T12:00:00+05:30`))} size="lg" onClose={close} footer={<><button type="button" className="btn-secondary" onClick={close}>Close</button>{r.canConfirm && <button type="button" className="btn-primary" disabled={busy || again} onClick={save}>{busy ? 'Saving…' : again ? 'Confirmed' : r.confirmed ? 'Confirm the change' : 'Confirm'}</button>}</>}>
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center gap-2"><StatusChip tone={tone}>{word}</StatusChip>{r.confirmed && <span className="text-label text-text-2">{when(r.confirmed.at)}, version {r.confirmed.version}</span>}</div>
      {r.state === 'changed' && <p role="note" className="text-warning">Something was recorded after this was confirmed. Below is the day as it stands now.</p>}
      {r.empty && <p className="text-text-2">No work was recorded on this day.</p>}
      <DayFacts facts={r.facts} />
      {r.canConfirm ? <Lbl label="Note" hint="Only if something is missing. To correct a task or a time, change it there. No passwords or patient details."><textarea rows={3} maxLength={1000} value={text} onChange={e => setNote(e.target.value)} className={INPUT} /></Lbl>
        : <div><h3 className="font-semibold">Note</h3><p className="whitespace-pre-wrap text-text-2 [overflow-wrap:anywhere]">{r.confirmed?.note ?? 'No note.'}</p></div>}
      {r.versions.length > 1 && <details><summary className="cursor-pointer py-1 font-medium">Earlier versions</summary><ul>{r.versions.slice(1).map(v => <li key={v.version} className="border-b border-border py-2 text-label last:border-0">Version {v.version}, {when(v.at)}{v.note ? `: ${v.note}` : ''}</li>)}</ul></details>}
      {refused && <p role="alert" className="text-error">{refused}</p>}
    </div>
  </Dialog>;
}
