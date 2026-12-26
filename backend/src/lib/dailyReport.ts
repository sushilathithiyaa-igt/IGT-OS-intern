import crypto from 'crypto';
import { isStaffRole, PeopleScope } from './access';
import { Day, monthOf, Person, PERSON_SQL } from './attendance';
import { addDays, businessDay, BUSINESS_TZ, deadlineDaySql } from './businessDate';
import { Db, holidayOn, isWeeklyOff, loadPolicy, Policy } from './hrPolicy';

// The daily report is read from what the application recorded: task steps, posts, projects, commitments, time and attendance. Nobody types it and nothing is estimated:
// what was not recorded is reported as "not recorded", never as zero. Times on screen, keyboard use or idle time are not collected and people are not ranked.
export interface Line { id: string; title: string; client: string | null; at: string; what?: string; by?: string | null; reason?: string | null }
export interface Facts {
  day: string;
  finished: Line[]; submitted: Line[]; returned: Line[]; blocked: Line[]; started: Line[]; reviewed: Line[]; created: Line[]; posts: Line[]; projects: Line[]; promises: Line[];
  time: { minutes: number; running: boolean; tasks: { id: string; title: string; minutes: number }[] } | null;   // null = no time was recorded
  attendance: { state: string; label: string | null; clockIn: string | null; clockOut: string | null; workedMinutes: number | null; missed: boolean } | null;
  now: { working: Line[]; blocked: Line[]; late: number; next: (Line & { due: string | null; late: boolean })[]; nextDay: string } | null;   // only known on the day itself
}
const EVENTS = ['finished', 'submitted', 'returned', 'blocked', 'started', 'reviewed', 'created', 'posts', 'projects', 'promises'] as const;
export const activity = (f: Facts) => EVENTS.some(k => f[k].length > 0) || !!f.time;
/** Changes when finished events change. Running time and attendance keep moving during the day and are left out. */
export const digestOf = (f: Facts) => crypto.createHash('sha256').update(JSON.stringify(EVENTS.map(k => f[k].map(l => [l.id, l.what ?? '', l.at])))).digest('hex').slice(0, 32);

/** Whose daily work somebody may read. HR keeps attendance, not work, so it is not included. The CEO reads the reports and is not asked for one. */
export const reportScope = (u: any): PeopleScope => (isStaffRole(u.role) ? 'all' : u.isHead && u.department && u.role !== 'viewer' ? 'department' : 'self');
export const reportPeopleSql = `SELECT ${PERSON_SQL} FROM public.users u LEFT JOIN public.employee_records er ON er.user_id = u.id WHERE u.role <> 'viewer' AND (u.role <> 'super_admin' OR u.id = $2) AND u.demo_group IS NOT DISTINCT FROM $4::text
  AND (u.id = $2 OR $1::text = 'all' OR ($1::text = 'department' AND u.department::text = $3 AND u.role NOT IN ('admin', 'super_admin'))) AND (u.is_active OR EXISTS (SELECT 1 FROM public.daily_reports r WHERE r.user_id = u.id AND r.day = $5))
  AND ($6::text IS NULL OR u.id = $6) ORDER BY u.name`;
export const peopleFor = async (db: Db, me: any, day: string, one: string | null = null): Promise<Person[]> => (await db.query(reportPeopleSql, [reportScope(me), me.id, me.department || '', me.demoGroup ?? null, day, one])).rows;

export const nextWorkingDay = (p: Policy, day: string) => { let d = addDays(day, 1); for (let i = 0; i < 30 && (isWeeklyOff(p, d) || holidayOn(p, d)); i++) d = addDays(d, 1); return d; };
const on = (col: string) => `${col} >= ($2::date::timestamp AT TIME ZONE '${BUSINESS_TZ}') AND ${col} < (($2::date + 1)::timestamp AT TIME ZONE '${BUSINESS_TZ}')`;
const POST_WORD: Record<string, string> = { created: 'Planned', internally_approved: 'Approved inside the team', approved: 'Approved', revision_requested: 'Changes asked for', rejected: 'Rejected', scheduled: 'Scheduled', published_confirmed: 'Published', blocked: 'Blocked', unblocked: 'Unblocked', cancelled: 'Cancelled', asset_added: 'File added' };
const STAGE_WORD: Record<string, string> = { planned: 'planned', in_production: 'in production', awaiting_approval: 'waiting for approval', approved: 'approved', scheduled: 'scheduled', published: 'published', changes_requested: 'changes asked for' };
const PROMISE_WORD: Record<string, string> = { completed: 'Kept', cancelled: 'Cancelled', reopened: 'Opened again', added: 'Written down', confirmed: 'Confirmed', started: 'Started', blocked: 'Waiting for somebody', escalated: 'Help asked for' };

export async function factsFor(db: Db, people: Person[], day: string, p?: Policy): Promise<Map<string, Facts>> {
  const policy = p ?? await loadPolicy(db), ids = people.map(x => x.id), args = [ids, day], today = businessDay(), live = day === today, nextDay = nextWorkingDay(policy, day);
  const q = (sql: string, a: unknown[] = args) => db.query(sql, a).then(r => r.rows);
  const [steps, created, posts, projects, promises, time, months, open] = await Promise.all([
    q(`SELECT a.actor_id, a.meta, a.created_at AS at, t.id, t.title, t.assigned_to, c.name AS client, u.name AS by,
         CASE WHEN a.meta LIKE '%→ blocked' THEN (SELECT regexp_replace(m.content, '^Blocked: ', '') FROM public.task_comments m WHERE m.task_id = t.id AND m.content LIKE 'Blocked: %' AND m.created_at <= a.created_at + interval '5 seconds' ORDER BY m.created_at DESC LIMIT 1)
              WHEN a.meta = 'in_review → rework' THEN (SELECT regexp_replace(m.content, '^Corrections requested: ', '') FROM public.task_comments m WHERE m.task_id = t.id AND m.content LIKE 'Corrections requested: %' AND m.created_at BETWEEN a.created_at - interval '5 seconds' AND a.created_at + interval '5 seconds' ORDER BY m.created_at DESC LIMIT 1) END AS reason
       FROM public.audit_log a JOIN public.tasks t ON t.id::text = a.entity_id LEFT JOIN public.clients c ON c.id = t.client_id LEFT JOIN public.users u ON u.id = a.actor_id
       WHERE a.action = 'task_status_change' AND ${on('a.created_at')} AND (a.actor_id = ANY($1) OR t.assigned_to && $1::varchar[]) ORDER BY a.created_at, a.id`),
    q(`SELECT a.actor_id, a.created_at AS at, t.id, t.title, c.name AS client FROM public.audit_log a JOIN public.tasks t ON t.id::text = a.entity_id LEFT JOIN public.clients c ON c.id = t.client_id WHERE a.action = 'task_create' AND a.actor_id = ANY($1) AND ${on('a.created_at')} ORDER BY a.created_at, a.id`),
    q(`SELECT e.actor_id, e.kind, e.to_stage, e.created_at AS at, i.id, i.title, c.name AS client FROM public.content_events e JOIN public.content_items i ON i.id = e.content_id JOIN public.clients c ON c.id = i.client_id WHERE e.actor_id = ANY($1) AND e.kind <> 'edited' AND ${on('e.created_at')} ORDER BY e.created_at, e.id`),
    q(`SELECT e.actor_id, e.note, e.created_at AS at, j.id, j.name AS title, c.name AS client FROM public.project_events e JOIN public.projects j ON j.id = e.project_id LEFT JOIN public.clients c ON c.id = j.client_id WHERE e.actor_id = ANY($1) AND ${on('e.created_at')} ORDER BY e.created_at, e.id`),
    q(`SELECT e.actor_id, e.kind, e.created_at AS at, k.id, k.title, c.name AS client FROM public.record_events e JOIN public.client_commitments k ON k.id = e.commitment_id JOIN public.clients c ON c.id = k.client_id WHERE e.actor_id = ANY($1) AND e.kind = ANY($3) AND ${on('e.created_at')} ORDER BY e.created_at, e.id`, [ids, day, Object.keys(PROMISE_WORD)]),
    q(`SELECT l.user_id, t.id, t.title, sum(COALESCE(l.corrected_minutes, l.duration_minutes))::int AS minutes, bool_or(l.ended_at IS NULL) AS running FROM public.time_logs l JOIN public.tasks t ON t.id = l.task_id WHERE l.user_id = ANY($1) AND ${on('l.started_at')} GROUP BY 1, 2, 3
       UNION ALL SELECT w.user_id, w.id, w.description, w.minutes, false FROM public.work_entries w WHERE w.user_id = ANY($1) AND w.date = $2 ORDER BY 4 DESC NULLS LAST, 3`),
    monthOf(db, people, day.slice(0, 7), policy),
    live ? q(`SELECT t.id, t.title, t.status, t.assigned_to, t.updated_at AS at, c.name AS client, ${deadlineDaySql('t')}::text AS due, (SELECT regexp_replace(m.content, '^Blocked: ', '') FROM public.task_comments m WHERE m.task_id = t.id AND m.content LIKE 'Blocked: %' ORDER BY m.created_at DESC LIMIT 1) AS reason
       FROM public.tasks t LEFT JOIN public.clients c ON c.id = t.client_id WHERE t.status NOT IN ('done', 'cancelled') AND t.assigned_to && $1::varchar[] ORDER BY ${deadlineDaySql('t')} NULLS LAST, array_position(ARRAY['critical', 'high', 'medium', 'low'], t.priority::text), t.title`, [ids]) : Promise.resolve(null),
  ]);
  const out = new Map<string, Facts>(), line = (r: any, more: object = {}): Line => ({ id: String(r.id), title: r.title, client: r.client ?? null, at: new Date(r.at).toISOString(), ...more });
  for (const u of people) {
    const f: Facts = { day, finished: [], submitted: [], returned: [], blocked: [], started: [], reviewed: [], created: [], posts: [], projects: [], promises: [], time: null, attendance: null, now: null };
    // one line for each task: the last step of the day says how it stands
    const mine = new Map<string, any>(), others = new Map<string, any>();
    for (const s of steps) { if ((s.assigned_to ?? []).includes(u.id)) mine.set(s.id, s); else if (s.actor_id === u.id) others.set(s.id, s); }
    for (const s of mine.values()) {
      const [from, to] = s.meta.split(' → '), by = s.actor_id === u.id ? null : s.by;
      if (to === 'done') f.finished.push(line(s, by ? { by } : {})); else if (to === 'in_review') f.submitted.push(line(s)); else if (to === 'blocked') f.blocked.push(line(s, { reason: s.reason ?? null }));
      else if (to === 'rework' || (from === 'in_review' && to !== 'cancelled')) f.returned.push(line(s, { by, reason: s.reason ?? null })); else if (['in_progress', 'paused'].includes(to)) f.started.push(line(s));
    }
    for (const s of others.values()) if (s.meta.startsWith('in_review → ')) f.reviewed.push(line(s, { what: s.meta.endsWith('done') ? 'Approved' : 'Sent back' }));
    f.created = created.filter(r => r.actor_id === u.id).map(r => line(r));
    const lastOf = (rows: any[], what: (r: any) => string) => { const m = new Map<string, Line>(); for (const r of rows) if (r.actor_id === u.id) m.set(r.id, line(r, { what: what(r) })); return [...m.values()]; };
    f.posts = lastOf(posts, r => (r.kind === 'stage_changed' ? `Moved to ${STAGE_WORD[r.to_stage] ?? String(r.to_stage).replace(/_/g, ' ')}` : POST_WORD[r.kind] ?? r.kind.replace(/_/g, ' ')));
    f.projects = lastOf(projects, r => r.note ?? 'Updated'); f.promises = lastOf(promises, r => PROMISE_WORD[r.kind]);
    const t = time.filter(r => r.user_id === u.id);
    if (t.length) f.time = { minutes: t.reduce((n, r) => n + (r.minutes ?? 0), 0), running: t.some(r => r.running), tasks: t.filter(r => r.minutes !== null || r.running).map(r => ({ id: String(r.id), title: r.title, minutes: r.minutes ?? 0 })) };
    const a: Day | undefined = months.get(u.id)?.days.find(d => d.date === day);
    if (a && a.state !== 'outside') f.attendance = { state: a.state, label: a.leave ? a.leave.type : a.label, clockIn: a.sessions[0]?.clockIn ?? null, clockOut: a.sessions[a.sessions.length - 1]?.clockOut ?? null, workedMinutes: a.sessions.length && a.sessions.every(s => s.workedMinutes !== null) ? a.workedMinutes : null, missed: a.missed };
    if (open) {
      const w = open.filter(r => (r.assigned_to ?? []).includes(u.id)), late = (r: any) => !!r.due && r.due < today, todo = w.filter(r => !['blocked', 'in_review'].includes(r.status));
      f.now = { nextDay, late: w.filter(late).length, working: w.filter(r => r.status === 'in_progress').map(r => line(r)), blocked: w.filter(r => r.status === 'blocked').map(r => line(r, { reason: r.reason ?? null })), next: todo.slice(0, 5).map(r => ({ ...line(r), due: r.due, late: late(r) })) };
    }
    out.set(u.id, f);
  }
  return out;
}

export type State = 'confirmed' | 'changed' | 'draft' | 'missing' | 'away' | 'none';
/** confirmed; changed = something was recorded after confirming; draft = still possible today; missing = a past day with work and no confirmation; away = leave, holiday or day off; none = nothing was recorded, which is not a judgement. */
export function stateOf(f: Facts, last: { digest: string } | undefined, startsOn: string, today = businessDay()): State {
  if (last) return last.digest === digestOf(f) ? 'confirmed' : 'changed';
  const worked = activity(f) || f.attendance?.state === 'present';
  if (!worked && ['leave', 'holiday', 'off'].includes(f.attendance?.state ?? '')) return 'away';
  if (f.day === today) return 'draft';
  return worked && f.day >= startsOn ? 'missing' : 'none';
}
export interface Settings { startsOn: string; reminders: boolean; remindAt: string | null }
export const loadSettings = async (db: Db): Promise<Settings> => (await db.query(`SELECT starts_on::text AS "startsOn", reminders, to_char(remind_at, 'HH24:MI') AS "remindAt" FROM public.daily_report_settings`)).rows[0];
/** The reminder time: set by leadership here, otherwise the approved end of the working day. Null when neither is decided. */
export const remindTime = (s: Settings, p: Policy) => (s.reminders ? s.remindAt ?? p.work_end : null);
