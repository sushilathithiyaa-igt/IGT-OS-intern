import { PoolClient } from 'pg';
import { seedAds } from './demo-app-ads';
import { seedFinance } from './demo-app-finance';
import { seedSales } from './demo-app-sales';
import { seedApprovals } from './demo-app-approvals';
import { seedContent } from './demo-app-content';
import { seedHr } from './demo-app-hr';
import { seedKnowledge } from './demo-app-knowledge';
import { seedOwnership } from './demo-app-ownership';

// Extra connected records for the ISOLATED demo database (db:demo -- --isolated): branches, delivery stages, development work, corrections,
// approvals, recurring tasks, content plan, GitHub activity, ad balances. Everything is fictional, written with fixed ids and
// ON CONFLICT DO NOTHING, so running it again changes nothing.
export interface DemoTools { uid: (key: string) => string; U: (n: number) => string; day: (offset: number) => string; tag: string }

const BRANCHES: Record<string, [string, string, string][]> = {
  LUMA: [['Lakeside', 'Demo City', 'Anita Joseph'], ['Hilltop', 'Demo City', 'Suresh Babu'], ['Riverside', 'Sample Town', 'Farida Khan']],
  VISN: [['Main Street', 'Demo City', 'Arvind Nair'], ['Airport Road', 'Sample Town', 'Leena Paul']],
  IRON: [['Central Gym', 'Demo City', 'Kabir Anand'], ['East Gym', 'Demo City', 'Pooja Sen']],
};
// project -> workflow, position of the current stage (1-based; 0 = all done), branch, revisions on the current review/approval
const FLOW: [string, string, number, string | null, number][] = [
  ['luma-web', 'website', 4, null, 0], ['brpt-portal', 'website', 4, null, 0], ['grnt-site', 'website', 1, null, 0], ['mrdn-site', 'website', 0, null, 0],
  ['visn-app', 'website', 5, 'Main Street', 1], ['frsh-app', 'website', 6, null, 0], ['iron-brand', 'design', 3, null, 1], ['novd-brand', 'design', 0, null, 0],
  ['mrdn-reels', 'video', 3, null, 0], ['brpt-video', 'video', 4, null, 1], ['zena-promo', 'video', 2, null, 0], ['luma-tour', 'video', 5, 'Hilltop', 0],
  ['iron-camp', 'campaign', 4, 'Central Gym', 0], ['lexa-funnel', 'campaign', 3, null, 0], ['visn-ads', 'campaign', 4, null, 0], ['novd-camp', 'campaign', 2, null, 0],
];
const NEW_PROJECTS: [string, string, string, number, number, number, string, string | null][] = [
  ['visn-app', 'VISN', 'Eye-Test Booking App', 11, -55, 18, 'Mobile web app for booking eye tests by branch.', 'https://github.com/demo-igt/eyetest-app'],
  ['frsh-app', 'FRSH', 'Order Tracking App', 11, -70, 7, 'Customers follow their basket from packing to delivery.', null],
  ['luma-tour', 'LUMA', 'Clinic Tour Video', 6, -26, 6, 'Two-minute tour of the Hilltop branch.', null],
  ['novd-camp', 'NOVD', 'Whitening Offer Campaign', 8, -4, 28, 'Local search campaign for the whitening offer.', null],
];
// key, project (or client:CODE), title, category, assignees, priority, status, due, minutes, tags, creator, parent key, waits for key, reason or note
type X = [string, string, string, string, number[], string, string, number, number, string[], number, string?, string?, string?];
const WORK: X[] = [
  // Development: build, bugs, change requests, QA and release
  ['app-book', 'visn-app', 'Booking flow: choose branch and time', 'web_development', [12], 'high', 'in_progress', 0, 480, ['feature'], 11],
  ['app-book-1', 'visn-app', 'Branch picker screen', 'web_development', [12], 'medium', 'done', -3, 150, ['feature'], 11, 'app-book'],
  ['app-book-2', 'visn-app', 'Time-slot list and confirmation', 'web_development', [12], 'high', 'in_progress', 1, 240, ['feature'], 11, 'app-book', 'app-book-1'],
  ['app-bug-1', 'visn-app', 'Bug: calendar shows the wrong month on Android', 'web_development', [12], 'critical', 'todo', 0, 90, ['bug'], 11],
  ['app-bug-2', 'visn-app', 'Bug: confirmation message is sent twice', 'web_development', [13], 'high', 'rework', -1, 120, ['bug'], 11, undefined, undefined, 'Corrections requested: the duplicate still appears after a retry. Please add a check on the server.'],
  ['app-qa', 'visn-app', 'QA: full booking test on four phones', 'web_development', [12], 'high', 'todo', 4, 180, ['qa'], 11, undefined, 'app-bug-1'],
  ['app-rel', 'visn-app', 'Release 1.0: checklist and go-live plan', 'web_development', [11], 'high', 'todo', 15, 120, ['release'], 3, undefined, 'app-qa'],
  ['web-cr', 'luma-web', 'Change request: Tamil pages, technical estimate', 'web_development', [12], 'medium', 'in_review', 1, 60, ['change-request'], 11],
  ['web-block', 'luma-web', 'Connect enquiry form to clinic email', 'web_development', [12], 'high', 'blocked', -2, 120, [], 11, undefined, undefined, 'Blocked: waiting for the clinic to confirm the mailbox address.'],
  ['web-rel', 'luma-web', 'Release 2.3: speed and image fixes', 'web_development', [12], 'medium', 'done', -6, 200, ['release'], 11],
  ['trk-uat', 'frsh-app', 'Prepare client UAT checklist', 'web_development', [11], 'high', 'in_progress', 0, 90, ['qa'], 3],
  ['trk-bug', 'frsh-app', 'Bug: tracking link expires too early', 'web_development', [13], 'medium', 'done', -1, 90, ['bug'], 11],
  // Video and design corrections
  ['tour-cut', 'luma-tour', 'Clinic tour: final cut', 'video_editing', [7], 'high', 'rework', 0, 300, ['content:video'], 6, undefined, undefined, 'Corrections requested: shorten the opening to five seconds and fix the caption timing.'],
  ['tour-col', 'luma-tour', 'Clinic tour: colour and sound pass', 'video_editing', [7], 'medium', 'in_review', 1, 180, ['content:video'], 6],
  ['promo-cut', 'zena-promo', 'Evening flow promo: first cut', 'video_editing', [7], 'medium', 'in_progress', 0, 240, ['content:reel'], 6],
  ['poster-fix', 'iron-brand', 'Offer poster: price block', 'design_creative', [5], 'high', 'rework', 0, 90, ['content:poster'], 4, undefined, undefined, 'Corrections requested: the price must be readable on a phone.'],
  ['menu-card', 'novd-gbp', 'Service menu card', 'design_creative', [5], 'medium', 'todo', 0, 120, ['content:poster'], 10],
  // Marketing and social
  ['ads-week', 'visn-ads', 'Weekly ads report: both branches', 'performance_marketing', [9], 'high', 'todo', 0, 90, [], 8],
  ['ads-set', 'novd-camp', 'Campaign setup sheet for approval', 'performance_marketing', [9], 'medium', 'in_review', 1, 90, [], 8],
  ['soc-plan', 'luma-social', 'Next month content plan', 'social_media', [10], 'high', 'in_progress', 0, 180, [], 2],
  ['soc-reply', 'frsh-launch', 'Reply to comments and messages', 'social_media', [10], 'medium', 'todo', -1, 45, [], 2],
  // Project management and operations
  ['pm-status', 'luma-web', 'Weekly client status note', 'operations', [17], 'high', 'todo', 0, 45, [], 2],
  ['pm-plan', 'frsh-app', 'Launch plan and dates with the client', 'operations', [17], 'high', 'in_progress', 2, 120, [], 2],
  ['pm-risk', 'brpt-portal', 'Follow up on hospital IT review', 'operations', [17], 'critical', 'todo', -3, 30, [], 2],
  ['int-assets', 'grnt-site', 'Collect project photos from the client', 'operations', [21], 'medium', 'in_progress', 0, 90, [], 17],
  ['int-sheet', 'grnt-site', 'Name and sort the project photos', 'operations', [21], 'low', 'todo', 3, 60, [], 17, undefined, 'int-assets'],
  ['int-notes', 'luma-web', 'Write up the review call notes', 'operations', [21], 'medium', 'in_review', -1, 45, [], 17],
  // Meetings appear in the calendar as timed tasks; IGT OS reads other appointments from Google Calendar
  ['meet-1', 'luma-web', 'Meeting: website review with the clinic', 'operations', [17, 11], 'medium', 'todo', 1, 45, ['meeting@11:00'], 2],
  ['meet-2', 'visn-ads', 'Meeting: monthly ads review', 'operations', [8, 9], 'medium', 'todo', 2, 45, ['meeting@15:30'], 2],
  ['meet-3', 'grnt-site', 'Meeting: discovery workshop', 'operations', [14, 17], 'medium', 'todo', 4, 90, ['meeting@10:30'], 14],
  // Sales
  ['sal-prop', 'client:GRNT', 'Proposal: social media add-on', 'strategy', [14], 'high', 'in_progress', 0, 180, [], 2],
  ['sal-call', 'client:ZENA', 'Follow-up call: yearly plan', 'strategy', [14], 'medium', 'todo', -1, 30, [], 2],
  ['sal-deck', 'client:MRDN', 'Case study slides for the renewal talk', 'strategy', [14], 'medium', 'todo', 5, 150, [], 2],
  // The agency's own work
  ['hr-join', 'client:INTL', 'Joining checklist for the new designer', 'operations', [18], 'high', 'in_progress', 0, 90, [], 2],
  ['hr-leave', 'client:INTL', 'Review pending leave requests', 'operations', [18], 'medium', 'todo', 0, 30, [], 2],
  ['hr-policy', 'client:INTL', 'Update the attendance guide', 'operations', [18], 'low', 'todo', 9, 120, [], 2],
  ['fin-due', 'client:INTL', 'Follow up on overdue invoices', 'operations', [19], 'critical', 'todo', 0, 60, [], 1],
  ['fin-close', 'client:INTL', 'Month-end invoice check', 'operations', [19], 'high', 'in_progress', 3, 180, [], 1],
  ['adm-access', 'client:INTL', 'Quarterly access review', 'operations', [20], 'high', 'todo', 1, 90, [], 1],
];
const TEAMS: [string, [number, string][]][] = [
  ['LUMA', [[2, 'account_owner'], [10, 'social_media'], [11, 'development'], [12, 'development'], [5, 'creative'], [7, 'editing']]], ['VISN', [[17, 'account_owner'], [8, 'performance_marketing'], [9, 'performance_marketing'], [11, 'development'], [12, 'development']]],
  ['IRON', [[3, 'account_owner'], [10, 'social_media'], [7, 'editing'], [8, 'performance_marketing'], [9, 'performance_marketing'], [5, 'creative']]], ['BRPT', [[3, 'account_owner'], [6, 'editing'], [7, 'editing'], [13, 'development']]],
  ['LEXA', [[15, 'account_owner'], [9, 'performance_marketing'], [12, 'development']]], ['MRDN', [[3, 'account_owner'], [10, 'social_media'], [6, 'editing'], [5, 'creative']]], ['GRNT', [[17, 'account_owner'], [21, 'operations']]],
  ['NOVD', [[17, 'account_owner'], [10, 'social_media'], [9, 'performance_marketing'], [5, 'creative']]], ['FRSH', [[17, 'account_owner'], [10, 'social_media'], [11, 'development'], [7, 'editing']]], ['ZENA', [[15, 'account_owner'], [10, 'social_media'], [5, 'creative'], [7, 'editing']]],
];

export async function seedAppData(db: PoolClient, { uid, U, day, tag }: DemoTools, workflows: Record<string, [string, string][]>, contacts: Map<string, string>, projectInfo: Map<string, { client: string; lead: number; target: number }>) {
  const ins = async (table: string, row: Record<string, any>, raw: Record<string, string> = {}) => {
    const cols = Object.keys(row), rawCols = Object.keys(raw);
    await db.query(`INSERT INTO public.${table} (${[...cols, ...rawCols].map(c => `"${c}"`).join(', ')}) VALUES (${[...cols.map((_, i) => `$${i + 1}`), ...rawCols.map(c => raw[c])].join(', ')}) ON CONFLICT DO NOTHING`, cols.map(c => row[c]));
  };
  const cid = (code: string) => uid(`client:${code}`), pid = (key: string) => uid(`project:${key}`), bid = (code: string, name: string) => uid(`branch:${code}:${name}`);

  // The Social Media Manager opens the content plan through the same admin-granted page access a real employee would get.
  await ins('page_access', { id: uid('page:10:/social'), user_id: U(10), page_path: '/social', granted_by: U(20) });

  // The agency's own work needs a client record; "paused" keeps it out of client counts.
  await ins('clients', { id: cid('INTL'), name: 'Demo Agency (internal work)', short_code: 'INTL', category: 'other', monthly_retainer_inr: 0, contract_status: 'paused', color_hex: '#64748B', notes: `${tag} The fictional agency's own work.` });
  for (const [code, list] of Object.entries(BRANCHES)) for (const [name, city, contact] of list) {
    await ins('client_branches', { id: bid(code, name), client_id: cid(code), name, city, address: `${tag} 1 ${name} Road, ${city}`, contact_name: contact, created_by: U(2) });
  }
  for (const [code, people] of TEAMS) for (const [n, fn] of people) await ins('client_assignments', { id: uid(`assign:${code}:${n}`), client_id: cid(code), user_id: U(n), function: fn, assigned_by: U(2) });

  for (const [key, code, name, lead, start, target, desc, repo] of NEW_PROJECTS) {
    projectInfo.set(key, { client: code, lead, target });
    await ins('projects', { id: pid(key), client_id: cid(code), name, description: `${tag} ${desc}`, status: 'active', lead_id: U(lead), repo_url: repo, created_by: U(3) }, { start_date: day(start), target_date: day(target) });
    await ins('project_events', { id: uid(`pevent:${key}`), project_id: pid(key), event_type: 'created', note: `${tag} Project created`, actor_id: U(3) });
  }
  for (const [key, flow, at, branch, revisions] of FLOW) {
    const p = projectInfo.get(key)!, stages = workflows[flow];
    await db.query('UPDATE public.projects SET workflow = COALESCE(workflow, $2), branch_id = COALESCE(branch_id, $3) WHERE id = $1', [pid(key), flow, branch ? bid(p.client, branch) : null]);
    for (let i = 1; i <= stages.length; i++) {
      const [name, kind] = stages[i - 1], done = at === 0 || i < at, blocked = key === 'brpt-portal' && i === at;
      const due = at === 0 ? p.target - (stages.length - i) * 6 : i < at ? -(at - i) * 7 : Math.round(((i - at + 0.5) * Math.max(p.target, 6)) / (stages.length - at + 0.5));
      await ins('project_stages', {
        id: uid(`stage:${key}:${i}`), project_id: pid(key), position: i, name, kind, owner_id: U(p.lead), status: done ? 'done' : blocked ? 'blocked' : i === at ? 'active' : 'pending', blocked_reason: blocked ? 'Hospital IT security review is not finished' : null,
        revisions: i === at ? revisions : 0, approved_by_client: done && kind === 'client_approval' ? contacts.get(p.client) : null, completed_by: done ? U(p.lead) : null,
      }, { due_date: day(due), completed_at: done ? `(${day(due)}::timestamptz + interval '15 hours')` : 'NULL' });
      if (done && at !== 0) await ins('project_events', { id: uid(`sevent:${key}:${i}`), project_id: pid(key), event_type: 'stage', actor_id: U(p.lead), note: `${name} ${kind === 'work' || kind === 'release' ? 'finished' : 'approved'}${kind === 'client_approval' ? ` by ${contacts.get(p.client)} (client)` : ''}` }, { created_at: `(${day(due)}::timestamptz + interval '15 hours')` });
    }
  }

  const clientOf = (ref: string) => (ref.startsWith('client:') ? ref.slice(7) : projectInfo.get(ref)!.client);
  let i = 0;
  for (const [key, ref, title, category, who, priority, status, due, minutes, tags, creator, parent, waits, note] of WORK) {
    i++;
    const id = uid(`work:${key}`), code = clientOf(ref), flow = FLOW.find(f => f[0] === ref), at = tags.find(t => t.startsWith('meeting@'))?.slice(8);
    await ins('tasks', {
      id, title, description: `${tag} ${title}`, client_id: cid(code), project_id: ref.startsWith('client:') ? null : pid(ref), branch_id: flow?.[3] ? bid(code, flow[3]) : null, category, assigned_to: who.map(U), created_by: U(creator), priority, status,
      time_estimate_minutes: minutes, tags: tags.map(t => t.split('@')[0]), display_code: `DEMO-W${String(i).padStart(2, '0')}`, parent_task_id: parent ? uid(`work:${parent}`) : null, dependencies: waits ? [uid(`work:${waits}`)] : [], deadline_time: at ?? null,
    }, { deadline_date: day(due), created_at: `(now() - interval '${6 + (i % 7)} days')`, completed_at: status === 'done' ? `(${day(due)}::timestamptz + interval '16 hours')` : 'NULL' });
    const audit = (n: number, actor: string, action: string, meta: string, days: number) => db.query(
      `INSERT INTO public.audit_log (id, actor_id, actor_name, action, entity, entity_ref, entity_id, client_name, meta, created_at)
       SELECT $1, u.id, u.name, $3, 'Task', $4, $5, (SELECT name FROM public.clients WHERE id = $6), $7, now() - make_interval(days => $8) FROM public.users u WHERE u.id = $2 ON CONFLICT DO NOTHING`, [uid(`waudit:${key}:${n}`), actor, action, title, id, cid(code), meta, days]);
    await audit(1, U(creator), 'task_create', `Priority: ${priority}`, 6);
    if (!['todo', 'cancelled'].includes(status)) {
      await audit(2, U(who[0]), 'task_status_change', 'todo → in_progress', 3);
      const mins = Math.round(minutes * (status === 'in_progress' || status === 'blocked' ? 0.4 : 0.9));
      await ins('time_logs', { id: uid(`wtime:${key}`), task_id: id, user_id: U(who[0]), duration_minutes: mins, note: `${tag} logged work` }, { started_at: `(${day(-1 - (i % 3))}::timestamptz + interval '10 hours')`, ended_at: `(${day(-1 - (i % 3))}::timestamptz + interval '10 hours' + interval '${mins} minutes')` });
    }
    if (['in_review', 'rework', 'done'].includes(status)) await audit(3, U(who[0]), 'task_status_change', 'in_progress → in_review', 2);
    if (status === 'rework') await audit(4, U(creator), 'task_status_change', 'in_review → rework', 1);
    if (status === 'done') await audit(4, U(creator), 'task_status_change', 'in_review → done', 1);
    if (status === 'blocked') await audit(3, U(who[0]), 'task_status_change', 'in_progress → blocked', 1);
    if (note) await ins('task_comments', { id: uid(`wnote:${key}`), task_id: id, user_id: status === 'blocked' ? U(who[0]) : U(creator), content: note });
    if (!['done', 'cancelled'].includes(status) && !who.includes(creator)) await ins('notifications', { id: uid(`wnotif:${key}`), user_id: U(who[0]), actor_id: U(creator), type: status === 'rework' ? 'status_change' : 'assignment', task_id: id, message: status === 'rework' ? `Corrections requested on "${title}"` : `You have been assigned a new task: ${title}`, read: i % 3 === 0 });
  }
  await ins('blockers', { id: uid('blocker:web-block'), task_id: uid('work:web-block'), client_id: cid('LUMA'), title: 'Connect enquiry form to clinic email', reason: `${tag} The clinic has not confirmed the mailbox address`, blocking_party: 'client', severity: 'high', owner_id: U(12), escalation_owner_id: U(17), next_action: 'Ask again on the review call', created_by: U(12) }, { expected_resolution: day(2) });
  const CHANGES: [string, string, string, string, string, string][] = [
    ['visn-app', 'Show the branch address in the confirmation', 'new_feature', 'medium', 'pending', 'none'], ['visn-app', 'Reminder one day before the eye test', 'new_feature', 'high', 'accepted', 'next'],
    ['frsh-app', 'Bigger text on the tracking page', 'design_change', 'medium', 'pending', 'none'], ['luma-tour', 'Add the new reception area to the video', 'content_change', 'low', 'deferred', 'later'],
  ];
  for (const [n, [proj, title, cls, prio, decision, bucket]] of CHANGES.entries()) {
    const p = projectInfo.get(proj)!, decided = decision !== 'pending';
    await ins('change_requests', { id: uid(`crx:${n}`), client_id: cid(p.client), project_id: pid(proj), title, description: `${tag} ${title}`, source: 'meeting', requested_by: contacts.get(p.client), classification: cls, priority: prio, decision, roadmap_bucket: bucket, decided_by: decided ? U(2) : null, created_by: U(p.lead) }, { decided_at: decided ? 'now()' : 'NULL' });
  }

  // Waiting for the CEO or an administrator
  await ins('task_approvals', { id: uid('appr:1'), task_id: uid('work:poster-fix'), approval_type: 'time_log', requested_by: U(5), approver_id: U(1), message: 'Worked on the train, no timer', minutes: 40 });
  await ins('task_approvals', { id: uid('appr:2'), task_id: uid('work:int-notes'), approval_type: 'self_assignment', requested_by: U(21), approver_id: U(1), message: 'Self-assigned task' });
  await ins('task_approvals', { id: uid('appr:3'), task_id: uid('work:web-rel'), approval_type: 'time_log', requested_by: U(12), approver_id: U(1), message: 'Release evening', minutes: 60, status: 'approved', decided_by: U(1) }, { decided_at: 'now()' });

  const LOOPS: [string, string, string, string, number, number, string, boolean][] = [
    ['Daily: check ad spend and leads', 'VISN', 'performance_marketing', 'high', 9, 8, 'daily', true], ['Backup and uptime check', 'LUMA', 'web_development', 'medium', 12, 11, 'every_15_days', true],
    ['Monthly client report', 'LUMA', 'operations', 'high', 17, 2, 'monthly', true], ['Weekly story set (paused)', 'ZENA', 'social_media', 'low', 10, 2, 'every_15_days', false],
  ];
  for (const [title, code, category, priority, who, creator, frequency, active] of LOOPS) await ins('loop_task_templates', { id: uid(`loop:${title}`), title, description: `${tag} Recurring demo task`, client_id: cid(code), category, priority, assigned_to: [U(who)], created_by: U(creator), frequency, is_active: active }, { starts_on: day(0) });

  await seedContent(db, ins, { uid, U, day, tag });

  // GitHub activity as it would look when connected. The organisation "demo-igt" is fictional and every text says demo.
  await ins('github_installations', { id: uid('gh:inst'), github_org: 'demo-igt (demo data)', installed_by: U(11) });
  const REPOS: [string, string, string, string][] = [['demo-repo-1', 'demo-igt/lumina-web', 'LUMA', 'luma-web'], ['demo-repo-2', 'demo-igt/eyetest-app', 'VISN', 'visn-app']];
  for (const [id, name, code, proj] of REPOS) await ins('github_repos', { id, installation_id: uid('gh:inst'), repo_name: name, client_id: cid(code), project_id: pid(proj), is_tracked: true });
  const COMMITS: [string, number, string, number, number][] = [
    ['demo-repo-2', 12, 'Add time-slot list', 180, 22], ['demo-repo-2', 13, 'Guard against double confirmation', 34, 6], ['demo-repo-2', 12, 'Branch picker layout', 96, 12], ['demo-repo-1', 12, 'Compress hero images', 12, 40],
    ['demo-repo-1', 13, 'Validate enquiry form', 58, 9], ['demo-repo-1', 11, 'Release 2.3 notes', 21, 0], ['demo-repo-2', 11, 'Set up staging build', 47, 3], ['demo-repo-1', 12, 'Fix footer on small phones', 9, 7],
  ];
  for (const [n, [repo, who, message, add, del]] of COMMITS.entries()) await ins('github_commits', { id: uid(`gh:c${n}`), repo_id: repo, sha: uid(`gh:sha${n}`).replace(/-/g, ''), author_github_username: `demo-dev-${who}`, author_user_id: U(who), message: `[demo] ${message}`, additions: add, deletions: del, files_changed: 1 + (n % 5) }, { committed_at: `(now() - interval '${n * 17 + 2} hours')` });
  const PRS: [string, number, string, number, string, number][] = [['demo-repo-2', 14, 'Time-slot list and confirmation', 12, 'open', 1], ['demo-repo-2', 13, 'Stop double confirmation', 13, 'open', 2], ['demo-repo-2', 11, 'Branch picker', 12, 'merged', 4], ['demo-repo-1', 32, 'Release 2.3', 12, 'merged', 6]];
  for (const [repo, num, title, who, status, ago] of PRS) await ins('github_pull_requests', { id: uid(`gh:pr${repo}${num}`), repo_id: repo, pr_number: num, title: `[demo] ${title}`, author_user_id: U(who), status, additions: 120, deletions: 18, commits_count: 3 }, { opened_at: `(now() - interval '${ago + 1} days')`, merged_at: status === 'merged' ? `(now() - interval '${ago} days')` : 'NULL', closed_at: status === 'merged' ? `(now() - interval '${ago} days')` : 'NULL' });


  await seedHr(db, ins, { uid, U, day, tag });
  await seedOwnership(db, ins, { uid, U, day, tag });
  await seedApprovals(db, ins, { uid, U, day, tag });
  await seedKnowledge(db, ins, { uid, U, day, tag });
  await seedAds(db, ins, { uid, U, day, tag });
  await seedSales(db, ins, { uid, U, day, tag });
  await seedFinance(db, ins, { uid, U, day, tag });
}
