'use client';
import React, { useEffect, useState } from 'react';
import Dialog from '@/components/ui/Dialog';
import { useApi } from '@/lib/useApi';
import { openTask } from '@/lib/format';
import { isStaffRole } from '@/lib/taskRights';
import {
  STAGE, PLATFORM, PLATFORMS, CONTENT_TYPES, CONTENT_TYPE_LABEL, addMonths, currentStep, dayLabel, isVideo, isWorking, istDateTime, mainStep, monthLabel, nextStep, productionSteps, stepLabel, stepOwner,
  fetchItem, createItem, editItem, transitionItem, blockItem, unblockItem, addAsset, removeAsset,
  type ContentItem, type ContentEvent, type Stage, type Step, type Platform, type ContentType,
} from '@/lib/content';
import type { Person } from './usePlanPeople';
import { AlertChip, Glyph, PlatformTag, PlatformTags, WhereChips } from './ContentBits';

const label = 'text-meta font-medium text-[var(--c-text-2)]';
const field = 'input-base mt-1 w-full';
const Err = ({ msg }: { msg: string }) => (msg ? <p role="alert" className="rounded-[var(--radius-control)] bg-error-soft px-3 py-2 text-label text-error">{msg}</p> : null);
/** Someone who may no longer be chosen (another team, left the company) still shows while they are named on the post. */
const PersonSelect = ({ id, value, onChange, people, text, current }: { id: string; value: string; onChange: (v: string) => void; people: Person[]; text: string; current?: string | null }) => (
  <label className="block" htmlFor={id}><span className={label}>{text}</span>
    <select id={id} className={field} value={value} onChange={e => onChange(e.target.value)}><option value="">Not assigned</option>
      {value && !people.some(p => p.id === value) && <option value={value}>{current ?? 'Current person'}</option>}{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
  </label>
);

interface PlanForm {
  title: string; platform: Platform; also: Platform[]; contentType: ContentType; plannedDate: string; dueDate: string; branchId: string; needsClientApproval: boolean; month: string;
  writerId: string; shooterId: string; creatorId: string; approverId: string; publisherId: string; brief: string;
}
const formOf = (i: Partial<ContentItem>, day: string): PlanForm => ({
  title: i.title ?? '', platform: i.platform ?? 'instagram', also: (i.publications ?? []).map(p => p.platform).filter(p => p !== i.platform), contentType: i.contentType ?? 'reel', plannedDate: i.plannedDate ?? day, dueDate: i.dueDate ?? '',
  branchId: i.branchId ?? '', needsClientApproval: i.needsClientApproval ?? true, month: i.deliverableMonth ?? '', writerId: i.writerId ?? '', shooterId: i.shooterId ?? '', creatorId: i.creatorId ?? '', approverId: i.approverId ?? '', publisherId: i.publisherId ?? '', brief: i.brief ?? '',
});
const bodyOf = ({ also, month, ...f }: PlanForm) => ({ ...f, platforms: [f.platform, ...also.filter(p => p !== f.platform)], shooterId: isVideo(f.contentType) ? f.shooterId : '', ...(month ? { deliverableMonth: month } : {}) });

/** The fields of a post, shared by Add and Edit. */
function PlanFields({ f, set, clientId, people, makers, prefix, item }: { f: PlanForm; set: (p: Partial<PlanForm>) => void; clientId: string; people: Person[]; makers: Person[]; prefix: string; item?: ContentItem }) {
  const branches = useApi<{ id: string; name: string; is_active: boolean }[]>(clientId ? `/api/clients/${clientId}/branches` : null).data?.filter(b => b.is_active || b.id === f.branchId) ?? [];
  const fixed = item?.stage === 'published';
  return (
    <>
      <label className="block sm:col-span-2"><span className={label}>Title</span><input data-autofocus={item ? '' : undefined} className={field} value={f.title} maxLength={200} onChange={e => set({ title: e.target.value })} placeholder="e.g. Diwali greeting reel" required /></label>
      {branches.length > 0 && <label className="block sm:col-span-2"><span className={label}>Branch</span><select className={field} value={f.branchId} disabled={fixed} onChange={e => set({ branchId: e.target.value })}><option value="">Whole client</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      <label className="block"><span className={label}>Platform</span><select className={field} value={f.platform} disabled={fixed} onChange={e => set({ platform: e.target.value as Platform })}>{PLATFORMS.map(p => <option key={p} value={p}>{PLATFORM[p].label}</option>)}</select></label>
      <label className="block"><span className={label}>Format</span><select className={field} value={f.contentType} disabled={fixed} onChange={e => set({ contentType: e.target.value as ContentType })}>{CONTENT_TYPES.map(t => <option key={t} value={t}>{CONTENT_TYPE_LABEL[t]}</option>)}</select></label>
      <fieldset className="sm:col-span-2" disabled={fixed}><legend className={label}>Same creative also goes to</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{PLATFORMS.filter(p => p !== f.platform && p !== 'other').map(p => (
          <label key={p} className="flex min-h-8 items-center gap-1.5 text-label max-lg:min-h-11"><input type="checkbox" checked={f.also.includes(p)} onChange={e => set({ also: e.target.checked ? [...f.also, p] : f.also.filter(x => x !== p) })} />{PLATFORM[p].label}</label>))}</div>
        <p className="mt-1 text-meta text-[var(--c-text-2)]">It counts as one deliverable. Each place is confirmed live separately.</p></fieldset>
      <label className="block"><span className={label}>Planned day</span><input type="date" className={field} value={f.plannedDate} disabled={fixed} onChange={e => set({ plannedDate: e.target.value })} required /></label>
      <label className="block"><span className={label}>Creative ready by</span><input type="date" className={field} value={f.dueDate} max={f.plannedDate || undefined} disabled={fixed} onChange={e => set({ dueDate: e.target.value })} /></label>
      {item && <label className="block sm:col-span-2"><span className={label}>Counts towards</span><select className={field} value={f.month} disabled={fixed} onChange={e => set({ month: e.target.value })}>
        {[...new Set([addMonths(item.deliverableMonth, -1), item.deliverableMonth, addMonths(item.deliverableMonth, 1), f.plannedDate.slice(0, 7)])].filter(m => m.length === 7).sort().map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>}
      <PersonSelect id={`${prefix}-writer`} text={isVideo(f.contentType) ? 'Writes the script' : 'Writes the copy'} value={f.writerId} onChange={v => set({ writerId: v })} people={makers} current={item?.writerName} />
      {isVideo(f.contentType) && <PersonSelect id={`${prefix}-shooter`} text="Shoots it" value={f.shooterId} onChange={v => set({ shooterId: v })} people={makers} current={item?.shooterName} />}
      <PersonSelect id={`${prefix}-creator`} text={isVideo(f.contentType) ? 'Makes it (editing)' : 'Makes it (design)'} value={f.creatorId} onChange={v => set({ creatorId: v })} people={makers} current={item?.creatorName} />
      <PersonSelect id={`${prefix}-approver`} text="Approves it" value={f.approverId} onChange={v => set({ approverId: v })} people={people} current={item?.approverName} />
      <PersonSelect id={`${prefix}-publisher`} text="Posts it" value={f.publisherId} onChange={v => set({ publisherId: v })} people={people} current={item?.publisherName} />
      <label className="flex min-h-9 items-center gap-2 text-label sm:col-span-2"><input type="checkbox" checked={f.needsClientApproval} onChange={e => set({ needsClientApproval: e.target.checked })} />The client also has to approve it before it is posted</label>
      <label className="block sm:col-span-2"><span className={label}>{item ? 'Brief' : 'Brief (optional)'}</span><textarea className={field} rows={3} maxLength={4000} value={f.brief} onChange={e => set({ brief: e.target.value })} /></label>
    </>
  );
}

// A dialog that lists several posts (heatmap cell with more than one post).
export function PostPicker({ title, items, onOpen, onClose }: { title: string; items: ContentItem[]; onOpen: (i: ContentItem) => void; onClose: () => void }) {
  return (
    <Dialog title={title} subtitle="Choose a post to open" onClose={onClose} size="sm">
      <ul className="flex flex-col gap-2">
        {items.map(i => (
          <li key={i.id}>
            <button type="button" data-autofocus={i === items[0] ? '' : undefined} onClick={() => onOpen(i)} className="flex w-full flex-wrap items-center gap-2 rounded-[var(--radius-control)] border border-[var(--c-border)] px-3 py-2 text-left hover:bg-[var(--c-hover)]">
              <PlatformTags item={i} /><span className="min-w-0 flex-1 truncate text-body font-medium">{i.title}</span><WhereChips item={i} /><AlertChip alert={i.alert} />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// ───────────── create ─────────────
export function CreateDialog({ clients, people, makers, defaultDate, defaultClient = '', onCreated, onClose }: {
  clients: { id: string; name: string }[]; people: Person[]; makers: Person[]; defaultDate: string; defaultClient?: string; onCreated: (i: ContentItem) => void; onClose: () => void;
}) {
  const [clientId, setClientId] = useState(clients.some(c => c.id === defaultClient) ? defaultClient : '');
  const [f, setF] = useState<PlanForm>(() => formOf({}, defaultDate));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (!clientId) return setErr('Choose a client');
    if (!f.title.trim()) return setErr('Give the post a title');
    if (!f.plannedDate) return setErr('Choose the day it should go live');
    setBusy(true);
    try { onCreated(await createItem({ ...bodyOf(f), clientId })); }
    catch (x: any) { setErr(x.message); setBusy(false); }
  };
  return (
    <Dialog title="Add content to the plan" subtitle="It starts as Planned. Moving it forward is recorded with who and when." onClose={onClose}
      footer={<><button type="button" className="btn-ghost h-9" onClick={onClose}>Cancel</button><button type="submit" form="content-create" className="btn-primary h-9 disabled:opacity-60" disabled={busy}>{busy ? 'Adding…' : 'Add to plan'}</button></>}>
      <form id="content-create" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2"><span className={label}>Client</span>
          <select data-autofocus className={field} value={clientId} onChange={e => { setClientId(e.target.value); setF(s => ({ ...s, branchId: '' })); }} required><option value="">Select client…</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <PlanFields f={f} set={p => setF(s => ({ ...s, ...p }))} clientId={clientId} people={people} makers={makers} prefix="c" />
        <div className="sm:col-span-2"><Err msg={err} /></div>
      </form>
    </Dialog>
  );
}

// ───────────── detail ─────────────
/** Idea to published in one line. Steps nobody is named for are left out, except the one the post is on. */
function Stepper({ item }: { item: ContentItem }) {
  const now = currentStep(item), type = item.contentType;
  const steps: string[] = [item.brief ? 'brief' : 'idea', ...productionSteps(type).filter(s => s === mainStep(type) || s === now || stepOwner(item, s)), 'internal_review', ...(item.needsClientApproval || now === 'client_approval' ? ['client_approval'] : []), 'approved', 'scheduled', 'published'];
  const at = steps.indexOf(now ?? item.stage);
  return (
    <ol aria-label="Progress" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta">
      {steps.map((s, n) => {
        const text = s in STAGE ? STAGE[s as Stage].label : stepLabel(type, s as Step), done = item.stage === 'published' || n < at, on = n === at && item.stage !== 'published';
        return (
          <li key={s} aria-current={on ? 'step' : undefined} className={`flex items-center gap-1.5 ${on ? 'font-semibold text-[var(--c-text)]' : 'text-[var(--c-text-2)]'}`}>
            {n > 0 && <span aria-hidden className="h-px w-3 bg-[var(--c-border-strong)]" />}
            <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded-full" style={on ? { background: STAGE[item.stage].color } : done ? { background: 'var(--c-primary-soft)', color: 'var(--c-primary)' } : { border: '1.5px solid var(--c-border-strong)' }}>{done && <Glyph name="check" size={12} />}</span>
            {text}{done && <span className="sr-only"> done</span>}
          </li>);
      })}
    </ol>
  );
}

const EVENT_LABEL: Record<string, string> = {
  created: 'Added to the plan', revision_requested: 'Changes requested', rejected: 'Rejected', approved: 'Approved', internally_approved: 'Approved inside the team', submitted: 'Handed in', scheduled: 'Scheduled', published_confirmed: 'Confirmed live',
  edited: 'Edited', asset_added: 'Link added', asset_removed: 'Link removed', blocked: 'Blocked', unblocked: 'Blocker cleared', cancelled: 'Cancelled', reopened: 'Reopened',
};
const FIELD_LABEL: Record<string, string> = { title: 'Title', brief: 'Brief', script: 'Script', caption: 'Caption', hashtags: 'Hashtags', plannedDate: 'Planned day', dueDate: 'Ready by' };
function EventRow({ ev }: { ev: ContentEvent }) {
  const before = Object.entries(ev.changes?.before ?? {}).filter(([, v]) => v);
  const step = ev.kind === 'stage_changed' && ev.toStage ? `Moved to ${STAGE[ev.toStage].label}` : EVENT_LABEL[ev.kind] ?? 'Updated';
  return (
    <li className="relative text-meta">
      <span aria-hidden className="absolute -left-[1.3rem] top-1 h-2 w-2 rounded-full" style={{ background: ev.kind === 'revision_requested' ? 'var(--c-viz-coral)' : ev.kind === 'rejected' || ev.kind === 'blocked' ? 'var(--c-error)' : ev.toStage ? STAGE[ev.toStage].color : 'var(--c-border-strong)' }} />
      <span className="font-medium text-[var(--c-text)]">{step}</span>
      <span className="text-[var(--c-text-3)]"> · {ev.actorName ?? 'Unknown'} · {istDateTime(ev.at)}</span>
      {ev.note && <span className="block text-[var(--c-text-2)] [overflow-wrap:anywhere]">{ev.note}{ev.changes?.version ? ` (version ${ev.changes.version})` : ''}</span>}
      {before.length > 0 && <details className="mt-0.5"><summary className="cursor-pointer font-medium text-[var(--c-primary)]">Earlier version</summary>
        <dl className="mt-1 rounded-[10px] bg-[var(--c-surface-2)] px-3 py-2">{before.map(([k, v]) => <div key={k}><dt className="font-medium text-[var(--c-text-2)]">{FIELD_LABEL[k] ?? k}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</dd></div>)}</dl></details>}
    </li>
  );
}

const Btn = ({ main, busy, onClick, children }: { main?: boolean; busy: boolean; onClick: () => void; children: React.ReactNode }) => <button type="button" className={`${main ? 'btn-primary' : 'btn-outlined'} h-9`} disabled={busy} onClick={onClick}>{children}</button>;
const Wait = ({ children }: { children: React.ReactNode }) => <p className="text-label text-[var(--c-text-2)]">{children}</p>;

type PanelKey = null | 'changes' | 'reject' | 'approve' | 'client' | 'schedule' | 'publish' | 'edit' | 'words' | 'block' | 'cancel' | 'handin';

export function DetailDialog({ initial, people, makers, user, plan, onChanged, onClose }: {
  initial: ContentItem; people: Person[]; makers: Person[]; user: { id: string; role: string }; /** The person has the content plan, not only this one post. */ plan: boolean; onChanged: (i: ContentItem) => void; onClose: () => void;
}) {
  const [item, setItem] = useState<ContentItem>(initial);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<PanelKey>(null);
  const [note, setNote] = useState(''); const [when, setWhen] = useState(''); const [url, setUrl] = useState(''); const [who, setWho] = useState(''); const [where, setWhere] = useState<Platform | ''>(''); const [back, setBack] = useState<Step | ''>('');
  const [edit, setEdit] = useState<PlanForm>(() => formOf(initial, initial.plannedDate));
  const [words, setWords] = useState({ script: '', caption: '', hashtags: '' });
  const [asset, setAsset] = useState({ kind: 'creative', label: '', url: '' });

  useEffect(() => { let live = true; fetchItem(initial.id).then(d => { if (live) { setItem(d); setLoading(false); } }).catch(e => { if (live) { setErr(e.message); setLoading(false); } }); return () => { live = false; }; }, [initial.id]);

  // The same rules the server applies (backend lib/contentWorkflow.ts); here they only keep dead buttons off the screen.
  const staff = isStaffRole(user.role), canApprove = staff || item.approverId === user.id, canPlan = canApprove || item.createdBy === user.id;
  const maker = [item.writerId, item.shooterId, item.creatorId].includes(user.id), canRelease = staff || [item.creatorId, item.approverId, item.publisherId].includes(user.id);
  const viewer = user.role === 'viewer', canWrite = !viewer && (plan || maker || item.publisherId === user.id);
  const step = currentStep(item), working = isWorking(item.stage), type = item.contentType, onMain = step === mainStep(type), next = working && step ? nextStep(item, step) : null;
  const owner = working && step ? stepOwner(item, step) : null, ownerName = [[item.writerId, item.writerName], [item.shooterId, item.shooterName], [item.creatorId, item.creatorName]].find(([i]) => i && i === owner)?.[1] ?? null;
  const handedIn = working && !onMain && item.taskStatus === 'in_review', waiting = item.publications.filter(p => !p.publishedAt), closed = item.stage === 'published' || item.stage === 'cancelled';
  const act = canPlan || plan || owner === user.id;

  const show = (p: PanelKey) => { setPanel(p); setErr(''); setNote(''); setUrl(''); setWho(''); setBack(''); setWhere(waiting[0]?.platform ?? ''); if (p === 'schedule') setWhen(`${item.plannedDate}T10:00`); if (p === 'edit') setEdit(formOf(item, item.plannedDate)); if (p === 'words') setWords({ script: item.script ?? '', caption: item.caption ?? '', hashtags: item.hashtags ?? '' }); };
  const run = async (fn: () => Promise<ContentItem>) => { setBusy(true); setErr(''); try { const n = await fn(); setItem(n); onChanged(n); setPanel(null); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const go = (to: Stage, extra: Omit<Parameters<typeof transitionItem>[1], 'to'> = {}) => run(() => transitionItem(item.id, { to, ...extra }));
  const cancel = <button type="button" className="btn-ghost h-9" onClick={() => { setPanel(null); setErr(''); }}>Cancel</button>;
  const form = (submit: () => void, button: string, body: React.ReactNode) => <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); submit(); }}>{body}<div className="flex gap-2"><button className="btn-primary h-9" disabled={busy}>{button}</button>{cancel}</div></form>;
  const reason = (text: string, placeholder = '') => <label className="block"><span className={label}>{text}</span><textarea data-autofocus className={field} rows={3} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder={placeholder} required /></label>;
  const steps = productionSteps(type).filter(s => s === mainStep(type) || stepOwner(item, s));
  const redo = steps.length > 1 && <label className="block"><span className={label}>Which step has to be done again?</span><select className={field} value={back || mainStep(type)} onChange={e => setBack(e.target.value as Step)}>{steps.map(s => <option key={s} value={s}>{stepLabel(type, s)}</option>)}</select></label>;

  const actions = viewer || item.blockedReason ? null : (
    <div className="flex flex-wrap items-center gap-2">
      {item.stage === 'planned' && (canPlan || plan ? <Btn main busy={busy} onClick={() => go('in_production')}>Start production</Btn> : <Wait>Not started yet. The person who planned it starts production.</Wait>)}
      {item.stage === 'in_production' && (onMain ? (act ? <Btn main busy={busy} onClick={() => go('awaiting_approval')}>Send for approval</Btn> : <Wait>{ownerName ?? 'Nobody'} is working on this.</Wait>)
        : canPlan && next ? <Btn main busy={busy} onClick={() => go('in_production', { step: next })}>{`${handedIn ? `Accept the ${stepLabel(type, step!).toLowerCase()} and start` : 'Start'} ${stepLabel(type, next).toLowerCase()}`}</Btn>
        : owner === user.id && next && !handedIn ? <Btn main busy={busy} onClick={() => show('handin')}>{`Hand in the ${stepLabel(type, step!).toLowerCase()}`}</Btn>
        : <Wait>{handedIn ? `The ${stepLabel(type, step!).toLowerCase()} is handed in and waits for a check.` : `${ownerName ?? 'Nobody'} is working on the ${stepLabel(type, step!).toLowerCase()}.`}</Wait>)}
      {(item.stage === 'changes_requested' || item.stage === 'rejected') && (act ? <Btn main busy={busy} onClick={() => go('in_production')}>{item.stage === 'rejected' ? 'Start a new version' : 'Back to production'}</Btn> : <Wait>{ownerName ?? 'Nobody'} has to make the corrections.</Wait>)}
      {item.stage === 'awaiting_approval' && (canApprove ? <>
        {step === 'client_approval' ? <Btn main busy={busy} onClick={() => show('client')}>Record client approval</Btn> : <Btn main busy={busy} onClick={() => show('approve')}>Approve</Btn>}
        <Btn busy={busy} onClick={() => show('changes')}>Request changes</Btn><Btn busy={busy} onClick={() => show('reject')}>Reject</Btn>
      </> : <Wait>{step === 'client_approval' ? `Waiting for the client. ${item.approverName ?? 'Leadership'} records the answer.` : `Waiting for ${item.approverName ?? 'leadership'} to approve.`}</Wait>)}
      {item.stage === 'approved' && (canRelease ? <><Btn main busy={busy} onClick={() => show('schedule')}>Schedule…</Btn><Btn busy={busy} onClick={() => show('publish')}>Confirm it is live…</Btn></> : <Wait>Approved. {item.publisherName ?? 'The publisher'} or leadership schedules it.</Wait>)}
      {item.stage === 'scheduled' && canRelease && <><Btn main busy={busy} onClick={() => show('publish')}>Confirm it is live…</Btn><Btn busy={busy} onClick={() => go('approved')}>Unschedule</Btn></>}
      {item.stage === 'cancelled' && canPlan && <Btn main busy={busy} onClick={() => go('planned')}>Reopen</Btn>}
    </div>
  );

  return (
    <Dialog title={item.title} subtitle={`${item.clientName}${item.branchName ? `, ${item.branchName}` : ''} · ${CONTENT_TYPE_LABEL[type]} · ${dayLabel(item.plannedDate)}`} onClose={onClose} size="lg">
      <div className="flex flex-col gap-5" aria-busy={loading}>
        <section aria-label="Status" className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-[var(--c-surface-2)] p-3.5">
          <div className="flex flex-wrap items-center gap-2"><WhereChips item={item} /><AlertChip alert={item.alert} />
            {item.revisionCount > 0 && <span className="text-meta text-[var(--c-text-2)]">{item.revisionCount} revision{item.revisionCount === 1 ? '' : 's'} requested</span>}
          </div>
          {item.stage !== 'cancelled' && <Stepper item={item} />}
          {item.blockedReason && <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-error-soft px-3 py-2"><p className="text-label [overflow-wrap:anywhere]"><strong className="text-error">Blocked.</strong> {item.blockedReason}</p>{!viewer && <Btn busy={busy} onClick={() => run(() => unblockItem(item.id))}>Clear the blocker</Btn>}</div>}
          {item.stage === 'scheduled' && item.scheduledAt && <p className="text-label text-[var(--c-text)]"><strong>Scheduled for {istDateTime(item.scheduledAt)}.</strong> This is a plan, not proof: nobody has confirmed it is live.</p>}
          {item.stage === 'published' && <p className="text-label text-[var(--c-text)]"><strong>Confirmed live</strong> by {item.publishedConfirmedByName ?? 'a team member'}{item.publishedAt ? ` on ${istDateTime(item.publishedAt)}` : ''}.
            <span className="block text-meta text-[var(--c-text-3)]">Manually confirmed in IGT OS; no social platform is connected.</span></p>}
          {item.alert === 'publish_unconfirmed' && <p className="text-label text-error">The scheduled time has passed. Confirm it went live, or move it back and reschedule.</p>}
          {item.alert === 'missed' && <p className="text-label text-error">The planned day ({dayLabel(item.plannedDate)}) has passed. Schedule it, or change the planned day.</p>}
          {item.alert === 'production_late' && item.dueDate && <p className="text-label text-error">The creative was due on {dayLabel(item.dueDate)}.</p>}
          {actions}
          {panel === 'handin' && form(() => go('in_production', { step: next!, note: note || undefined }), 'Hand in', <label className="block"><span className={label}>Note for the person who checks it (optional)</span><input data-autofocus className={field} value={note} onChange={e => setNote(e.target.value)} /></label>)}
          {panel === 'approve' && form(() => go('approved', { note: note || undefined }), 'Approve', <label className="block"><span className={label}>Note (optional)</span><input data-autofocus className={field} value={note} onChange={e => setNote(e.target.value)} placeholder={item.needsClientApproval ? 'It goes to the client next' : 'e.g. Good to post'} /></label>)}
          {panel === 'client' && form(() => (who.trim() ? go('approved', { clientApprovedBy: who.trim(), note: note || undefined }) : setErr('Write who approved it at the client')), 'Save approval', <>
            <label className="block"><span className={label}>Who approved it at the client?</span><input data-autofocus className={field} value={who} maxLength={120} onChange={e => setWho(e.target.value)} required /></label>
            <label className="block"><span className={label}>Note (optional)</span><input className={field} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. By email on Monday" /></label></>)}
          {panel === 'changes' && form(() => (note.trim() ? go('changes_requested', { note, step: back || undefined }) : setErr('Say what needs to change')), 'Send back', <>{reason('What needs to change?')}{redo}</>)}
          {panel === 'reject' && form(() => (note.trim() ? go('rejected', { note, step: back || undefined }) : setErr('Say why it is rejected')), 'Reject it', <>{reason('Why can it not be used?')}{redo}</>)}
          {panel === 'block' && form(() => (note.trim() ? run(() => blockItem(item.id, note.trim())) : setErr('Say what is blocking it')), 'Mark blocked', reason('What is blocking it?', 'e.g. Waiting for photos from the client'))}
          {panel === 'cancel' && form(() => (note.trim() ? go('cancelled', { note }) : setErr('Say why it is cancelled')), 'Cancel this post', reason('Why will it not be made?'))}
          {panel === 'schedule' && form(() => (when ? go('scheduled', { scheduledAt: new Date(`${when}:00+05:30`).toISOString() }) : setErr('Choose the date and time')), 'Schedule', <label className="block"><span className={label}>Go live at (India time)</span><input data-autofocus type="datetime-local" className={field} value={when} onChange={e => setWhen(e.target.value)} required /></label>)}
          {panel === 'publish' && form(() => (url.trim() || note.trim() ? go('published', { publishedUrl: url.trim() || undefined, note: note.trim() || undefined, platform: where || undefined }) : setErr('Add the live link, or a note saying how you checked it')), 'Confirm published', <>
            <p className="text-meta text-[var(--c-text-2)]">Only confirm after you have seen the post live. This is recorded under your name.</p>
            {waiting.length > 1 && <label className="block"><span className={label}>Where is it live?</span><select className={field} value={where} onChange={e => setWhere(e.target.value as Platform)}>{waiting.map(p => <option key={p.platform} value={p.platform}>{PLATFORM[p.platform].label}</option>)}</select></label>}
            <label className="block"><span className={label}>Link to the live post</span><input data-autofocus type="url" className={field} value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" /></label>
            <label className="block"><span className={label}>Or a note (required without a link)</span><input className={field} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Checked on the client’s phone" /></label></>)}
          <Err msg={err} />
        </section>

        <section aria-label="Publishing">
          <h3 className="text-label font-semibold">Where it is published <span className="font-normal text-[var(--c-text-2)] tabular">({item.publications.length - waiting.length} of {item.publications.length} live)</span></h3>
          <ul className="mt-1">{item.publications.map(p => (
            <li key={p.platform} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--c-border)] py-2 last:border-0"><span className="min-w-[9rem]"><PlatformTag platform={p.platform} withName /></span>
              <span className="min-w-0 flex-1 text-label text-[var(--c-text-2)] [overflow-wrap:anywhere]">{p.publishedAt ? <>Live since {istDateTime(p.publishedAt)}, confirmed by {p.confirmedByName ?? 'a team member'}{p.confirmation && ` “${p.confirmation}”`}</> : 'No proof recorded yet'}</span>
              {p.url && <a className="link-btn" href={p.url} target="_blank" rel="noopener noreferrer">Open the live post</a>}</li>))}</ul>
        </section>

        <section aria-label="Responsibilities">
          <dl className="grid gap-x-6 sm:grid-cols-2">
            {([[isVideo(type) ? 'Writes the script' : 'Writes the copy', item.writerName], ...(isVideo(type) ? [['Shoots it', item.shooterName]] : []), ['Makes it', item.creatorName], ['Approves it', item.approverName], ['Posts it', item.publisherName], ['Creative ready by', item.dueDate ? dayLabel(item.dueDate) : null], ['Counts towards', monthLabel(item.deliverableMonth)],
              ['Client approval', item.clientApprovedBy ? `Given by ${item.clientApprovedBy}` : item.needsClientApproval ? 'Needed' : 'Not needed']] as [string, string | null][]).map(([t, n]) => (
              <div key={t} className="flex justify-between gap-3 border-b border-[var(--c-border)] py-2"><dt className="text-label text-[var(--c-text-2)]">{t}</dt><dd className="text-right text-label font-medium [overflow-wrap:anywhere]">{n ?? <span className="font-normal text-[var(--c-text-2)]">Not set</span>}</dd></div>))}
          </dl>
          {item.taskId && (staff || maker) && !closed && <button type="button" className="link-btn mt-2" onClick={() => { const id = item.taskId!; onClose(); openTask(id); }}>Open the task for this step</button>}
        </section>

        <section aria-label="Brief and text">
          <div className="flex items-center justify-between"><h3 className="text-label font-semibold">Brief and text</h3>{canWrite && panel !== 'words' && <button type="button" className="btn-ghost h-8" onClick={() => show('words')}>Write</button>}</div>
          {panel === 'words' ? (
            <form className="mt-2 grid gap-3" onSubmit={e => { e.preventDefault(); run(() => editItem(item.id, words)); }}>
              <label className="block"><span className={label}>{isVideo(type) ? 'Script' : 'Copy on the design'}</span><textarea data-autofocus className={field} rows={6} maxLength={10000} value={words.script} onChange={e => setWords({ ...words, script: e.target.value })} /></label>
              <label className="block"><span className={label}>Caption</span><textarea className={field} rows={3} maxLength={3000} value={words.caption} onChange={e => setWords({ ...words, caption: e.target.value })} /></label>
              <label className="block"><span className={label}>Hashtags</span><input className={field} maxLength={1000} value={words.hashtags} onChange={e => setWords({ ...words, hashtags: e.target.value })} /></label>
              <div className="flex gap-2"><button className="btn-primary h-9" disabled={busy}>Save text</button>{cancel}</div>
            </form>
          ) : <dl className="mt-1 flex flex-col gap-2">{([['Brief', item.brief], [isVideo(type) ? 'Script' : 'Copy', item.script], ['Caption', item.caption], ['Hashtags', item.hashtags]] as const).filter(([, v]) => v).map(([t, v]) => <div key={t}><dt className="text-meta font-medium text-[var(--c-text-2)]">{t}</dt><dd className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{v}</dd></div>)}
            {!item.brief && !item.script && !item.caption && !item.hashtags && <div className="text-label text-[var(--c-text-2)]">Nothing written yet.</div>}</dl>}
        </section>

        <section aria-label="Documents and creatives">
          <h3 className="text-label font-semibold">Documents &amp; creatives <span className="font-normal text-[var(--c-text-3)] tabular">({item.assets?.length ?? item.assetCount})</span></h3>
          <ul className="mt-1">
            {(item.assets ?? []).map(a => (
              <li key={a.id} className="flex items-center gap-2 border-b border-[var(--c-border)] py-1.5 last:border-0">
                <Glyph name={a.kind === 'document' ? 'description' : a.kind === 'creative' ? 'image' : 'link'} size={18} />
                <a href={a.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-body font-medium text-[var(--c-primary)] hover:underline" title={a.url}>{a.label}</a>
                <span className="text-meta text-[var(--c-text-2)]">{a.kind === 'creative' ? `Version ${a.version}` : a.kind}<span className="hidden sm:inline"> · {a.addedByName ?? 'unknown'}</span></span>
                {canWrite && <button type="button" className="btn-ghost h-8 !px-2" aria-label={`Remove link ${a.label}`} disabled={busy} onClick={() => run(() => removeAsset(item.id, a.id))}><Glyph name="close" size={16} /></button>}
              </li>))}
            {!loading && !(item.assets ?? []).length && <li className="text-label text-[var(--c-text-2)]">No links yet. Add the brief document, the creative file or a reference.</li>}
          </ul>
          {!viewer && <form className="mt-2 grid gap-2 sm:grid-cols-[8rem_1fr_1.6fr_auto]" onSubmit={e => { e.preventDefault(); run(async () => { const n = await addAsset(item.id, asset); setAsset(a => ({ ...a, label: '', url: '' })); return n; }); }}>
            <label className="block"><span className="sr-only">Link type</span><select className="input-base w-full" value={asset.kind} onChange={e => setAsset({ ...asset, kind: e.target.value })}><option value="creative">Creative</option><option value="document">Document</option><option value="reference">Reference</option></select></label>
            <label className="block"><span className="sr-only">Link label</span><input className="input-base w-full" placeholder="Label, e.g. Final reel" value={asset.label} onChange={e => setAsset({ ...asset, label: e.target.value })} required /></label>
            <label className="block"><span className="sr-only">Link address</span><input type="url" className="input-base w-full" placeholder="https://…" value={asset.url} onChange={e => setAsset({ ...asset, url: e.target.value })} required /></label>
            <button className="btn-outlined h-9" disabled={busy}>Add link</button>
          </form>}
        </section>

        {plan && !viewer && <section aria-label="Details">
          <div className="flex items-center justify-between"><h3 className="text-label font-semibold">Plan and people</h3>
            {panel !== 'edit' && <button type="button" className="btn-ghost h-8" onClick={() => show('edit')}>Edit</button>}</div>
          {panel === 'edit' && (
            <form className="mt-2 grid gap-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); run(() => editItem(item.id, bodyOf(edit))); }}>
              <PlanFields f={edit} set={p => setEdit(s => ({ ...s, ...p }))} clientId={item.clientId} people={people} makers={makers} prefix="e" item={item} />
              <div className="flex gap-2 sm:col-span-2"><button className="btn-primary h-9" disabled={busy}>Save changes</button>{cancel}</div>
            </form>)}
        </section>}

        {!viewer && !closed && !item.blockedReason && <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost h-9" onClick={() => show('block')}>Mark blocked</button>
          {canPlan && <button type="button" className="btn-ghost h-9" onClick={() => show('cancel')}>Cancel this post</button>}</div>}

        <section aria-label="History">
          <h3 className="text-label font-semibold">History</h3>
          <ol className="mt-2 flex flex-col gap-2 border-l border-[var(--c-border-strong)] pl-4">
            {(item.events ?? []).map(ev => <EventRow key={ev.id} ev={ev} />)}
            {loading && <li className="text-meta text-[var(--c-text-3)]">Loading history…</li>}
          </ol>
        </section>
      </div>
    </Dialog>
  );
}
