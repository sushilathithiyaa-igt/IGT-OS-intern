import { PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';
import { addDays, businessDay } from './lib/businessDate';

// Fictional access requests, decisions and client commitments for the ISOLATED demo database: a decision that replaced another, one waiting for the CEO, a draft,
// a commitment that is late and escalated, one nobody answers for, one waiting for the client. Work, posts, leave and the exit that wait for approval come from the other seeds.
// Runs once per database, so nothing a visitor changes is put back.
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const CEO = 1, COO = 2;

export async function seedApprovals(db: PoolClient, ins: Ins, { uid, U, tag }: DemoTools) {
  if ((await db.query(`SELECT 1 FROM public.decisions WHERE demo_group = 'fixture' LIMIT 1`)).rowCount) return;
  const today = businessDay(), d = (n: number) => addDays(today, n), ago = (h: number) => `now() - interval '${h} hours'`, cid = (code: string) => uid(`client:${code}`);
  const one = async (sql: string, args: unknown[]) => (await db.query(sql, args)).rows[0]?.id ?? null;
  const task = (code: string, title: string) => one('SELECT id FROM public.tasks WHERE client_id = $1 AND title = $2 LIMIT 1', [cid(code), title]), project = (code: string, name: string) => one('SELECT id FROM public.projects WHERE client_id = $1 AND name = $2 LIMIT 1', [cid(code), name]);
  const meeting = (title: string) => one('SELECT id FROM public.meetings WHERE title = $1 LIMIT 1', [title]);
  const note = async (of: 'decision_id' | 'commitment_id', id: string, events: [string, number, number, string | null][]) => { for (const [n, [kind, by, hours, text]] of events.entries()) await ins('record_events', { id: uid(`event:${id}:${n}`), [of]: id, kind, actor_id: U(by), note: text, version: 1 }, { created_at: ago(hours) }); };

  // ---- access requests: waiting, sent back, and approved but not given yet ----
  const ASKS: [string, number, string, string, string, string, string, string, number, number | null, string | null][] = [
    ['ask1', 13, 'FRSH', 'hosting', 'FreshCrate hosting', 'editor', 'Set up the staging copy of the order tracking app', 'pending', 53, null, null],
    ['ask2', 7, 'IRON', 'meta_ads', 'IronForge Meta ads', 'admin', 'Upload the trainer spotlight reel to the ad account', 'returned', 30, COO, 'Uploading needs edit rights only, not administrator rights'],
    ['ask3', 12, 'BRPT', 'domain', 'BrightPath domain', 'editor', 'Point the new subdomain to the booking portal', 'approved', 74, COO, null],
  ];
  for (const [key, by, code, platform, label, level, reason, status, hours, decider, text] of ASKS)
    await ins('access_requests', { id: uid(`request:${key}`), demo_group: 'fixture', requested_by: U(by), client_id: cid(code), platform, account_label: label, level, reason: `${tag} ${reason}`, status, decided_by: decider ? U(decider) : null, decision_note: text }, { created_at: ago(hours), submitted_at: ago(hours), ...(decider ? { decided_at: ago(hours - 20) } : {}) });

  // ---- decisions ----
  type D = { key: string; title: string; decision: string; why: string; scope?: string; department?: string; client?: string; project?: string | null; meeting?: string | null; audience: string; day: number; from: number; status: string; by: number; sent?: number; replaces?: string; end?: string };
  const DECISIONS: D[] = [
    { key: 'reply1', title: 'Answer client messages within two working days', decision: 'Every client message gets an answer within two working days.', why: 'Clients waited without knowing whether we had read their message.', audience: 'everyone', day: -120, from: -115, status: 'superseded', by: COO, end: 'Replaced by the one-day rule' },
    { key: 'reply2', title: 'Answer client messages within one working day', decision: 'Every client message gets an answer within one working day. If the full answer takes longer, the first reply says when it will come.', why: 'The two-day rule still led to complaints from three clients.', audience: 'everyone', day: -30, from: -25, status: 'approved', by: COO, replaces: 'reply1' },
    { key: 'review', title: 'Two people see every video before the client does', decision: 'A video goes to the client only after its editor and one other person have watched it from start to finish.', why: 'Two videos were sent with spelling mistakes in the captions.', scope: 'department', department: 'video', audience: 'everyone', day: -45, from: -44, status: 'approved', by: 6 },
    { key: 'kickoff', title: 'IronForge gets one shared offer calendar', decision: 'Social, ads and design use one offer calendar for both gyms. Changes go through the client’s owner.', why: 'The two gyms announced different prices in the same week.', scope: 'client', client: 'IRON', project: await project('IRON', 'Summer Membership Campaign'), meeting: await meeting('IronForge - campaign kickoff'), audience: 'everyone', day: -18, from: -17, status: 'approved', by: COO },
    { key: 'qa', title: 'No release on Fridays', decision: 'New versions of client websites and apps go live from Monday to Thursday. Urgent fixes are the exception.', why: 'Problems found on a Friday evening waited until Monday.', scope: 'department', department: 'development', audience: 'managers', day: -3, from: 5, status: 'draft', by: 11, sent: 29 },
    { key: 'ads', title: 'Weekly ads check moves to Monday morning', decision: 'The weekly check of all ad accounts happens on Monday before noon.', why: 'Weekend spending is seen a day earlier.', scope: 'department', department: 'performance_marketing', audience: 'managers', day: -1, from: 7, status: 'draft', by: 8 },
    { key: 'pilot', title: 'Try a shared inbox for client messages', decision: 'Operations tries one shared inbox for a month.', why: 'Messages sat with people on leave.', audience: 'managers', day: -80, from: -78, status: 'void', by: COO, end: 'The trial ended. The one-day rule solved the problem.' },
  ];
  for (const x of DECISIONS) {
    const id = uid(`decision:${x.key}`), live = x.status !== 'draft', hours = -x.day * 24;
    await ins('decisions', { id, demo_group: 'fixture', title: x.title, decision: `${x.decision}`, rationale: x.why, scope: x.scope ?? 'company', department: x.department ?? null, client_id: x.client ? cid(x.client) : null, project_id: x.project ?? null, meeting_id: x.meeting ?? null, audience: x.audience, decided_on: d(x.day), effective_on: d(x.from), maker_id: U(live ? CEO : x.by), status: x.status, supersedes_id: x.replaces ? uid(`decision:${x.replaces}`) : null, created_by: U(x.by), approved_by: live ? U(CEO) : null, end_reason: x.end ?? null },
      { created_at: ago(hours + 4), ...(live ? { approved_at: ago(hours), submitted_at: ago(hours + 2) } : x.sent ? { submitted_at: ago(x.sent) } : {}), ...(x.end ? { ended_at: ago(x.key === 'reply1' ? 30 * 24 : 40 * 24) } : {}) });
    const ev: [string, number, number, string | null][] = [['drafted', x.by, hours + 4, null]];
    if (live || x.sent) ev.push(['submitted', x.by, x.sent ?? hours + 2, null]);
    if (live) ev.push(['approved', CEO, hours, null]);
    if (x.end) ev.push([x.status === 'void' ? 'voided' : 'superseded', CEO, x.key === 'reply1' ? 30 * 24 : 40 * 24, x.end]);
    await note('decision_id', id, ev);
  }
  await ins('record_evidence', { id: uid('evidence:kickoff'), decision_id: uid('decision:kickoff'), label: 'Offer calendar (sample link)', url: 'https://drive.example/ironforge-offers', added_by: U(COO) });

  // ---- commitments: [key, client, branch, title, accountable, due, task, project, meeting, written by, state] ----
  type K = { key: string; client: string; branch?: string; title: string; owner: number | null; due: number | null; task?: [string]; project?: string; meeting?: string; by: number; sure?: number; more?: Record<string, any>; raw?: Record<string, string>; events?: [string, number, number, string | null][] };
  const PROMISES: K[] = [
    { key: 'site', client: 'LUMA', title: 'New homepage ready for the clinic to review', owner: 11, due: -4, task: ['Homepage hero + service grid build'], project: 'Website Redesign', meeting: 'Lumina - website progress review', by: COO, sure: COO, more: { status: 'in_progress', escalated_by: U(11), escalation_note: 'The clinic has not sent the final service list. Somebody they know should call them.' }, raw: { escalated_at: ago(26) }, events: [['started', 11, 200, null], ['escalated', 11, 26, 'The clinic has not sent the final service list. Somebody they know should call them.']] },
    { key: 'photos', client: 'GRNT', title: 'Ten project photos on the new website', owner: 17, due: 9, task: ['Collect project photos from the client'], by: 17, sure: 17, more: { waiting_on: 'client', blocker: 'The client is still choosing which projects may be shown' }, raw: { blocked_at: ago(70) }, events: [['blocked', 17, 70, 'The client is still choosing which projects may be shown']] },
    { key: 'app', client: 'VISN', branch: 'Main Street', title: 'Booking app tested on four phones', owner: 12, due: 2, task: ['QA: full booking test on four phones'], project: 'Eye-Test Booking App', by: 17, sure: 17 },
    { key: 'report', client: 'IRON', title: 'Report comparing both gyms', owner: 8, due: 6, by: 3, sure: 17 },
    { key: 'reel', client: 'FRSH', title: 'One extra launch reel at no cost', owner: null, due: null, by: 10 },
    { key: 'training', client: 'MRDN', title: 'Show the school how to update the website', owner: 11, due: -12, by: 3, sure: 3, more: { status: 'done', closed_by: U(11), close_note: 'One-hour video call with the front office. Recording shared.' }, raw: { closed_at: ago(13 * 24) }, events: [['completed', 11, 13 * 24, 'One-hour video call with the front office. Recording shared.']] },
  ];
  for (const k of PROMISES) {
    const id = uid(`commitment:${k.key}`), branch = k.branch ? await one('SELECT id FROM public.client_branches WHERE client_id = $1 AND name = $2', [cid(k.client), k.branch]) : null;
    await ins('client_commitments', { id, client_id: cid(k.client), branch_id: branch, title: k.title, owner_id: k.owner ? U(k.owner) : null, due_on: k.due === null ? null : d(k.due), confirmed_by: k.sure ? U(k.sure) : null, task_id: k.task ? await task(k.client, k.task[0]) : null, project_id: k.project ? await project(k.client, k.project) : null, meeting_id: k.meeting ? await meeting(k.meeting) : null, created_by: U(k.by), ...(k.more ?? {}) }, { created_at: ago(15 * 24), ...(k.sure ? { confirmed_at: ago(14 * 24) } : {}), ...(k.raw ?? {}) });
    await note('commitment_id', id, [['added', k.by, 15 * 24, null], ...(k.sure ? [['confirmed', k.sure, 14 * 24, null] as [string, number, number, null]] : []), ...(k.events ?? [])]);
  }
  await ins('record_evidence', { id: uid('evidence:training'), commitment_id: uid('commitment:training'), label: 'Recording of the call (sample link)', url: 'https://drive.example/meridian-training', added_by: U(11) });
}
