'use client';

import { useEffect, useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { CONTENT_CHANGED, CONTENT_TYPE_LABEL, currentStep, isWorking, mainStep, openContent, stepOwner, type MyContent } from '@/lib/content';
import { AlertChip, PlatformTags, WhereChips } from '@/components/social/ContentBits';
import { usePlanPeople } from '@/components/social/usePlanPeople';
import { dueText, openTask, plural } from '@/lib/format';
import { isStaffRole } from '@/lib/taskRights';
import { useApi } from '@/lib/useApi';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import { SelectField } from '@/components/ui/Field';

interface Mine { userId: string; today: string; items: MyContent[] }

/** Every post lands in exactly one group: the first one that fits. */
function sections(items: MyContent[], me: string, today: string): [string, MyContent[], string?][] {
  const left = new Set(items), take = (test: (i: MyContent) => boolean) => { const l = items.filter(i => left.has(i) && test(i)); l.forEach(i => left.delete(i)); return l; };
  const mineNow = (i: MyContent) => isWorking(i.stage) && !i.handedIn && stepOwner(i, currentStep(i)!) === me, day = (i: MyContent) => i.dueDate ?? i.plannedDate;
  const done = take(i => i.stage === 'published'); take(i => i.stage === 'cancelled');
  const blocked = take(i => !!i.blockedReason);
  const rejected = take(i => i.stage === 'rejected' && mineNow(i)), corrections = take(i => i.stage === 'changes_requested' && mineNow(i));
  const scripts = take(i => mineNow(i) && currentStep(i) === 'script' && currentStep(i) !== mainStep(i.contentType));
  const now = take(i => mineNow(i) && day(i) <= today), review = take(i => i.stage === 'awaiting_approval' && i.approverId === me && i.step !== 'client_approval'), publish = take(i => i.myTurn && !isWorking(i.stage));
  const next = take(mineNow), waiting = take(i => i.stage === 'awaiting_approval' || i.handedIn), approved = take(i => i.stage === 'approved' || i.stage === 'scheduled');
  return [['Today and late', now, 'Nothing is due today.'], ['Rejected, needs a new version', rejected], ['Corrections', corrections], ['Scripts and copy to write', scripts], ['Waiting for your approval', review], ['Ready to publish', publish], ['In progress, due later', next],
    ['Blocked', blocked], ['Waiting for approval', waiting], ['Coming up', [...left]], ['Approved', approved], ['Published in the last 30 days', done]];
}

/** Creative work: the content view of a person's work. The tasks are the same ones as in My Day; moving either moves both. */
export default function CreativePage() {
  const { state } = useApp();
  const { user } = useAuth();
  const { makers } = usePlanPeople();
  const [who, setWho] = useState('');
  const staff = isStaffRole(user?.role);
  const { data, error, reload } = useApi<Mine>(`/api/content/mine${who ? `?userId=${encodeURIComponent(who)}` : ''}`);
  useEffect(() => { window.addEventListener(CONTENT_CHANGED, reload); return () => window.removeEventListener(CONTENT_CHANGED, reload); }, [reload]);
  useEffect(() => { reload(); }, [state.tasks, reload]); // a task moved in the drawer moves its post
  const own = !who || who === user?.id, groups = data ? sections(data.items, data.userId, data.today) : [];
  const count = (t: string) => groups.find(([l]) => l === t)?.[1].length ?? 0;
  const fixes = count('Corrections') + count('Rejected, needs a new version');
  return (
    <div className="ws">
      <PageHeader title="Creative work" subtitle={!data ? 'Scripts, designs and videos assigned to you.' : <><b>{plural(count('Today and late'), 'post')}</b> due now, <b>{plural(fixes, 'correction')}</b> to make, <b>{count('Waiting for approval')}</b> waiting for approval.</>}
        actions={staff && <SelectField label="Whose work" value={who} onChange={setWho}><option value="">Mine</option>{makers.filter(p => p.id !== user?.id).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>} />
      {error ? <div role="alert" className="kpi-card p-5"><p className="font-semibold">The creative work could not be loaded.</p><p className="text-text-2">{error}</p><button type="button" className="btn-secondary mt-3" onClick={reload}>Try again</button></div>
        : !data ? <p role="status" className="text-text-2">Loading…</p> : (
        <Panel id="creative" title={own ? 'Your posts' : makers.find(p => p.id === who)?.name} subtitle={own ? 'The same work as in My Day. Start, hand in or mark it blocked in either place.' : undefined} actions={plural(data.items.filter(i => i.stage !== 'published' && i.stage !== 'cancelled').length, 'open post')} bodyClassName="px-4 pb-4 md:px-[22px]">
          {groups.filter(([, l, empty]) => l.length || empty).map(([title, list, empty]) => (
            <section key={title} aria-label={title}>
              <h2 className="ws-group">{title}{list.length > 0 && <span className="ml-1.5 tabular font-normal">{list.length}</span>}</h2>
              {!list.length ? <p className="py-1.5 text-text-2">{empty}</p> : <ul>{list.map(i => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border py-2.5 last:border-0">
                  <button type="button" onClick={() => openContent(i.id)} className="min-w-0 flex-1 basis-64 text-left hover:text-primary"><b className="block font-semibold leading-5 [overflow-wrap:anywhere]">{i.title}</b>
                    <small className="block text-label text-text-2 [overflow-wrap:anywhere]">{i.clientName}{i.branchName ? `, ${i.branchName}` : ''} · {CONTENT_TYPE_LABEL[i.contentType]}</small>
                    {i.blockedReason ? <small className="block text-label text-error [overflow-wrap:anywhere]">{i.blockedReason}</small> : i.lastFeedback && isWorking(i.stage) && <small className="block text-label text-warning [overflow-wrap:anywhere]">Asked for: {i.lastFeedback}</small>}</button>
                  <span className="flex flex-wrap items-center gap-1.5 max-sm:w-full"><PlatformTags item={i} /><WhereChips item={i} /><AlertChip alert={i.alert} /></span>
                  <span className="w-28 text-right text-label tabular text-text-2 max-sm:mr-auto max-sm:w-auto">{i.stage === 'published' ? 'Done' : dueText(isWorking(i.stage) || i.stage === 'planned' ? i.dueDate ?? i.plannedDate : i.plannedDate, data.today)}</span>
                  {isWorking(i.stage) && i.taskId && own && stepOwner(i, currentStep(i)!) === data.userId ? <button type="button" className="btn-secondary btn-sm" aria-label={`Open task: ${i.title}`} onClick={() => openTask(i.taskId!)}>Open task</button>
                    : <button type="button" className="btn-secondary btn-sm" aria-label={`Open post: ${i.title}`} onClick={() => openContent(i.id)}>Open post</button>}
                </li>))}</ul>}
            </section>))}
        </Panel>)}
    </div>
  );
}
