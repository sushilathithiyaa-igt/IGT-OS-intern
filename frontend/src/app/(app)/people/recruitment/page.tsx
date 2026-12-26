'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip, { type ChipTone } from '@/components/ui/StatusChip';
import { SelectField } from '@/components/ui/Field';
import { FormDialog, INPUT, Lbl, Loading, TableBox } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { clockTime, plural, shortDate } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { dayOf, istInstant } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

interface Opening { id: string; title: string; department: string; positions: number; status: string; description: string | null }
interface Candidate { id: string; openingId: string; name: string; email: string | null; phone: string | null; source: string | null; stage: string; interviewAt: string | null; createdAt: string; events: { stage: string; note: string | null; at: string; by: string | null }[] }
const STAGE: Record<string, [string, ChipTone]> = { applied: ['Applied', 'neutral'], screening: ['Screening', 'primary'], interview: ['Interview', 'info'], offer: ['Offer', 'warning'], hired: ['Hired', 'success'], rejected: ['Rejected', 'danger'], withdrawn: ['Withdrew', 'neutral'] };
const OPENING: Record<string, string> = { open: 'Open', on_hold: 'On hold', filled: 'Filled', closed: 'Closed' };
const ended = (s: string) => ['hired', 'rejected', 'withdrawn'].includes(s);

function StageDialog({ c, onClose, onDone }: { c: Candidate; onClose: () => void; onDone: () => void }) {
  const [stage, setStage] = useState(c.stage === 'applied' ? 'screening' : c.stage);
  return (
    <FormDialog title={`Move ${c.name}`} submit="Save" onClose={onClose} onSend={async f => {
      const at = String(f.get('at') ?? ''); // entered in Indian time
      await send(`/api/recruitment/candidates/${c.id}/stage`, { stage, note: f.get('note'), interviewAt: at ? istInstant(at.slice(0, 10), +at.slice(11, 13), +at.slice(14, 16)) : null }); onDone();
    }}>
      <Lbl label="Stage or outcome" wide><select className={INPUT} value={stage} onChange={e => setStage(e.target.value)}>{Object.entries(STAGE).filter(([k]) => k !== 'applied').map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></Lbl>
      {stage === 'interview' && <Lbl label="Interview time (India)" wide><input name="at" type="datetime-local" required className={INPUT} /></Lbl>}
      <Lbl label={stage === 'rejected' ? 'Reason' : 'Note (optional)'} wide><textarea name="note" rows={2} required={stage === 'rejected'} maxLength={1000} className={INPUT} /></Lbl>
      {ended(stage) && <p className="text-label text-text-2 sm:col-span-2">An outcome is final. A hired person gets an account from Admin.</p>}
    </FormDialog>
  );
}

/** Openings and candidates, for HR and leadership only. */
export default function RecruitmentPage() {
  const { showNotice } = useApp(), { data, error, reload } = useApi<{ openings: Opening[]; candidates: Candidate[] }>('/api/recruitment');
  const [job, setJob] = useState('all'), [stage, setStage] = useState('active'), [dialog, setDialog] = useState<'opening' | 'candidate' | null>(null), [move, setMove] = useState<Candidate | null>(null), [see, setSee] = useState<Candidate | null>(null);
  const openings = data?.openings ?? [], open = openings.filter(o => o.status === 'open'), title = (id: string) => openings.find(o => o.id === id)?.title ?? '';
  const list = (data?.candidates ?? []).filter(c => (job === 'all' || c.openingId === job) && (stage === 'all' || (stage === 'active' ? !ended(c.stage) : c.stage === stage)));
  const change = async (o: Opening, status: string) => { try { await send(`/api/recruitment/openings/${o.id}`, { status }, 'PATCH'); reload(); } catch (e) { showNotice(problem(e)); } };
  return (
    <div className="ws">
      <PageHeader title="Recruitment" subtitle="Job openings and the people who applied. Visible to HR and leadership only." actions={<><button type="button" className="btn-secondary" onClick={() => setDialog('opening')}><Plus aria-hidden className="h-4 w-4" />New opening</button><button type="button" className="btn-primary" disabled={!open.length} onClick={() => setDialog('candidate')}><Plus aria-hidden className="h-4 w-4" />Add candidate</button></>} />
      {!data ? <Loading error={error} reload={reload} what="Recruitment" /> : <div className="grid gap-[18px]">
        <Panel id="openings" title="Openings">{!openings.length ? <p className="text-text-2">No job openings yet.</p> : <ul>{openings.map(o => { const n = data.candidates.filter(c => c.openingId === o.id); return <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 last:border-0"><span className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]"><b className="font-semibold">{o.title}</b><small className="block text-label text-text-2">{DEPARTMENT_LABEL[o.department]} · {plural(o.positions, 'position')} · {plural(n.length, 'candidate')}, {n.filter(c => c.stage === 'hired').length} hired</small>{o.description && <small className="block text-label text-text-2">{o.description}</small>}</span>
          <select aria-label={`Status of ${o.title}`} className="input-base h-9 !w-32 !py-0" value={o.status} onChange={e => change(o, e.target.value)}>{Object.entries(OPENING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></li>; })}</ul>}</Panel>
        <Panel id="candidates" title="Candidates" bodyClassName="px-4 pb-4 pt-3 md:px-[22px]">
          <div className="mb-3 flex flex-wrap gap-3"><SelectField label="Opening" value={job} onChange={setJob}><option value="all">All</option>{openings.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}</SelectField><SelectField label="Stage" value={stage} onChange={setStage}><option value="active">In progress</option>{Object.entries(STAGE).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}<option value="all">All</option></SelectField></div>
          {!list.length ? <p className="text-text-2">No candidate here.</p> : <TableBox label="Candidates"><table className="ws-table min-w-[720px]"><thead><tr><th>Name</th><th>Opening</th><th>Stage</th><th>Interview</th><th>Source</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{list.map(c => <tr key={c.id}><td><button type="button" className="text-left font-medium hover:text-primary hover:underline" onClick={() => setSee(c)}>{c.name}</button></td><td>{title(c.openingId)}</td><td className="n"><StatusChip tone={STAGE[c.stage][1]}>{STAGE[c.stage][0]}</StatusChip></td><td className="n tabular">{c.interviewAt ? `${shortDate(dayOf(c.interviewAt))}, ${clockTime(c.interviewAt)}` : '—'}</td><td>{c.source ?? '—'}</td><td className="n text-right">{!ended(c.stage) && <button type="button" className="btn-secondary btn-sm" onClick={() => setMove(c)}>Move<span className="sr-only"> {c.name}</span></button>}</td></tr>)}</tbody></table></TableBox>}
        </Panel>
      </div>}
      {dialog === 'opening' && <FormDialog title="New opening" submit="Create opening" onClose={() => setDialog(null)} onSend={async f => { await send('/api/recruitment/openings', { title: f.get('title'), department: f.get('department'), positions: Number(f.get('positions')), description: f.get('description') }); reload(); }}>
        <Lbl label="Job title" wide><input name="title" required maxLength={120} className={INPUT} data-autofocus /></Lbl><Lbl label="Department"><select name="department" className={INPUT}>{Object.entries(DEPARTMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Lbl><Lbl label="Positions"><input name="positions" type="number" min={1} max={100} defaultValue={1} required className={INPUT} /></Lbl><Lbl label="Description (optional)" wide><textarea name="description" rows={3} maxLength={4000} className={INPUT} /></Lbl></FormDialog>}
      {dialog === 'candidate' && <FormDialog title="Add candidate" submit="Add candidate" onClose={() => setDialog(null)} onSend={async f => { await send('/api/recruitment/candidates', Object.fromEntries(['openingId', 'name', 'email', 'phone', 'source'].map(k => [k, f.get(k)]))); reload(); }}>
        <Lbl label="Name" wide><input name="name" required maxLength={120} className={INPUT} data-autofocus /></Lbl><Lbl label="Opening" wide><select name="openingId" className={INPUT}>{open.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}</select></Lbl><Lbl label="Email"><input name="email" type="email" maxLength={200} className={INPUT} /></Lbl><Lbl label="Phone"><input name="phone" type="tel" maxLength={40} className={INPUT} /></Lbl><Lbl label="Source" wide><input name="source" maxLength={120} placeholder="Referral, job portal" className={INPUT} /></Lbl></FormDialog>}
      {move && <StageDialog c={move} onClose={() => setMove(null)} onDone={reload} />}
      {see && <Dialog title={see.name} subtitle={title(see.openingId)} onClose={() => setSee(null)}><dl className="ws-kv"><div><dt className="text-text-2">Email</dt><dd>{see.email ?? 'Not given'}</dd></div><div><dt className="text-text-2">Phone</dt><dd>{see.phone ?? 'Not given'}</dd></div></dl><h3 className="ws-group">History</h3><ul>{see.events.map((e, i) => <li key={i} className="border-b border-border py-2 last:border-0"><b className="font-medium">{STAGE[e.stage][0]}</b> <span className="text-label text-text-2">{shortDate(dayOf(e.at))}{e.by ? `, ${e.by}` : ''}</span>{e.note && <p>{e.note}</p>}</li>)}</ul></Dialog>}
    </div>
  );
}
