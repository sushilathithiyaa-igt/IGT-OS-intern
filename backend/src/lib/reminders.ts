import type { Pool } from 'pg';
import { isLeadershipRole } from './access';
import { loadAccounts, loadAdSettings } from './adFunds';
import { Cx, hoursSince, lateness, loadRules, pendingItems } from './approvals';
import { businessDay, daysBetween, indiaInstant } from './businessDate';
import { lateSince, LIVE } from './commitments';
import { activity, factsFor, loadSettings, peopleFor, remindTime } from './dailyReport';
import { holidayOn, isWeeklyOff, loadPolicy } from './hrPolicy';
import { loadFinSettings, loadInvoices, loadPreparations, loadProfiles, toBill } from './finance';
import { loadSalesSettings } from './sales';

// Reminders inside IGT OS only: nothing is sent to email, chat or any outside service. There is no timer; the check runs when somebody uses the app, at most every few minutes.
// The primary key of approval_reminders makes a second alert for the same waiting period impossible, also when two people trigger the check together.
const EVERY = 5 * 60_000;
let last = 0, running: Promise<number> | null = null;
export function sweepSoon(pool: Pool) {
  if (Date.now() - last < EVERY || running) return;
  void sweep(pool).catch(e => console.error('reminders:', e));
}
export function sweep(pool: Pool): Promise<number> {
  last = Date.now();
  running = run(pool).finally(() => { running = null; });
  return running;
}
async function tell(pool: Pool, m: { item: string; since: Date; step: 'reminder' | 'escalation'; to: string[]; from: string | null; taskId?: string | null; message: string }): Promise<number> {
  if (!m.to.length) return 0;
  const sender = m.from && (await pool.query('SELECT 1 FROM public.users WHERE id = $1', [m.from])).rowCount ? m.from : null; // a task can still name somebody whose account is gone
  // the reminder record and the notification are written together, so neither exists without the other
  return (await pool.query(`WITH fresh AS (INSERT INTO public.approval_reminders (item, since, step, user_id) SELECT $1, $2, $3, x FROM unnest($4::varchar[]) x ON CONFLICT DO NOTHING RETURNING user_id)
    INSERT INTO public.notifications (user_id, actor_id, type, task_id, message) SELECT user_id, $5, 'status_change', $6, $7 FROM fresh`, [m.item, m.since, m.step, [...new Set(m.to)], sender, m.taskId ?? null, m.message.slice(0, 500)])).rowCount ?? 0;
}
const ago = (h: number) => (h < 48 ? `${h} hours` : `${Math.floor(h / 24)} days`);

async function run(pool: Pool): Promise<number> {
  const cx = await Cx.open(pool), rules = await loadRules(pool);
  let sent = 0;
  for (const i of await pendingItems(cx)) {
    const level = lateness(i, rules.get(i.kind)); if (!level) continue;
    const who = i.requesterId ? cx.people.get(i.requesterId)?.name : null, base = { item: `${i.kind}:${i.id}`, since: i.since, from: i.requesterId, taskId: i.taskId }, h = hoursSince(i.since);
    const to = i.approvers.filter(a => a !== i.requesterId || i.kind === 'decision');
    sent += await tell(pool, { ...base, step: 'reminder', to, message: `Reminder: "${i.title}"${who ? ` from ${who}` : ''} has waited ${ago(h)} for your approval` });
    if (level === 'escalated') sent += await tell(pool, { ...base, step: 'escalation', to: cx.leaders(i.requesterId, [...to, i.requesterId]), message: `Escalated: "${i.title}"${who ? ` from ${who}` : ''} has waited ${ago(h)} for approval by ${to.map(t => cx.people.get(t)?.name).join(', ') || 'nobody'}` });
  }
  const rule = rules.get('commitment');
  if (rule?.remindAfter || rule?.escalateAfter) {
    const rows = (await pool.query(`SELECT k.id, k.title, k.due_on, k.owner_id, k.created_by, k.task_id, c.name AS client,
        (SELECT a.user_id FROM public.client_assignments a WHERE a.client_id = c.id AND a.function = 'account_owner' AND a.ended_at IS NULL AND a.confirmed_at IS NOT NULL) AS primary_id,
        (SELECT a.user_id FROM public.client_assignments a WHERE a.client_id = c.id AND a.function = 'backup_owner' AND a.ended_at IS NULL AND a.confirmed_at IS NOT NULL) AS backup_id
      FROM public.client_commitments k JOIN public.clients c ON c.id = k.client_id WHERE ${LIVE} AND k.confirmed_at IS NOT NULL AND k.due_on IS NOT NULL AND c.archived_at IS NULL`)).rows;
    for (const r of rows) {
      const since = lateSince(r.due_on), h = hoursSince(since); if (since.getTime() > Date.now()) continue;
      const active = (id: string | null) => (id && cx.people.get(id)?.active ? [id] : []), like = r.owner_id ?? r.created_by, base = { item: `commitment:${r.id}`, since, from: null, taskId: null };
      if (rule.remindAfter && h >= rule.remindAfter) sent += await tell(pool, { ...base, step: 'reminder', to: active(r.owner_id), message: `Late commitment to ${r.client}: "${r.title}" was due on ${r.due_on}` });
      if (rule.escalateAfter && h >= rule.escalateAfter) sent += await tell(pool, { ...base, step: 'escalation', to: escalateTo(cx, rule.escalateTo, r.primary_id, r.backup_id, like).filter(x => x !== r.owner_id), message: `Escalated: the commitment to ${r.client}, "${r.title}", was due on ${r.due_on}` });
    }
  }
  return sent + await reviews(pool, cx) + await dailyReports(pool, cx) + await adBalances(pool, cx) + await sales(pool, cx) + await finance(pool, cx);
}
/** A published document whose review day has come: its owner is told once. */
async function reviews(pool: Pool, cx: Cx): Promise<number> {
  let sent = 0;
  for (const r of (await pool.query(`SELECT d.id, d.title, d.owner_id, d.review_on::text AS day FROM public.knowledge_documents d JOIN public.knowledge_versions v ON v.document_id = d.id AND v.status = 'published' WHERE d.archived_at IS NULL AND d.review_on <= $1`, [businessDay()])).rows)
    if (r.owner_id && cx.people.get(r.owner_id)?.active) sent += await tell(pool, { item: `document-review:${r.id}`, since: indiaInstant(r.day, '00:00'), step: 'reminder', to: [r.owner_id], from: null, message: `Please check whether "${r.title}" is still correct. Its review day was ${r.day}.` });
  return sent;
}
/** An advertising account that runs low: the people who run its campaigns are told once for each balance and level. */
async function adBalances(pool: Pool, cx: Cx): Promise<number> {
  const s = await loadAdSettings(pool); let sent = 0;
  for (const group of new Set([...cx.people.values()].filter(x => x.active).map(x => x.group))) for (const a of await loadAccounts(pool, { id: '', role: 'ops', demoGroup: group }, s)) {
    if (a.closedAt || a.open || !['low', 'critical'].includes(a.estimate.level)) continue; // somebody has already asked for money
    const team = (await pool.query(`SELECT user_id FROM public.client_assignments WHERE client_id = $1 AND function = 'performance_marketing' AND ended_at IS NULL`, [a.clientId])).rows.map(r => r.user_id).filter(x => cx.people.get(x)?.active && cx.people.get(x)?.group === group);
    const to = team.length ? team : [...cx.people.values()].filter(p => p.active && p.role === 'ops' && p.group === group).map(p => p.id), days = a.estimate.days;
    sent += await tell(pool, { item: `ad-balance:${a.id}`, since: new Date(a.check!.seenAt), step: a.estimate.level === 'critical' ? 'escalation' : 'reminder', to, from: null, message: `${a.clientName}, ${a.label}: ${a.estimate.left! <= 0 ? 'the money is used up' : `the balance lasts about ${days} more ${days === 1 ? 'day' : 'days'}`}. Ask for a recharge if the campaigns go on.` });
  }
  return sent;
}
/** A prospect whose next step has passed: the owner is told once for each day that was set, and leadership when it stays like that. */
async function sales(pool: Pool, cx: Cx): Promise<number> {
  const { stalledDays } = await loadSalesSettings(pool), today = businessDay(); let sent = 0;
  for (const r of (await pool.query(`SELECT id, organisation, owner_id, next_step, next_on::text AS day FROM public.prospects WHERE stage NOT IN ('won', 'lost') AND next_on < $1`, [today])).rows) {
    const late = daysBetween(r.day, today), owner = cx.people.get(r.owner_id), base = { item: `prospect:${r.id}`, since: indiaInstant(r.day, '00:00'), from: null };
    if (owner?.active) sent += await tell(pool, { ...base, step: 'reminder', to: [r.owner_id], message: `${r.organisation}: "${r.next_step}" was planned for ${r.day}. Do it, or set a new day.` });
    if (late >= stalledDays || !owner?.active) sent += await tell(pool, { ...base, step: 'escalation', to: cx.leaders(r.owner_id, [r.owner_id]), message: `The prospect ${r.organisation} stands still: "${r.next_step}" was planned for ${r.day}${owner ? ` by ${owner.name}` : ''}` });
  }
  return sent;
}
/** Finance is told once when the billing day of a client has come and nobody prepared the invoice, and when an approved invoice is still not in Zoho a day later. */
async function finance(pool: Pool, cx: Cx): Promise<number> {
  const s = await loadFinSettings(pool); let sent = 0;
  for (const group of new Set([...cx.people.values()].filter(x => x.active).map(x => x.group))) {
    const team = [...cx.people.values()].filter(p => p.active && p.group === group && p.role !== 'viewer'), fin = team.filter(p => p.department === 'finance'), to = (fin.length ? fin : team.filter(p => isLeadershipRole(p.role))).map(p => p.id); if (!to.length) continue;
    const u = { id: '', role: 'admin', demoGroup: group } as any, preps = await loadPreparations(pool, u, s);
    for (const b of toBill(await loadProfiles(pool, group === 'fixture'), preps, await loadInvoices(pool, s, group === 'fixture'))) if (b.waits) sent += await tell(pool, { item: `bill:${b.clientId}:${b.month}`, since: indiaInstant(b.billOn, '00:00'), step: 'reminder', to, from: null, message: `The monthly invoice for ${b.clientName} is due to be prepared` });
    for (const p of preps) if (p.status === 'approved' && hoursSince(new Date(p.decidedAt!)) >= 24) sent += await tell(pool, { item: `issue:${p.id}`, since: new Date(p.decidedAt!), step: 'reminder', to, from: null, message: `The approved invoice for ${p.clientName}, ${p.month}, has no Zoho number yet` });
  }
  return sent;
}
/** After the working day, people who worked and have not confirmed their report are reminded once. Never on a day off, a holiday or leave, and never when no end of the working day is decided. */
async function dailyReports(pool: Pool, cx: Cx): Promise<number> {
  const s = await loadSettings(pool), p = await loadPolicy(pool), at = remindTime(s, p), day = businessDay(); if (!at || day < s.startsOn || isWeeklyOff(p, day) || holidayOn(p, day)) return 0;
  const since = indiaInstant(day, at); if (since.getTime() > Date.now()) return 0;
  let sent = 0;
  for (const group of new Set([...cx.people.values()].filter(x => x.active).map(x => x.group))) {
    const people = await peopleFor(pool, { id: '', role: 'ops', demoGroup: group }, day), facts = await factsFor(pool, people, day, p);
    const saved = new Map((await pool.query('SELECT DISTINCT ON (user_id) user_id, digest FROM public.daily_reports WHERE day = $1 ORDER BY user_id, version DESC', [day])).rows.map(r => [r.user_id, r.digest]));
    const to = people.filter(x => { const f = facts.get(x.id)!; return !saved.has(x.id) && f.attendance?.state !== 'leave' && (activity(f) || f.attendance?.state === 'present'); }).map(x => x.id);
    sent += await tell(pool, { item: `daily:${day}`, since, step: 'reminder', to, from: null, message: 'Your daily report is ready. Check it and confirm it in My Day.' });
  }
  return sent;
}
/** The people an escalated commitment goes to, as set by leadership. When nobody is left, leadership is told. */
export function escalateTo(cx: Cx, to: string[], primary: string | null, backup: string | null, like: string | null): string[] {
  const active = (id: string | null) => (id && cx.people.get(id)?.active ? [id] : []);
  const list = [...(to.includes('primary') ? active(primary) : []), ...(to.includes('backup') ? active(backup) : []), ...(to.includes('operations') ? cx.who(like, p => p.role === 'ops') : []), ...(to.includes('leadership') ? cx.who(like, p => isLeadershipRole(p.role)) : [])];
  return [...new Set(list.length ? list : cx.leaders(like))];
}
