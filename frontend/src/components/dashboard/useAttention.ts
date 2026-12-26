import { useMemo } from 'react';
import type { Task } from '@/lib/data';
import { useApp } from '@/contexts/AppContext';
import { useApi } from '@/lib/useApi';
import { useWorkload } from '@/lib/useWorkload';
import { daysLate } from '@/lib/taskDates';
import { hours, inr, plural } from '@/lib/format';
import type { useCollections } from './useCollections';

interface ServerItem {
  id: string; kind: string; tier: 'critical' | 'action_today' | 'watch'; what: string; why: string; owners: string[];
  client: string | null; deadline: string | null; route: 'ceo' | 'operations'; ceoAction: string | null; link: string;
}
interface Response { provenance: { generatedAt: string }; ceoQueue: ServerItem[]; operationsQueue: ServerItem[]; content?: ContentSummary }
export interface ContentSummary { month: string; target: number; published: number; overdue: number; awaitingApproval: number; pendingVideos: number; pendingDesigns: number; clientsAtRisk: number }
const CONTENT_STATE: Record<string, [string, string]> = { content_missed: ['Publishing missed', 'Open'], content_unconfirmed: ['Not confirmed live', 'Confirm'], content_late: ['Production late', 'Assign'], content_approval: ['Waiting for approval', 'Review'], content_commitment: ['Commitment at risk', 'See month'] };
export interface Blocker { id: string; task_id: string | null; severity: string; title: string; reason: string; blocking_party: string; next_action: string | null; client_name: string | null }

const COVER_STATE: Record<string, [string, string]> = { owner_needed: ['Owner needed', 'Set owner'], backup_needed: ['Backup needed', 'Set backup'], cover_needed: ['Cover needed', 'Arrange cover'], client_review_due: ['Review due', 'See clients'], access_risk: ['Access risk', 'Open register'], access_review_due: ['Check due', 'Open register'], offboarding: ['Leaving', 'Open handover'] };
const PROMISE_STATE: Record<string, [string, string]> = { commitment_late: ['Commitment late', 'See client'], commitment_unowned: ['Not confirmed', 'Confirm'], commitment_escalated: ['Help asked for', 'See client'], commitment_soon: ['Due soon', 'See list'] };
const AD_STATE: Record<string, [string, string]> = { ad_low: ['Ad money low', 'See accounts'], ad_unchecked: ['Balance unknown', 'See accounts'], ad_waiting: ['Recharge waits', 'Open'], ad_failed: ['Payment failed', 'See recharges'], ad_unconfirmed: ['Not confirmed', 'See recharges'] };

const SALE_STATE: Record<string, [string, string]> = { sale_late: ['Next step late', 'See prospects'], sale_unowned: ['Owner needed', 'See prospects'], sale_won: ['Won', 'Set up client'] };
const FIN_STATE: Record<string, [string, string]> = { fin_unbilled: ['To bill', 'Open billing'], fin_unmatched: ['No invoice', 'Match payments'], fin_vendor: ['Past due', 'See bills'], fin_ledger: ['Not checked', 'Open Finance'] };

export type Kind = 'ceo' | 'late' | 'blocked' | 'money' | 'cover' | 'promise';
export interface AttentionRow {
  id: string; kinds: Kind[]; tone: 'bad' | 'warn' | 'info'; state: string; title: string; sub: string; owner: string | null; next: string | null; action: string;
  taskId?: string; href?: string; money?: boolean; rank: number;
}

const strip = (s: string) => s.replace(/^[^:]+: /, '');

/** One list of what needs attention. The server decides who must act; lateness always comes from the shared overdue rule, so the counts match the sidebar. */
export function useAttention(blockers: Blocker[] | null, collections: ReturnType<typeof useCollections>['summary']) {
  const { state } = useApp();
  const { open, today } = useWorkload();
  const api = useApi<Response>('/api/command-center/attention');

  const rows = useMemo(() => {
    const items = api.data ? [...api.data.ceoQueue, ...api.data.operationsQueue] : [];
    const byTask = new Map((blockers ?? []).filter(b => b.task_id).map(b => [b.task_id as string, b]));
    const tasks = new Map(open.map(t => [t.id, t]));
    const clientName = (id: string) => (state.clients || []).find(c => c.id === id)?.name ?? '';
    const names = (t: Task) => (t.assignedTo || []).map(id => state.teamMembers.find(m => m.id === id)?.name).filter(Boolean).join(', ') || null;
    const out: AttentionRow[] = [];
    const lateSuffix = (d: number) => (d ? `${plural(d, 'day')} late` : '');
    const covered = new Set<string>();

    // Several clients behind their month are one decision, not a wall of rows
    const behind = items.filter(i => i.kind === 'content_commitment');
    if (behind.length > 2) out.push({ id: 'content:commitments', kinds: behind.some(i => i.route === 'ceo') ? ['ceo'] : [], tone: behind.some(i => i.route === 'ceo') ? 'warn' : 'info', state: 'Commitments at risk', title: `${behind.length} clients may not get their agreed posts this month`,
      sub: behind.map(i => `${i.client} (${strip(i.what).split(' monthly')[0]} to go)`).join(', '), owner: [...new Set(behind.flatMap(i => i.owners))].join(', ') || null, next: behind.find(i => i.ceoAction)?.ceoAction ?? null, action: 'See month', href: '/social?tab=deliverables', rank: 35 });

    for (const i of items) {
      if (behind.length > 2 && i.kind === 'content_commitment') continue;
      const [type, id] = [i.id.slice(0, i.id.indexOf(':')), i.id.slice(i.id.indexOf(':') + 1)];
      const ceo: Kind[] = i.route === 'ceo' ? ['ceo'] : [];
      if (type === 'blocker') {
        const b = (blockers ?? []).find(x => x.id === id), t = b?.task_id ? tasks.get(b.task_id) : undefined, late = t ? daysLate(t, today) : 0;
        if (t) covered.add(t.id);
        out.push({ id: i.id, kinds: [...ceo, 'blocked', ...(late ? ['late' as Kind] : [])], tone: i.tier === 'critical' ? 'bad' : 'warn', state: ['Blocked', lateSuffix(late)].filter(Boolean).join(', '), title: strip(i.what),
          sub: [i.client, b?.reason ?? i.why].filter(Boolean).join(' · '), owner: i.owners.join(', ') || null, next: b?.next_action || i.ceoAction, action: 'Open blocker', href: i.link, rank: late + (i.tier === 'critical' ? 100 : 50) });
      } else if (type === 'cr') {
        out.push({ id: i.id, kinds: ceo, tone: 'info', state: 'Awaiting approval', title: strip(i.what), sub: [i.client, 'Change request'].filter(Boolean).join(' · '), owner: i.owners.join(', ') || null, next: i.ceoAction ?? 'Accept, defer or reject the request', action: 'Review', href: i.link, rank: i.tier === 'critical' ? 90 : 20 });
      } else if (type === 'content') {
        const [state, action] = CONTENT_STATE[i.kind] ?? ['Content', 'Open'], late = i.kind === 'content_missed' || i.kind === 'content_late';
        out.push({ id: i.id, kinds: [...ceo, ...(late ? ['late' as Kind] : [])], tone: i.tier === 'critical' ? 'bad' : i.tier === 'watch' ? 'info' : 'warn', state, title: strip(i.what), sub: [i.client, i.why].filter(Boolean).join(' · '), owner: i.owners.join(', ') || null, next: i.ceoAction, action, href: i.link, rank: i.tier === 'critical' ? 55 : i.tier === 'watch' ? 4 : 35 });
      } else if (COVER_STATE[i.kind]) {
        const [state, action] = COVER_STATE[i.kind];
        out.push({ id: i.id, kinds: [...ceo, 'cover'], tone: i.tier === 'critical' ? 'bad' : i.tier === 'watch' ? 'info' : 'warn', state, title: strip(i.what), sub: i.why, owner: i.owners.join(', ') || null, next: i.ceoAction, action, href: i.link, rank: i.tier === 'critical' ? 92 : i.tier === 'watch' ? 8 : 45 });
      } else if (PROMISE_STATE[i.kind]) {
        const [state, action] = PROMISE_STATE[i.kind];
        out.push({ id: i.id, kinds: [...ceo, 'promise', ...(i.kind === 'commitment_late' ? ['late' as Kind] : [])], tone: i.tier === 'critical' ? 'bad' : i.tier === 'watch' ? 'info' : 'warn', state, title: strip(i.what), sub: [i.client, i.why].filter(Boolean).join(' · '), owner: i.owners.join(', ') || null, next: i.ceoAction, action, href: i.link, rank: i.tier === 'critical' ? 94 : i.tier === 'watch' ? 7 : 44 });
      } else if (AD_STATE[i.kind]) {
        const [state, action] = AD_STATE[i.kind];
        out.push({ id: i.id, kinds: [...ceo, 'money'], tone: i.tier === 'critical' ? 'bad' : i.tier === 'watch' ? 'info' : 'warn', state, title: strip(i.what), sub: i.why, owner: i.owners.join(', ') || null, next: i.ceoAction, action, href: i.link, rank: i.tier === 'critical' ? 93 : i.tier === 'watch' ? 6 : 43 });
      } else if (FIN_STATE[i.kind]) {
        const [state, action] = FIN_STATE[i.kind];
        out.push({ id: i.id, kinds: [...ceo, 'money'], tone: i.tier === 'watch' ? 'info' : 'warn', state, title: strip(i.what), sub: i.why, owner: i.owners.join(', ') || null, next: i.ceoAction, action, href: i.link, rank: i.tier === 'watch' ? 5 : 41 });
      } else if (SALE_STATE[i.kind]) {
        const [state, action] = SALE_STATE[i.kind];
        out.push({ id: i.id, kinds: ceo, tone: i.tier === 'watch' ? 'info' : 'warn', state, title: strip(i.what), sub: i.why, owner: i.owners.join(', ') || null, next: i.ceoAction, action, href: i.link, rank: i.tier === 'watch' ? 5 : 42 });
      } else if (type === 'leave') {
        out.push({ id: i.id, kinds: ceo, tone: 'info', state: 'Leave request', title: strip(i.what), sub: i.why, owner: i.owners.join(', ') || null, next: null, action: 'Review', href: i.link, rank: 5 });
      } else if (i.kind === 'review_waiting' || i.kind === 'unowned_task') {
        const t = tasks.get(id); if (!t || covered.has(id)) continue;
        covered.add(id);
        out.push({ id: i.id, kinds: ceo, tone: i.tier === 'watch' ? 'info' : 'warn', state: i.kind === 'review_waiting' ? 'Waiting for review' : 'No owner', title: t.title, sub: clientName(t.clientId), owner: names(t), next: i.kind === 'review_waiting' ? 'Needs a review to close' : 'Assign someone', action: 'Open task', taskId: id, rank: 10 });
      }
    }
    const ceoTasks = new Map(items.filter(i => i.id.startsWith('task:') && i.route === 'ceo').map(i => [i.id.slice(5), i.ceoAction]));
    for (const t of open) {
      const late = daysLate(t, today), blocked = t.status === 'blocked', b = byTask.get(t.id);
      if (covered.has(t.id) || !(late || blocked)) continue;
      out.push({ id: `task:${t.id}`, kinds: [...(ceoTasks.has(t.id) ? ['ceo' as Kind] : []), ...(blocked ? ['blocked' as Kind] : []), ...(late ? ['late' as Kind] : [])],
        tone: blocked || t.priority === 'critical' || late >= 3 ? 'bad' : 'warn', state: [blocked ? 'Blocked' : t.status === 'in_review' ? 'In review' : '', lateSuffix(late)].filter(Boolean).join(', '),
        title: t.title, sub: [clientName(t.clientId), b?.reason].filter(Boolean).join(' · '), owner: names(t),
        next: ceoTasks.get(t.id) || b?.next_action || (t.status === 'in_review' ? 'Needs a review to close' : t.estimatedHours ? `${hours(t.loggedMinutes || 0)} logged of ${t.estimatedHours}h estimated` : null),
        action: 'Open task', taskId: t.id, rank: late + (t.priority === 'critical' ? 60 : t.priority === 'high' ? 40 : 30), });
    }
    const old = (collections?.clients ?? []).filter(c => c.oldest > 30);
    if (old.length) out.push({ id: 'money', kinds: ['ceo', 'money'], tone: 'bad', state: `${Math.max(...old.map(c => c.oldest))} days unpaid`, title: `${inr(old.reduce((n, c) => n + c.amount, 0))} unpaid by ${plural(old.length, 'client')} for over 30 days`,
      sub: old.slice(0, 3).map(c => `${c.name} ${inr(c.amount)}`).join(' · ') + (old.length > 3 ? ` and ${old.length - 3} more` : ''), owner: null, next: 'Assign someone to follow up', action: 'See clients', money: true, rank: 95 });
    return out.sort((a, b) => b.rank - a.rank);
  }, [api.data, blockers, collections, open, today, state.clients, state.teamMembers]);

  return { rows, content: api.data?.content ?? null, data: !!api.data, error: api.error, loading: api.loading, reload: api.reload, asOf: api.data?.provenance.generatedAt ?? null };
}
