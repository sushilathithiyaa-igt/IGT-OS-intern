'use client';

import { useState } from 'react';
import { FormDialog, INPUT, Lbl } from '@/components/hr/shared';
import { field } from '@/components/register/RecordParts';
import { ApiError } from '@/lib/adminApi';
import { send } from '@/lib/hr';
import { ACTIVITY, OPEN_STAGES, SERVICE, SOURCE, STAGE, WORKFLOW, type Prospect, type Sales } from '@/lib/sales';
import { addDays, localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

/** Every open prospect always has a next step and a day for it. */
export const NextFields = ({ p, focus }: { p?: Prospect; focus?: boolean }) => <>
  <Lbl label="Next step"><input name="nextStep" required maxLength={300} defaultValue={p?.nextStep ?? ''} className={INPUT} data-autofocus={focus || undefined} /></Lbl>
  <Lbl label="Day of the next step"><input name="nextOn" type="date" required min={localDay()} max={addDays(localDay(), 365)} defaultValue={p?.nextOn && p.nextOn >= localDay() ? p.nextOn : ''} className={INPUT} /></Lbl></>;
export const nextBody = (f: FormData) => ({ nextStep: field(f, 'nextStep'), nextOn: field(f, 'nextOn') });
export const ValueFields = ({ v }: { v?: { oneTime?: number | null; monthly?: number | null } }) => <>
  <Lbl label="Project fee (₹)" hint="Once. Leave empty when not known."><input name="oneTime" type="number" min="0" step="0.01" defaultValue={v?.oneTime ?? ''} className={INPUT} /></Lbl>
  <Lbl label="Monthly fee (₹)" hint="Without the client’s advertising money"><input name="monthly" type="number" min="0" step="0.01" defaultValue={v?.monthly ?? ''} className={INPUT} /></Lbl></>;
/** Sent only when the fields were on the form: a person who may not see amounts never sends an empty one over them. */
export const valueBody = (f: FormData) => (f.has('oneTime') ? { oneTime: field(f, 'oneTime'), monthly: field(f, 'monthly') } : {});

const DetailFields = ({ p }: { p?: Prospect }) => <>
  <Lbl label="Company" wide><input name="organisation" required maxLength={160} defaultValue={p?.organisation} className={INPUT} data-autofocus /></Lbl>
  <Lbl label="Contact person"><input name="contactName" maxLength={120} defaultValue={p?.contactName ?? ''} className={INPUT} /></Lbl><Lbl label="City"><input name="city" maxLength={80} defaultValue={p?.city ?? ''} className={INPUT} /></Lbl>
  <Lbl label="Phone"><input name="contactPhone" type="tel" maxLength={40} defaultValue={p?.contactPhone ?? ''} className={INPUT} /></Lbl><Lbl label="E-mail"><input name="contactEmail" type="email" maxLength={160} defaultValue={p?.contactEmail ?? ''} className={INPUT} /></Lbl>
  <Lbl label="Where they come from" wide><select name="source" required defaultValue={p?.source ?? ''} className={INPUT}><option value="">Choose</option>{Object.entries(SOURCE).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
  <fieldset className="sm:col-span-2"><legend className="text-label font-medium text-text-2">Services</legend><div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">{Object.entries(SERVICE).map(([k, w]) => <label key={k} className="flex min-h-9 items-center gap-2"><input type="checkbox" name="services" value={k} defaultChecked={p?.services.includes(k)} />{w}</label>)}</div></fieldset>
  <Lbl label="What they need (optional)" wide><textarea name="need" rows={2} maxLength={1000} defaultValue={p?.need ?? ''} className={INPUT} /></Lbl></>;
const detailBody = (f: FormData) => ({ ...Object.fromEntries(['organisation', 'contactName', 'city', 'contactPhone', 'contactEmail', 'source', 'need'].map(k => [k, field(f, k)])), services: f.getAll('services') });

export function NewProspect({ d, onClose, onDone }: { d: Sales; onClose: () => void; onDone: (id: string) => void }) {
  const [key] = useState(() => crypto.randomUUID()), [twice, setTwice] = useState(false);
  return <FormDialog title="New prospect" subtitle="A company that may become our client. Never patients or leads of a client." submit="Add" size="lg" onClose={onClose} onSend={async f => {
    try { onDone((await send<Prospect>('/api/sales', { key, ...detailBody(f), ...nextBody(f), ...valueBody(f), ownerId: field(f, 'ownerId'), anyway: f.get('anyway') === 'on' })).id); } catch (e) { if (e instanceof ApiError && e.status === 409) setTwice(true); throw e; }
  }}><DetailFields />{d.rights.value && <ValueFields />}{d.rights.assign && <Lbl label="Owner" wide><select name="ownerId" required defaultValue="" className={INPUT}><option value="">Choose</option>{d.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Lbl>}<NextFields />
    {twice && <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="anyway" />This is a different company with a similar name</label>}</FormDialog>;
}
export const EditProspect = ({ p, onClose, onDone }: { p: Prospect; onClose: () => void; onDone: () => void }) => <FormDialog title="Details" subtitle={p.organisation} submit="Save" size="lg" onClose={onClose} onSend={async f => { await send(`/api/sales/${p.id}`, { ...detailBody(f), ...valueBody(f), version: p.version }, 'PATCH'); onDone(); }}><DetailFields p={p} />{p.valueVisible && <ValueFields v={p} />}</FormDialog>;

export const LogActivity = ({ p, onClose, onDone }: { p: Prospect; onClose: () => void; onDone: () => void }) => <FormDialog title="What happened" subtitle={p.organisation} submit="Save" onClose={onClose} onSend={async f => { await send(`/api/sales/${p.id}/activity`, { version: p.version, kind: field(f, 'kind'), happenedOn: field(f, 'happenedOn'), people: field(f, 'people'), summary: field(f, 'summary'), stage: field(f, 'stage'), ...nextBody(f) }); onDone(); }}>
  <Lbl label="Kind"><select name="kind" className={INPUT} data-autofocus>{Object.entries(ACTIVITY).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl><Lbl label="Day"><input name="happenedOn" type="date" required max={localDay()} defaultValue={localDay()} className={INPUT} /></Lbl>
  <Lbl label="With whom (optional)" wide><input name="people" maxLength={300} defaultValue={p.contactName ?? ''} className={INPUT} /></Lbl><Lbl label="What was said or agreed" wide><textarea name="summary" rows={3} required maxLength={2000} className={INPUT} /></Lbl>
  <Lbl label="Stage now" wide><select name="stage" defaultValue={p.stage} className={INPUT}>{OPEN_STAGES.map(k => <option key={k} value={k}>{STAGE[k]}</option>)}</select></Lbl><NextFields p={p} /></FormDialog>;

/** Leadership confirms the client, its owner and the first project. Nothing exists before this form is sent. */
export function SetUpClient({ p, people, onClose, onDone }: { p: Prospect; people: Sales['people']; onClose: () => void; onDone: () => void }) {
  const idea = useApi<{ similar: { id: string; name: string; code: string; archived: boolean }[]; code: string; workflow: string }>(`/api/sales/${p.id}/set-up`), like = (idea.data?.similar ?? []).filter(c => !c.archived);
  const all = useApi<{ id: string; name: string; is_test_fixture?: boolean; archived_at?: string | null }[]>('/api/clients').data ?? [], [pick, setPick] = useState<string | null>(null), choice = pick ?? (like[0]?.id || 'new'), [project, setProject] = useState(true), [twice, setTwice] = useState(false), [reason, setReason] = useState(false);
  return <FormDialog title="Set up the client" subtitle={`${p.organisation}. Check everything: this creates real records.`} submit={choice === 'new' ? 'Create the client' : 'Link the client'} size="lg" disabled={!idea.data} onClose={onClose} onSend={async f => {
    try {
      await send(`/api/sales/${p.id}/set-up`, { version: p.version, ...(choice === 'new' ? { newClient: { name: field(f, 'name'), code: field(f, 'code'), engagement: field(f, 'engagement'), anyway: f.get('anyway') === 'on' } } : { clientId: choice }), ownerId: field(f, 'ownerId'), ownerReason: field(f, 'ownerReason'), ...(project ? { project: { name: field(f, 'project'), workflow: field(f, 'workflow'), leadId: field(f, 'leadId'), targetDate: field(f, 'targetDate') } } : {}) });
      onDone();
    } catch (e) { if (e instanceof ApiError && e.status === 409) { if (/already a client/.test(e.message)) setTwice(true); if (/no confirmed owner/.test(e.message)) setReason(true); } throw e; }
  }}>
    {idea.error && <p role="alert" className="text-error sm:col-span-2">{idea.error}</p>}
    {like.length > 0 && <p role="note" className="text-warning sm:col-span-2">{like[0].name} is already a client. Link it unless this is a different company.</p>}
    <Lbl label="Client" wide><select value={choice} onChange={e => setPick(e.target.value)} className={INPUT} data-autofocus><option value="new">New client</option>{[...like, ...all.filter(c => !c.archived_at && !like.some(x => x.id === c.id))].map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>
    {choice === 'new' && idea.data && <><Lbl label="Client name"><input name="name" required maxLength={160} defaultValue={p.organisation} className={INPUT} /></Lbl><Lbl label="Short code" hint="3 or 4 letters"><input name="code" required minLength={3} maxLength={4} defaultValue={idea.data.code} className={`${INPUT} uppercase`} /></Lbl>
      <Lbl label="Kind of work" wide hint="Finance writes the retainer on the client page."><select name="engagement" required defaultValue="" className={INPUT}><option value="">Choose</option><option value="Active Retainer">Retainer, every month</option><option value="Active Project">Project, once</option></select></Lbl></>}
    <Lbl label={choice === 'new' ? 'Client owner' : 'New client owner (optional)'} hint="The person who answers for this client" wide><select name="ownerId" defaultValue="" className={INPUT}><option value="">{choice === 'new' ? 'Decide later' : 'Keep as it is'}</option>{people.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Lbl>
    {reason && <Lbl label="Or: why this cannot wait for an owner" wide><input name="ownerReason" maxLength={500} className={INPUT} /></Lbl>}
    <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={project} onChange={e => setProject(e.target.checked)} />Create the first project</label>
    {project && idea.data && <><Lbl label="Project name"><input name="project" required maxLength={200} defaultValue={idea.data.workflow === 'website' ? 'Website' : idea.data.workflow === 'campaign' ? 'First campaign' : 'First project'} className={INPUT} /></Lbl><Lbl label="Kind of project"><select name="workflow" defaultValue={idea.data.workflow} className={INPUT}>{Object.entries(WORKFLOW).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl>
      <Lbl label="Project lead"><select name="leadId" required defaultValue="" className={INPUT}><option value="">Choose</option>{people.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Lbl><Lbl label="Target date"><input name="targetDate" type="date" required min={localDay()} className={INPUT} /></Lbl></>}
    {twice && choice === 'new' && <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="anyway" />This is a different company with a similar name</label>}
  </FormDialog>;
}
