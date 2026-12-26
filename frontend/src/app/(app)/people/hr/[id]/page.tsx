'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Download, Trash2, Upload } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import Panel, { PanelLink } from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import OffboardingPanel from '@/components/hr/OffboardingPanel';
import { Fact, FormDialog, INPUT, Lbl, Loading } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { ASSIGNMENT_FUNCTION_LABEL, DEPARTMENT_LABEL, ROLE_LABEL } from '@/lib/adminApi';
import { shortDate } from '@/lib/format';
import { DOCUMENT, EMPLOYMENT, EMPLOYMENT_TYPE, num, problem, send, type BalanceAnswer } from '@/lib/hr';
import { dayOf } from '@/lib/taskDates';
import { API_BASE, useApi } from '@/lib/useApi';

interface Step { id: string; kind: 'onboarding' | 'offboarding'; title: string; dueDate: string | null; doneAt: string | null; doneBy: string | null; critical: boolean }
interface Doc { id: string; category: string; title: string; fileName: string; sizeBytes: number; shared: boolean; createdAt: string; uploadedBy: string | null }
interface Person { id: string; name: string; email: string; employeeId: string | null; title: string | null; department: string | null; role: string; isHead: boolean; managerId: string | null; managerName: string | null; employmentStatus: string | null; employmentType: string | null; joiningDate: string | null; exitDate: string | null; exitReason: string | null; shiftId: string | null; hrNote: string | null }
interface Answer { employee: Person; documents: Doc[]; steps: Step[]; clients: { id: string; name: string; function: string }[]; projects: { id: string; name: string; clientName: string; lead: boolean }[]; pages: string[]; history: { id: string; actorName: string; action: string; createdAt: string }[]; canEditRole: boolean; self: boolean }
const none = (t = 'Not recorded') => <span className="font-normal text-text-2">{t}</span>;
const size = (n: number) => (n < 1_048_576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1_048_576).toFixed(1)} MB`);

function EditDialog({ e, onClose, onDone }: { e: Person; onClose: () => void; onDone: () => void }) {
  const { state } = useApp(), rules = useApi<{ policies: { key: string; value: { id: string; name: string }[] | null }[] }>('/api/hr/policies'), [status, setStatus] = useState(e.employmentStatus ?? '');
  const shifts = rules.data?.policies.find(p => p.key === 'shifts')?.value ?? [], leaving = ['notice', 'exited'].includes(status);
  const KEYS = ['employeeId', 'title', 'managerId', 'employmentStatus', 'employmentType', 'joiningDate', 'exitDate', 'exitReason', 'shiftId', 'hrNote'];
  return (
    <FormDialog title="Edit employee record" subtitle={e.name} size="lg" submit="Save record" onClose={onClose} onSend={async f => { await send(`/api/hr/employees/${e.id}`, Object.fromEntries(KEYS.filter(k => f.has(k)).map(k => [k, f.get(k) || null])), 'PATCH'); onDone(); }}>
      <Lbl label="Employee ID"><input name="employeeId" maxLength={40} defaultValue={e.employeeId ?? ''} className={INPUT} data-autofocus /></Lbl>
      <Lbl label="Designation"><input name="title" maxLength={120} defaultValue={e.title ?? ''} className={INPUT} /></Lbl>
      <Lbl label="Reporting manager"><select name="managerId" defaultValue={e.managerId ?? ''} className={INPUT}><option value="">Not set</option>{state.teamMembers.filter(m => m.id !== e.id && ((m.accountStatus ?? 'active') === 'active' || m.id === e.managerId)).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Lbl>
      <Lbl label="Joining date" hint="Paid leave is credited from this date."><input name="joiningDate" type="date" defaultValue={e.joiningDate ?? ''} className={INPUT} /></Lbl>
      <Lbl label="Employment status"><select name="employmentStatus" value={status} onChange={x => setStatus(x.target.value)} className={INPUT}><option value="">Not recorded</option>{Object.entries(EMPLOYMENT).filter(([k]) => k !== 'exited' || e.employmentStatus === 'exited').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Lbl>
      <Lbl label="Employment type"><select name="employmentType" defaultValue={e.employmentType ?? ''} className={INPUT}><option value="">Not recorded</option>{Object.entries(EMPLOYMENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Lbl>
      {(leaving || e.exitDate) && <><Lbl label="Last working day"><input name="exitDate" type="date" required={leaving} defaultValue={e.exitDate ?? ''} className={INPUT} /></Lbl><Lbl label="Reason for leaving"><input name="exitReason" maxLength={500} defaultValue={e.exitReason ?? ''} className={INPUT} /></Lbl></>}
      {shifts.length > 0 && <Lbl label="Shift"><select key={shifts.length} name="shiftId" defaultValue={e.shiftId ?? ''} className={INPUT}><option value="">Normal working day</option>{shifts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Lbl>}
      <Lbl label="HR note" wide hint="Only HR and leadership can read this."><textarea name="hrNote" rows={3} maxLength={2000} defaultValue={e.hrNote ?? ''} className={INPUT} /></Lbl>
      {status === 'exited' && <p className="text-label text-text-2 sm:col-span-2">This does not close the account. An administrator disables sign-in under Admin.</p>}
    </FormDialog>
  );
}

function LeaveBox({ id }: { id: string }) {
  const { data, error } = useApi<BalanceAnswer>(`/api/leave-requests/balance?userId=${id}`);
  return <Panel id="leave" title="Leave" actions={<PanelLink href="/people/leave">Balances</PanelLink>}>{!data ? <Loading error={error} what="Leave" /> : !data.ready ? <p className="text-text-2">Balances start once the leave policy is approved.</p> : data.joiningDateMissing ? <p className="text-text-2">Add a joining date to start crediting leave.</p> : <dl className="ws-kv">{data.balances.map(b => <Fact key={b.code} label={b.name}>{b.paid ? `${num(b.available)} can be used` : `${num(b.unpaidUsed)} taken`}</Fact>)}</dl>}</Panel>;
}

/** One employee's HR record. Access role, department and sign-in stay in Admin because they change what a person can open. */
export default function EmployeeRecordPage() {
  const { id } = useParams<{ id: string }>(), { data, error, reload } = useApi<Answer>(`/api/hr/employees/${id}`), { showNotice } = useApp(), confirm = useConfirm();
  const [dialog, setDialog] = useState<'edit' | 'upload' | 'onboarding' | 'offboarding' | null>(null);
  if (!data) return <div className="ws"><PageHeader title="Employee" /><Loading error={error} reload={reload} what="This record" /></div>;
  const e = data.employee, run = async (work: () => Promise<unknown>) => { try { await work(); reload(); } catch (x) { showNotice(problem(x)); } };
  const locked = data.self && !data.canEditRole;
  const steps = (kind: 'onboarding' | 'offboarding', title: string) => { const list = data.steps.filter(s => s.kind === kind); return (
    <Panel key={kind} id={kind} title={title} subtitle={list.length ? `${list.filter(s => s.doneAt).length} of ${list.length} done` : undefined} actions={<button type="button" className="btn-secondary btn-sm" onClick={() => setDialog(kind)}>Add steps<span className="sr-only">: {title}</span></button>}>
      {!list.length ? <p className="text-text-2">No steps yet.</p> : <ul>{list.map(s => <li key={s.id} className="flex items-center gap-3 border-b border-border py-1.5 last:border-0"><label className="flex min-h-11 min-w-0 flex-1 items-center gap-3 [overflow-wrap:anywhere]"><input type="checkbox" checked={!!s.doneAt} onChange={x => run(() => send(`/api/hr/checklist/${s.id}`, { done: x.target.checked }, 'PATCH'))} /><span className={s.doneAt ? 'text-text-2' : ''}>{s.title}{s.critical && !s.doneAt && <span className="text-error"> (critical)</span>}<small className="block text-label text-text-2">{s.doneAt ? `Done ${shortDate(dayOf(s.doneAt))}${s.doneBy ? ` by ${s.doneBy}` : ''}` : s.dueDate ? `Due ${shortDate(s.dueDate)}` : 'No date'}</small></span></label>
        {!s.doneAt && (!s.critical || data.canEditRole) && <button type="button" className="icon-btn" aria-label={`Remove step: ${s.title}`} onClick={() => run(() => send(`/api/hr/checklist/${s.id}`, undefined, 'DELETE'))}><Trash2 aria-hidden className="h-4 w-4" /></button>}</li>)}</ul>}
    </Panel>); };
  return (
    <div className="ws">
      <PageHeader title={e.name} subtitle={[e.title, DEPARTMENT_LABEL[e.department ?? '']].filter(Boolean).join(', ') || 'Title not recorded'} actions={<><Link href="/people/hr" className="btn-secondary">Back to HR</Link><button type="button" className="btn-primary" disabled={locked} title={locked ? 'Another HR person or an administrator keeps your own record' : undefined} onClick={() => setDialog('edit')}>Edit record</button></>} />
      <div className="ws-cols">
        <div className="ws-main">
          <Panel id="employment" title="Employment">
            <dl className="ws-kv">
              <Fact label="Employee ID">{e.employeeId ?? none()}</Fact><Fact label="Status">{e.employmentStatus ? EMPLOYMENT[e.employmentStatus] : none()}</Fact><Fact label="Type">{e.employmentType ? EMPLOYMENT_TYPE[e.employmentType] : none()}</Fact>
              <Fact label="Joined">{e.joiningDate ? shortDate(e.joiningDate) : none()}</Fact>{e.exitDate && <Fact label="Last working day">{shortDate(e.exitDate)}{e.exitReason ? `, ${e.exitReason}` : ''}</Fact>}
              <Fact label="Reporting manager">{e.managerName ?? none('Not set')}</Fact><Fact label="Email"><span className="[overflow-wrap:anywhere]">{e.email}</span></Fact>
            </dl>
            {e.hrNote && <p className="mt-3 rounded-[10px] bg-hover px-3 py-2"><b className="font-semibold">HR note</b> {e.hrNote}</p>}
          </Panel>
          <Panel id="documents" title="Documents" subtitle="Private to HR and leadership unless shared with the employee. Every download by HR is recorded." actions={<button type="button" className="btn-secondary btn-sm" onClick={() => setDialog('upload')}><Upload aria-hidden className="h-4 w-4" />Add document</button>}>
            {!data.documents.length ? <p className="text-text-2">No documents yet.</p> : <ul>{data.documents.map(d => <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border py-2.5 last:border-0"><span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]"><b className="font-medium">{d.title}</b><small className="block text-label text-text-2">{DOCUMENT[d.category]} · {size(d.sizeBytes)} · {shortDate(dayOf(d.createdAt))}{d.uploadedBy ? `, ${d.uploadedBy}` : ''}</small></span>
              <StatusChip tone={d.shared ? 'info' : 'neutral'}>{d.shared ? 'Shared with employee' : 'HR only'}</StatusChip><button type="button" className="btn-ghost btn-sm" onClick={() => run(() => send(`/api/hr/documents/${d.id}`, { shared: !d.shared }, 'PATCH'))}>{d.shared ? 'Stop sharing' : 'Share'}<span className="sr-only"> {d.title}</span></button>
              <a className="icon-btn" href={`${API_BASE}/api/hr/documents/${d.id}/download`} aria-label={`Download ${d.title}`}><Download aria-hidden className="h-4 w-4" /></a>
              <button type="button" className="icon-btn" aria-label={`Remove ${d.title}`} onClick={async () => { if (await confirm(`Remove “${d.title}” from this record?`, { confirmLabel: 'Remove', danger: true })) run(() => send(`/api/hr/documents/${d.id}`, { removed: true }, 'PATCH')); }}><Trash2 aria-hidden className="h-4 w-4" /></button></li>)}</ul>}
          </Panel>
          {steps('onboarding', 'Joining')}
          {!data.self && <OffboardingPanel key={data.steps.map(s => s.id + s.doneAt).join()} userId={e.id} onChanged={reload} />}
          {(['notice', 'exited'].includes(e.employmentStatus ?? '') || e.exitDate || data.steps.some(s => s.kind === 'offboarding')) && steps('offboarding', 'Leaving steps')}
        </div>
        <aside className="ws-aside" aria-label="Work and access">
          <LeaveBox id={e.id} />
          <Panel id="clients" title="Clients">{!data.clients.length ? <p className="text-text-2">No client assigned.</p> : <ul>{data.clients.map(c => <li key={c.id + c.function} className="flex justify-between gap-3 border-b border-border py-2 last:border-0"><b className="font-medium">{c.name}</b><span className="text-right text-text-2">{ASSIGNMENT_FUNCTION_LABEL[c.function] ?? c.function}</span></li>)}</ul>}</Panel>
          <Panel id="projects" title="Projects">{!data.projects.length ? <p className="text-text-2">No open project.</p> : <ul>{data.projects.map(p => <li key={p.id} className="border-b border-border py-2 last:border-0"><b className="font-medium">{p.name}</b><small className="block text-label text-text-2">{p.clientName}{p.lead ? ', project lead' : ''}</small></li>)}</ul>}</Panel>
          <Panel id="access" title="Access" actions={data.canEditRole ? <PanelLink href="/admin">Change in Admin</PanelLink> : undefined}><dl className="ws-kv"><Fact label="Role">{ROLE_LABEL[e.role] ?? e.role}{e.isHead ? ', department head' : ''}</Fact><Fact label="Extra pages">{data.pages.length ? data.pages.join(', ') : 'None'}</Fact></dl>{!data.canEditRole && <p className="mt-2 text-label text-text-2">Administrators change role and department.</p>}</Panel>
          {data.history.length > 0 && <Panel id="history" title="Record history"><ul>{data.history.map(h => <li key={h.id} className="border-b border-border py-2 last:border-0"><span className="font-medium first-letter:uppercase inline-block">{h.action.replace(/^hr_/, '').replace(/_/g, ' ')}</span><small className="block text-label text-text-2">{h.actorName}, {shortDate(dayOf(h.createdAt))}</small></li>)}</ul></Panel>}
        </aside>
      </div>
      {dialog === 'edit' && <EditDialog e={e} onClose={() => setDialog(null)} onDone={() => { reload(); showNotice('Record saved.'); }} />}
      {dialog === 'upload' && <FormDialog title="Add document" subtitle={e.name} submit="Upload" onClose={() => setDialog(null)} onSend={async f => { await send(`/api/hr/employees/${e.id}/documents`, f); reload(); }}>
        <Lbl label="Title"><input name="title" required maxLength={200} className={INPUT} data-autofocus /></Lbl><Lbl label="Category"><select name="category" className={INPUT}>{Object.entries(DOCUMENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Lbl><Lbl label="File" wide hint="PDF, JPG or PNG, up to 10 MB"><input name="file" type="file" required accept=".pdf,.jpg,.jpeg,.png" className={INPUT} /></Lbl>
        <label className="flex min-h-11 items-center gap-2 sm:col-span-2"><input type="checkbox" name="shared" value="true" />Share with the employee</label></FormDialog>}
      {(dialog === 'onboarding' || dialog === 'offboarding') && <FormDialog title={dialog === 'onboarding' ? 'Add joining steps' : 'Add leaving steps'} subtitle={e.name} submit="Add steps" onClose={() => setDialog(null)} onSend={async f => { await send(`/api/hr/employees/${e.id}/checklist`, { kind: dialog, titles: String(f.get('titles')).split('\n'), dueDate: f.get('dueDate') || null, critical: f.has('critical') }); reload(); }}>
        <Lbl label="Steps, one on each line" wide><textarea name="titles" required rows={5} className={INPUT} data-autofocus /></Lbl><Lbl label="Due date (optional)" wide><input name="dueDate" type="date" className={INPUT} /></Lbl>{dialog === 'offboarding' && <label className="flex min-h-11 items-center gap-2 sm:col-span-2"><input type="checkbox" name="critical" />Critical: the exit cannot be closed before these are done</label>}</FormDialog>}
    </div>
  );
}
