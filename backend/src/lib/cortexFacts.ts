import type { Pool } from 'pg';
import { isStaffRole, taskVisibleSql } from './access';
import { Cx, forPerson, loadRules, Me, needsMe, pendingItems } from './approvals';
import { businessDay, daysBetween, deadlineDay } from './businessDate';
import { involvedClientSql } from './clientAccess';
import { loadCommitments } from './commitments';
import { searchPublished, snippet } from './knowledge';
import { findDay, findPeople } from './meetingReader';

// What Cortex answers without any AI: fixed questions over records this person may open anyway, each line with a link to its source.
// A request to make something gives a filled-in form for that person to check and save; nothing is created here.
export interface Line { text: string; sub: string | null; href: string; taskId?: string }
export interface Answer { title: string; lines: Line[]; more: number; empty: string; source: string; asOf: string; form?: { title: string; clientId: string | null; assignedTo: string | null; candidates: { id: string; name: string }[]; dueOn: string | null; dueSaid: string | null } }
const STOP = new Set('a an and are about can do does for from give have how i in is it me my of on or our please show tell that the their there this to us was we what when where which who why will with you your any all find search document documents guide rule rules know enna epdi enga'.split(' ')), MAX = 12;

export async function answer(pool: Pool, me: Me, question: string): Promise<Answer> {
  const q = question.trim().slice(0, 500), t = q.toLowerCase(), staff = isStaffRole(me.role), today = businessDay(), asOf = new Date().toISOString();
  const say = (title: string, all: Line[], empty: string, source: string, extra: Partial<Answer> = {}): Answer => ({ title, lines: all.slice(0, MAX), more: Math.max(0, all.length - MAX), empty, source, asOf, ...extra });
  const clients: { id: string; name: string; short_code: string }[] = (await pool.query(`SELECT c.id, c.name, c.short_code FROM public.clients c WHERE c.archived_at IS NULL AND ($1::boolean OR NOT COALESCE(c.is_test_fixture, false)) AND ($2::boolean OR ${involvedClientSql('c', 3)}) ORDER BY length(c.name) DESC`, [me.demoGroup === 'fixture', staff, me.id])).rows;
  const named = clients.filter(c => t.includes(c.name.toLowerCase()) || new RegExp(`\\b${c.short_code.toLowerCase()}\\b`).test(t)), first = named.length ? named : clients.filter(c => { const w = c.name.toLowerCase().split(/\s+/)[0]; return w.length > 3 && new RegExp(`\\b${w.replace(/[^\p{L}\p{N}]/gu, '')}\\b`, 'u').test(t); }), client = first.length === 1 ? first[0] : null;
  if (/^(please\s+)?(create|add|make|new|remind)\b.*\b(task|to|reminder)\b/.test(t)) {
    const team = (await pool.query(`SELECT id, name FROM public.users WHERE is_active AND role <> 'viewer' AND demo_group IS NOT DISTINCT FROM $1`, [me.demoGroup ?? null])).rows, who = findPeople(q, team), day = findDay(q, today), self = /\b(me|myself|i)\b/.test(t) && !who.owners.length ? team.filter(p => p.id === me.id) : who.owners;
    const title = q.replace(/^(please\s+)?(create|add|make|new|remind)\s+(me\s+)?(a\s+|an\s+)?(new\s+)?(task|reminder)?\s*(to|for|:|-)?\s*/i, '').replace(who.said ? new RegExp(`^${who.said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+to\\s+`, 'i') : /^$/, '').replace(day ? new RegExp(`\\s+(?:by|on|before|until)?\\s*${day.said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[.!]?$`, 'i') : /^$/, '').trim();
    return say('A new task, for you to check', [], 'Nothing is saved until you press Create task.', 'Your words', { form: { title: title ? title.charAt(0).toUpperCase() + title.slice(1) : '', clientId: client?.id ?? null, assignedTo: self.length === 1 && who.flag !== 'name' ? self[0].id : null, candidates: self, dueOn: day?.on ?? null, dueSaid: day?.said ?? null } });
  }
  if (/\b(waiting for me|waits? for me|approv|needs? my (?:decision|ok|okay|yes|answer|review)|my decision|decide)\w*/.test(t)) {
    const cx = await Cx.open(pool), rules = await loadRules(pool), mine = (await pendingItems(cx)).map(i => forPerson(cx, i, me, rules)).filter(i => i && needsMe(i, me)) as any[];
    return say('Waiting for your decision', mine.map(i => ({ text: i.title, sub: [i.stage, i.clientName, i.requester?.name && `from ${i.requester.name}`].filter(Boolean).join(' · '), href: '/people/approvals' })), 'Nothing waits for your decision.', 'Approvals');
  }
  if (/\b(commitments?|promis\w*)\b/.test(t)) {
    const k = (await loadCommitments(pool, me as any, client ? 'k.client_id = $1' : `($1::boolean OR NOT COALESCE(c.is_test_fixture, false))`, [client?.id ?? me.demoGroup === 'fixture'])).filter((x: any) => !['done', 'completed', 'cancelled'].includes(x.status)) as any[];
    return say(client ? `Open commitments to ${client.name}` : 'Open commitments to clients', k.map(x => ({ text: x.title, sub: [x.client?.name ?? x.clientName, x.owner?.name ?? 'Nobody confirmed yet', x.dueOn ? `due ${x.dueOn}` : 'no date'].filter(Boolean).join(' · '), href: '/register' })), 'No open commitment is recorded that you may see.', 'Commitments');
  }
  const mine = /\b(my|me|i|mine|naan|enakku|en)\b/.test(t), late = /\b(late|overdue|behind|delayed)\b/.test(t), work = /\b(tasks?|work|today|do first|velai|vela|due|attention|blocked|blockers?|urgent|critical)\b/.test(t);
  if (work || late || client) {
    const rows = (await pool.query(`SELECT t.id, t.title, t.status::text AS status, t.priority::text AS priority, t.deadline_date, t.deadline_time, c.name AS client, COALESCE((SELECT string_agg(u.name, ', ' ORDER BY u.name) FROM public.users u WHERE u.id = ANY(t.assigned_to)), 'nobody') AS who, $1 = ANY(t.assigned_to) AS mine
      FROM public.tasks t LEFT JOIN public.clients c ON c.id = t.client_id WHERE t.status NOT IN ('done', 'cancelled') AND t.parent_task_id IS NULL AND ($2::boolean OR ${taskVisibleSql('t', 1)}) AND ($3::uuid IS NULL OR t.client_id = $3) AND ($4::boolean OR NOT COALESCE(c.is_test_fixture, false)) ORDER BY t.deadline_date NULLS LAST, t.priority DESC LIMIT 1000`, [me.id, staff, client?.id ?? null, me.demoGroup === 'fixture'])).rows
      .map(r => { const day = deadlineDay(r.deadline_date, r.deadline_time); return { ...r, day, behind: day ? daysBetween(day, today) : 0 }; });
    const blocked = /\bblock/.test(t), urgent = /\b(urgent|critical)\b/.test(t), asksToday = /\btoday\b/.test(t) && !late, own = mine && !client; let list = rows.filter(r => (!own || r.mine) && (!late || r.behind > 0) && (!blocked || r.status === 'blocked') && (!urgent || r.priority === 'critical')); if (asksToday && !blocked && !urgent) list = list.filter(r => r.behind >= 0 && r.day);
    const what = [late ? 'Late' : asksToday ? 'Due today or late' : blocked ? 'Blocked' : urgent ? 'Critical' : 'Open', own ? 'tasks of yours' : client ? `tasks for ${client.name}` : staff ? 'tasks' : 'tasks you can see'].join(' ');
    return say(what, list.map(r => ({ text: r.title, sub: [r.client, own ? null : r.who, r.day ? (r.behind > 0 ? `${r.behind} ${r.behind === 1 ? 'day' : 'days'} late` : r.behind === 0 ? 'due today' : `due ${r.day}`) : 'no deadline', r.status === 'blocked' ? 'blocked' : null].filter(Boolean).join(' · '), href: '/tasks', taskId: r.id })), 'No open task fits.', 'Tasks');
  }
  const words = t.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)).slice(0, 5); let docs = words.length ? await searchPublished(pool, me, words.join(' '), 20) : [];
  if (!docs.length) for (const w of [...words].sort((a, b) => b.length - a.length).slice(0, 2)) { docs = await searchPublished(pool, me, w, 20); if (docs.length) break; }
  return say(docs.length ? 'From the knowledge base' : 'Nothing found', docs.map(d => ({ text: d.title, sub: `Version ${d.version}: ${snippet(d.body, words[0] ?? '')}`, href: `/knowledge?doc=${d.id}` })), 'I found nothing you may read about this. Ask about your tasks, late work, a client, commitments, approvals, or use a word from a document.', 'Knowledge base');
}
