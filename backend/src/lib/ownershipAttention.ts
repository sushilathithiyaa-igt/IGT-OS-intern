import type { Pool } from 'pg';
import type { AttentionItem } from '../routes/commandCenter';
import { scopeArgs, scopeSql } from './access';
import { Account, loadAccounts } from './accessRegister';
import { businessDay, daysBetween } from './businessDate';
import { Commitment, LIVE, loadCommitments, REAL } from './commitments';
import { criticalOpen, openItems, says } from './offboarding';
import { coverNeeds, needsOwnerSql, ownedClients } from './ownership';

const COVER_URGENT_DAYS = 2, EXIT_SOON_DAYS = 7; // when an unsolved gap goes from operations to the CEO, and when an exit becomes today's work
const list = (names: string[]) => `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}`;
const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;

/** Missing owners, leave without cover, risky accounts and unfinished exits. One line per decision, never one per client. */
export async function ownershipAttention(pool: Pool, me: any): Promise<AttentionItem[]> {
  const out: AttentionItem[] = [], today = businessDay(), base = { owners: [] as string[], client: null, deadline: null, ceoAction: null };
  const clients = (await ownedClients(pool, `NOT COALESCE(c.is_test_fixture, false) AND ${needsOwnerSql('c')}`));
  const noOwner = clients.filter(c => c.gaps.includes('owner')), noBackup = clients.filter(c => c.gaps.includes('backup') && !c.gaps.includes('owner'));
  if (noOwner.length) out.push({ ...base, id: 'owner:missing', kind: 'owner_needed', tier: 'critical', what: `Ownership: ${n(noOwner.length, 'active client has', 'active clients have')} no confirmed owner`, why: list(noOwner.map(c => c.name)), route: 'ceo', ceoAction: 'Choose who is responsible', link: noOwner.length === 1 ? `/clients/${noOwner[0].id}#ownership` : '/clients?view=owner' });
  if (noBackup.length) out.push({ ...base, id: 'owner:backup', kind: 'backup_needed', tier: 'action_today', what: `Ownership: ${n(noBackup.length, 'active client has', 'active clients have')} no backup owner`, why: list(noBackup.map(c => c.name)), route: 'ceo', ceoAction: 'Choose a backup', link: noBackup.length === 1 ? `/clients/${noBackup[0].id}#ownership` : '/clients?view=owner' });

  const byLeave = new Map<number, Awaited<ReturnType<typeof coverNeeds>>>();
  for (const c of await coverNeeds(pool, 'NOT COALESCE(c.is_test_fixture, false)')) if (!c.settled) byLeave.set(c.leaveId, [...(byLeave.get(c.leaveId) ?? []), c]);
  for (const [leaveId, group] of byLeave) {
    const f = group[0], urgent = f.daysUntil <= COVER_URGENT_DAYS, waiting = group.filter(g => g.cover?.status === 'asked' && g.cover.able).length;
    out.push({ ...base, id: `cover:${leaveId}`, kind: 'cover_needed', tier: urgent ? 'critical' : 'action_today', what: `Leave cover: ${f.ownerName} ${f.daysUntil <= 0 ? 'is away' : `is away from ${f.from}`}, ${n(group.length, 'client', 'clients')} without confirmed cover`,
      why: `${list(group.map(g => g.clientName))}${waiting ? `. ${n(waiting, 'request waits', 'requests wait')} for an answer` : ''}`, owners: [f.ownerName], client: group.length === 1 ? f.clientName : null, deadline: f.from, route: urgent ? 'ceo' : 'operations', ceoAction: urgent ? 'Make sure someone covers' : null, link: group.length === 1 ? `/clients/${f.clientId}#ownership` : '/clients?view=cover' });
  }

  const due = (await pool.query(`SELECT c.id, c.name, p.next_review_on AS day FROM public.client_contact_plans p JOIN public.clients c ON c.id = p.client_id WHERE p.next_review_on < $1 AND NOT COALESCE(c.is_test_fixture, false) AND ${needsOwnerSql('c')} ORDER BY p.next_review_on`, [today])).rows;
  if (due.length) out.push({ ...base, id: 'review:clients', kind: 'client_review_due', tier: 'watch', what: `Client review: ${n(due.length, 'review date has', 'review dates have')} passed`, why: list(due.map(c => c.name)), owners: [...new Set(due.map(d => clients.find(c => c.id === d.id)?.primary?.name).filter(Boolean))] as string[], deadline: due[0].day, route: 'operations', link: due.length === 1 ? `/clients/${due[0].id}#ownership` : '/clients?view=review' });

  const accounts = await loadAccounts(pool, me.demoGroup, 'NOT COALESCE(c.is_test_fixture, false)'), has = (...keys: string[]) => accounts.filter(a => a.risks.some(r => keys.includes(r.key))), names = (l: Account[]) => list(l.map(a => (a.clientName ? `${a.clientName}: ${a.label}` : a.label)));
  const gone = has('gone'), weak = has('no_admin', 'sole_admin', 'no_owner').filter(a => !gone.includes(a)), stale = has('never_checked', 'check_due', 'no_billing').filter(a => !gone.includes(a) && !weak.includes(a));
  if (gone.length) out.push({ ...base, id: 'access:gone', kind: 'access_risk', tier: 'critical', what: `Access: Someone who left still has access to ${n(gone.length, 'account', 'accounts')}`, why: names(gone), route: 'ceo', ceoAction: 'Have the access removed today', link: '/clients/access?risk=gone' });
  if (weak.length) out.push({ ...base, id: 'access:weak', kind: 'access_risk', tier: 'action_today', what: `Access: ${n(weak.length, 'account depends', 'accounts depend')} on one person or nobody`, why: names(weak), route: 'operations', link: '/clients/access?risk=high' });
  if (stale.length) out.push({ ...base, id: 'access:stale', kind: 'access_review_due', tier: 'watch', what: `Access: ${n(stale.length, 'account needs', 'accounts need')} a check`, why: names(stale), route: 'operations', link: '/clients/access?risk=medium' });

  const exits = (await pool.query(`SELECT u.id, u.name, COALESCE(o.last_day, r.exit_date) AS day, o.id IS NOT NULL AS started, o.verified_at IS NOT NULL AS verified FROM public.users u LEFT JOIN public.employee_records r ON r.user_id = u.id LEFT JOIN public.offboardings o ON o.user_id = u.id AND o.status = 'open'
    WHERE (o.id IS NOT NULL OR (r.employment_status = 'notice' AND r.exit_date IS NOT NULL)) AND ${scopeSql('u', 1)} ORDER BY 3`, scopeArgs(me))).rows;
  for (const e of exits) {
    const left = daysBetween(today, e.day), open = criticalOpen(await openItems(pool, e.id, me.demoGroup)), over = left < 0;
    out.push({ ...base, id: `offboard:${e.id}`, kind: 'offboarding', tier: over ? 'critical' : left <= EXIT_SOON_DAYS ? 'action_today' : 'watch', what: `Leaving: ${e.name}, last day ${e.day}`, why: !e.started ? 'Offboarding has not been started' : open.length ? `Still open: ${says(open)}` : e.verified ? 'Verified. Waiting for the sign-off' : 'Everything is settled. Waiting for someone to verify it',
      deadline: e.day, route: over || e.verified ? 'ceo' : 'operations', ceoAction: e.verified && !open.length ? 'Sign off' : over ? 'Close the open items' : null, link: `/people/leaving/${e.id}` });
  }

  // commitments to clients, one line per problem and client
  const promises = await loadCommitments(pool, me, `${LIVE} AND ${REAL}`), by = (test: (c: Commitment) => boolean) => { const m = new Map<string, Commitment[]>(); for (const c of promises.filter(test)) m.set(c.clientId, [...(m.get(c.clientId) ?? []), c]); return m; };
  for (const [id, group] of by(c => c.state === 'late')) {
    const worst = Math.max(...group.map(c => c.daysLate)), up = group.some(c => c.escalatedAt) || worst >= 3;
    out.push({ ...base, id: `commitment:late:${id}`, kind: 'commitment_late', tier: up ? 'critical' : 'action_today', what: `Commitment: ${group.length === 1 ? group[0].title : n(group.length, 'commitment is', 'commitments are')}${group.length === 1 ? '' : ' late'}`, why: `Up to ${n(worst, 'day', 'days')} late. ${group.length === 1 ? group[0].blocker ?? '' : list(group.map(c => (c.blocker ? `${c.title} (${c.blocker})` : c.title)))}`.trim(),
      owners: [...new Set(group.map(c => c.owner?.name).filter(Boolean))] as string[], client: group[0].clientName, deadline: group.map(c => c.dueOn!).sort()[0], route: up ? 'ceo' : 'operations', ceoAction: up ? 'Agree with the client what happens now' : null, link: `/clients/${id}#commitments` });
  }
  for (const [id, group] of by(c => c.state !== 'late' && (c.unassigned || c.state === 'unconfirmed'))) out.push({ ...base, id: `commitment:open:${id}`, kind: 'commitment_unowned', tier: 'action_today', what: `Commitment: ${group.length === 1 ? `${group[0].title} has` : `${n(group.length, 'commitment has', 'commitments have')}`} no confirmed owner or date`, why: group.length === 1 ? 'Somebody has to confirm who answers for it and until when' : list(group.map(c => c.title)), owners: group[0].clientOwner ? [group[0].clientOwner.name] : [], client: group[0].clientName, route: 'operations', link: `/clients/${id}#commitments` });
  const stuck = promises.filter(c => c.escalatedAt && c.state !== 'late' && !c.unassigned && c.state !== 'unconfirmed');
  for (const c of stuck) out.push({ ...base, id: `commitment:up:${c.id}`, kind: 'commitment_escalated', tier: 'action_today', what: `Commitment: ${c.title}`, why: `${c.escalatedBy ?? 'Somebody'} asked for help: ${c.escalationNote}`, owners: c.owner ? [c.owner.name] : [], client: c.clientName, deadline: c.dueOn, route: 'ceo', ceoAction: 'Decide what is needed', link: `/clients/${c.clientId}#commitments` });
  const soon = promises.filter(c => ['today', 'soon'].includes(c.state) && !c.unassigned && !c.escalatedAt);
  if (soon.length) out.push({ ...base, id: 'commitment:soon', kind: 'commitment_soon', tier: 'watch', what: `Commitment: ${n(soon.length, 'commitment is', 'commitments are')} due soon`, why: list(soon.map(c => `${c.clientName}: ${c.title}`)), owners: [...new Set(soon.map(c => c.owner!.name))], client: soon.length === 1 ? soon[0].clientName : null, deadline: soon[0].dueOn, route: 'operations', link: '/register?tab=commitments&show=soon' });
  return out;
}
