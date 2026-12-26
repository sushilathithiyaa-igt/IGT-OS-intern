// M4: who may see and change what, checked against the API directly (never through the screens), plus the task, recurring, branch,
// stage and approval rules. Needs a running backend in local demo mode + DATABASE_URL of its *_local database.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000';
if (/railway|prod/i.test(API)) throw new Error('Refusing to run against a non-local API');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL (local test db) is required');
const ORIGIN = { Origin: process.env.FRONTEND_ORIGIN || 'http://localhost:3000' };
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (sql, p) => pool.query(sql, p).then(r => r.rows);
const cookies = {};
async function as(id) {
  if (cookies[id]) return cookies[id];
  const res = await fetch(`${API}/api/demo/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ accountId: id }) });
  assert.equal(res.status, 200, `demo login ${id}: ${await res.clone().text()}`);
  return (cookies[id] = res.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; '));
}
const call = async (id, method, path, body) => {
  const r = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', ...ORIGIN, Cookie: await as(id) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json, text };
};
const get = (id, path) => call(id, 'GET', path);
const CEO = 'demo-01', COO = 'demo-02', DESIGN_HEAD = 'demo-04', DESIGNER = 'demo-05', MARKETER = 'demo-09', DEV = 'demo-12', HR = 'demo-18', FINANCE = 'demo-19', ADMIN = 'demo-20', INTERN = 'demo-21';
const NOT_FINANCE = [COO, DESIGN_HEAD, DESIGNER, MARKETER, DEV, HR, INTERN];
const made = { tasks: [], projects: [], clients: [], templates: [] };
let client, other;
const newTask = async (who, body) => { const r = await call(who, 'POST', '/api/tasks', { title: 'ZZ access task', clientId: client, category: 'design_creative', ...body }); if (r.body?.id) made.tasks.push(r.body.id); return r; };
const move = (who, id, status, extra) => call(who, 'PUT', `/api/tasks/${id}`, { status, ...extra });

before(async () => {
  for (const [i, name] of [[0, 'ZZ Access One'], [1, 'ZZ Access Two']]) {
    const r = await q(`INSERT INTO public.clients (name, short_code, category, color_hex, contract_status, engagement_status, is_test_fixture, monthly_retainer_inr) VALUES ($1, $2, 'other', '#445566', 'active', 'Active Retainer', true, 987654) RETURNING id`, [`${name} ${process.pid}`, `Z${'AB'[i]}${String(process.pid % 100).padStart(2, '0')}`]);
    made.clients.push(r[0].id);
  }
  [client, other] = made.clients;
  await q(`INSERT INTO public.invoices (client_id, invoice_number, amount_inr, status, issue_date, due_date) VALUES ($1, $2, 987654, 'pending', CURRENT_DATE - 20, CURRENT_DATE - 5)`, [client, `ZZ-${process.pid}`]);
});
after(async () => {
  if (made.clients.length === 0) return pool.end();
  await q('DELETE FROM public.loop_task_templates WHERE id = ANY($1)', [made.templates]);
  await q('DELETE FROM public.notifications WHERE task_id = ANY($1)', [made.tasks]);
  await q('DELETE FROM public.tasks WHERE client_id = ANY($1)', [made.clients]);
  await q('DELETE FROM public.projects WHERE client_id = ANY($1)', [made.clients]);
  await q('DELETE FROM public.invoices WHERE client_id = ANY($1)', [made.clients]);
  await q('DELETE FROM public.clients WHERE id = ANY($1)', [made.clients]);
  await pool.end();
});

describe('money: CEO, administrators and the Finance department only', () => {
  test('invoices and company finance refuse everyone else, operations included', async () => {
    for (const p of [`/api/clients/${client}/invoices`, '/api/analytics/agency/invoices', '/api/analytics/agency/finance']) {
      for (const who of NOT_FINANCE) assert.equal((await get(who, p)).status, 403, `${who} ${p}`);
      for (const who of [CEO, ADMIN, FINANCE]) assert.equal((await get(who, p)).status, 200, `${who} ${p}`);
    }
  });
  test('no screen data carries the retainer or invoice amount to anyone else', async () => {
    for (const who of NOT_FINANCE) {
      for (const p of ['/api/clients', `/api/clients/${client}`, `/api/clients/${client}/overview`, '/api/command-center/attention', '/api/analytics/ceo', '/api/analytics/coo', '/api/analytics/sales', '/api/agency-metrics']) {
        const r = await get(who, p);
        assert.ok(!/987654|monthly_retainer|"revenue|amount_inr/i.test(r.status < 400 ? r.text : ''), `${who} ${p} leaked money`);
      }
    }
    assert.match((await get(FINANCE, `/api/clients/${client}/overview`)).text, /987654/);
    const f = (await get(FINANCE, `/api/clients/${client}/overview`)).body;
    assert.equal(f.tasks, undefined, 'finance gets billing, not the operational record'); assert.equal(f.contact, undefined);
  });
  test('writing a client cannot be used to read or set money without the right', async () => {
    assert.equal((await call(DESIGNER, 'POST', '/api/clients', { name: 'ZZ nope' })).status, 403);
    const r = await call(COO, 'PATCH', `/api/clients/${client}/engagement`, { engagementStatus: 'Active Retainer' });
    assert.ok(!/987654/.test(r.text));
  });
});

describe('people: own records, HR and leadership', () => {
  test('time logs, attendance and leave of others', async () => {
    const t = (await newTask(CEO, { assignedTo: [DESIGNER] })).body;
    await q(`INSERT INTO public.time_logs (task_id, user_id, started_at, ended_at, duration_minutes) VALUES ($1, $2, now() - interval '1 hour', now(), 60)`, [t.id, DESIGNER]);
    const seen = async who => (await get(who, '/api/time-logs')).body.some(l => (l.user_id || l.userId) === DESIGNER);
    assert.equal(await seen(DEV), false); assert.equal(await seen(HR), false);
    assert.equal(await seen(DESIGNER), true); assert.equal(await seen(DESIGN_HEAD), true, 'own department head'); assert.equal(await seen(COO), true);
    assert.equal((await get(DEV, '/api/leave-requests')).body.canSeeAll, false);
    assert.equal((await get(HR, '/api/leave-requests')).body.canSeeAll, true);
  });
  test('leave: validated, saved, decided by HR or leadership but never by the requester', async () => {
    const bad = await call(HR, 'POST', '/api/leave-requests', { type: 'casual', fromDate: '2030-02-10', toDate: '2030-02-01', reason: 'x' });
    assert.equal(bad.status, 400);
    assert.equal((await call(HR, 'POST', '/api/leave-requests', { type: 'casual', fromDate: '2030-02-10', toDate: '2030-02-11', reason: `ZZ ${process.pid}` })).status, 200);
    const [row] = await q('SELECT id FROM leave_requests WHERE reason = $1', [`ZZ ${process.pid}`]);
    try {
      await new Promise(r => setTimeout(r, 300)); // the notice is sent just after the answer
      assert.ok((await q(`SELECT 1 FROM public.notifications WHERE user_id = $1 AND actor_id = $2 AND message LIKE '%2030-02-10%'`, [COO, HR])).length, 'the manager is told');
      assert.equal((await call(HR, 'PATCH', `/api/leave-requests/${row.id}`, { status: 'approved' })).status, 403, 'own request');
      assert.equal((await call(DEV, 'PATCH', `/api/leave-requests/${row.id}`, { status: 'approved' })).status, 403);
      assert.equal((await call(CEO, 'PATCH', `/api/leave-requests/${row.id}`, { status: 'approved' })).status, 200);
    } finally { await q('DELETE FROM leave_requests WHERE id = $1', [row.id]); await q(`DELETE FROM public.notifications WHERE message LIKE '%2030-02-10%'`); }
  });
  test('the employee list gives no addresses or account state to colleagues, and nobody can raise their own role', async () => {
    const list = (await get(DEV, '/api/users')).body;
    assert.ok(list.filter(u => u.id !== DEV).every(u => !u.email && u.must_change_password === undefined));
    for (const who of [DEV, HR, FINANCE]) assert.ok([403, 404].includes((await call(who, 'PATCH', `/api/users/${who}`, { role: 'admin' })).status), who);
    assert.equal((await q('SELECT role FROM public.users WHERE id = $1', [DEV]))[0].role, 'team');
  });
});

describe('sign-in tells strangers nothing', () => {
  const login = (email, password) => fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email, password }) }).then(async r => [r.status, await r.text()]);
  test('unknown address and wrong password answer identically; the lookup route is gone', async () => {
    const [known] = await q(`SELECT email FROM public.users WHERE id = $1`, [INTERN]);
    const a = await login(`nobody-${process.pid}@example.invalid`, 'wrong-password'), b = await login(known.email, 'wrong-password');
    assert.deepEqual(a, b); assert.equal(a[0], 401);
    await q('UPDATE public.users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1', [INTERN]);
    assert.ok([401, 404].includes((await fetch(`${API}/api/auth/identify`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: known.email }) })).status));
  });
});

describe('tasks: scope and workflow', () => {
  test('an unrelated employee cannot read, change, comment on, time or attach to a task by its id', async () => {
    const t = (await newTask(CEO, { assignedTo: [DESIGNER] })).body;
    assert.ok(!(await get(DEV, '/api/tasks')).body.some(x => x.id === t.id));
    for (const [m, p, b] of [['PUT', '', { status: 'in_progress' }], ['POST', '/comments', { text: 'x' }], ['POST', '/timer/start'], ['GET', '/history'], ['POST', '/time', { minutes: 5 }], ['DELETE', '']]) {
      assert.ok([403, 404].includes((await call(DEV, m, `/api/tasks/${t.id}${p}`, b)).status), `${m} ${p}`);
    }
    assert.ok((await get(DESIGN_HEAD, '/api/tasks')).body.some(x => x.id === t.id), 'the department head sees it');
    assert.equal((await get(DEV, `/api/clients/${client}/overview`)).status, 404);
  });
  test('assign -> start -> submit -> corrections -> resubmit -> approve, with one identity and a full history', async () => {
    const t = (await newTask(COO, { assignedTo: [DESIGNER], deadline: '2030-05-31' })).body;
    assert.match(String(t.deadline), /^2030-05-31/, 'a date stays that date');
    assert.equal((await q('SELECT deadline_time FROM public.tasks WHERE id = $1', [t.id]))[0].deadline_time, null, 'no invented time');
    assert.equal((await move(DESIGNER, t.id, 'in_progress')).status, 200);
    assert.equal((await q('SELECT count(*)::int n FROM public.time_logs WHERE task_id = $1 AND ended_at IS NULL', [t.id]))[0].n, 1, 'starting runs one timer');
    assert.equal((await move(DESIGNER, t.id, 'done')).status, 403, 'cannot approve own work');
    assert.equal((await call(DESIGNER, 'PUT', `/api/tasks/${t.id}`, { deadline: '2031-01-01' })).status, 403, 'cannot move own deadline');
    assert.equal((await move(DESIGNER, t.id, 'in_review', { note: 'first draft' })).status, 200);
    assert.equal((await move(DESIGNER, t.id, 'rework', { note: 'x' })).status, 403);
    assert.equal((await move(DESIGN_HEAD, t.id, 'rework')).status, 400, 'corrections need a reason');
    assert.equal((await move(DESIGN_HEAD, t.id, 'rework', { note: 'Logo is too small' })).status, 200);
    const mine = (await get(DESIGNER, '/api/tasks')).body.find(x => x.id === t.id);
    assert.equal(mine.status, 'rework'); assert.match(JSON.stringify(mine.reviewComments), /Logo is too small/);
    assert.equal((await move(DESIGNER, t.id, 'in_progress')).status, 200); assert.equal((await move(DESIGNER, t.id, 'in_review')).status, 200);
    assert.equal((await move(COO, t.id, 'done')).status, 200);
    assert.equal((await move(DESIGNER, t.id, 'in_progress')).status, 403, 'only a manager reopens');
    const h = (await get(DESIGNER, `/api/tasks/${t.id}/history`)).body.map(e => e.meta).join('|');
    assert.match(h, /in_review → rework/); assert.match(h, /in_review → done/);
    assert.equal((await q('SELECT count(*)::int n FROM public.time_logs WHERE task_id = $1 AND ended_at IS NULL', [t.id]))[0].n, 0, 'no timer left running');
  });
  test('employees finish what they gave themselves; a manual time claim waits for approval and is added once', async () => {
    const t = (await newTask(INTERN, { assignedTo: [INTERN], category: 'operations' }));
    if (t.status === 403) { // not on this client yet: give them a task there first, as a manager would
      await newTask(COO, { assignedTo: [INTERN], category: 'operations' });
    }
    const own = t.status === 201 ? t : await newTask(INTERN, { assignedTo: [INTERN], category: 'operations' });
    assert.equal(own.status, 201, own.text);
    assert.equal((await call(INTERN, 'POST', `/api/tasks/${own.body.id}/time`, { minutes: 45, note: 'offline' })).body.status, 'pending');
    const [a] = await q(`SELECT id FROM public.task_approvals WHERE task_id = $1 AND approval_type = 'time_log'`, [own.body.id]);
    const decide = who => call(who, 'POST', `/api/tasks/approvals/${a.id}/decision`, { status: 'approved' });
    assert.equal((await decide(INTERN)).status, 403); assert.equal((await decide(CEO)).status, 200); assert.equal((await decide(CEO)).status, 409, 'once only');
    assert.equal((await q('SELECT COALESCE(sum(duration_minutes), 0)::int n FROM public.time_logs WHERE task_id = $1', [own.body.id]))[0].n, 45);
    assert.equal((await move(INTERN, own.body.id, 'done')).status, 200);
  });
  test('parents and dependencies stay within the client and cannot loop', async () => {
    const a = (await newTask(CEO, {})).body, b = (await newTask(CEO, { parentId: a.id, dependencies: [a.id] })).body, c = (await newTask(CEO, { clientId: other })).body;
    const put = (id, x) => call(CEO, 'PUT', `/api/tasks/${id}`, x);
    assert.equal((await put(a.id, { parentId: b.id })).status, 400); assert.equal((await put(a.id, { dependencies: [b.id] })).status, 400);
    assert.equal((await put(a.id, { parentId: a.id })).status, 400); assert.equal((await put(a.id, { parentId: c.id })).status, 400, 'other client');
  });
});

describe('recurring tasks keep their day', () => {
  const at = async (start, freq, today) => (await q(`SELECT public.loop_latest_occurrence($1::date, $2, $3::date)::text d`, [start, freq, today]))[0].d;
  test('monthly on 29, 30 and 31 falls on the last day of short months and returns to its day', async () => {
    assert.equal(await at('2027-01-31', 'monthly', '2027-02-28'), '2027-02-28'); assert.equal(await at('2027-01-31', 'monthly', '2027-03-30'), '2027-02-28');
    assert.equal(await at('2027-01-31', 'monthly', '2027-03-31'), '2027-03-31'); assert.equal(await at('2027-01-31', 'monthly', '2027-04-30'), '2027-04-30');
    assert.equal(await at('2027-01-30', 'monthly', '2027-03-30'), '2027-03-30'); assert.equal(await at('2028-01-29', 'monthly', '2028-02-29'), '2028-02-29');
    assert.equal(await at('2027-01-29', 'monthly', '2027-02-28'), '2027-02-28'); assert.equal(await at('2027-12-31', 'monthly', '2028-01-31'), '2028-01-31');
  });
  test('15-day and daily schedules do not drift; nothing before the start', async () => {
    assert.equal(await at('2027-01-01', 'every_15_days', '2027-01-30'), '2027-01-16'); assert.equal(await at('2027-01-01', 'every_15_days', '2027-01-31'), '2027-01-31');
    assert.equal(await at('2027-01-01', 'daily', '2027-03-01'), '2027-03-01'); assert.equal(await at('2027-01-10', 'daily', '2027-01-09'), null);
  });
  test('one task per occurrence however often it runs; paused days are not made up', async () => {
    const r = await call(COO, 'POST', '/api/loop-tasks', { title: 'ZZ loop', clientId: client, category: 'design_creative', assignedTo: [DESIGNER], frequency: 'daily' });
    assert.equal(r.status, 201, r.text); const id = r.body.id ?? r.body.template?.id; made.templates.push(id);
    const n = async () => (await q('SELECT count(*)::int n FROM public.tasks WHERE title = $1 AND client_id = $2', ['ZZ loop', client]))[0].n;
    assert.equal(await n(), 1);
    await Promise.all(Array.from({ length: 5 }, () => get(COO, '/api/loop-tasks'))); await Promise.all(Array.from({ length: 5 }, () => get(DESIGNER, '/api/tasks')));
    assert.equal(await n(), 1, 'no duplicates');
    assert.equal((await call(COO, 'PATCH', `/api/loop-tasks/${id}`, { isActive: false })).status, 200);
    await q('UPDATE public.loop_task_templates SET starts_on = starts_on - 10, last_generated_date = last_generated_date - 10 WHERE id = $1', [id]);
    await get(COO, '/api/loop-tasks'); await get(DESIGNER, '/api/tasks'); assert.equal(await n(), 1, 'paused');
    assert.equal((await call(DEV, 'PATCH', `/api/loop-tasks/${id}`, { isActive: true })).status >= 403, true);
  });
});

describe('branches, project stages and client 360', () => {
  test('a branch belongs to one client and is refused on another client\'s work', async () => {
    const b = await call(COO, 'POST', `/api/clients/${client}/branches`, { name: 'North', city: 'Demo City' }); assert.equal(b.status, 201, b.text);
    assert.equal((await call(COO, 'POST', `/api/clients/${client}/branches`, { name: 'north' })).status, 409);
    assert.equal((await call(DESIGNER, 'POST', `/api/clients/${client}/branches`, { name: 'South' })).status, 403);
    assert.equal((await newTask(CEO, { clientId: other, branchId: b.body.id })).status, 400);
    const t = await newTask(CEO, { branchId: b.body.id }); assert.equal(t.status, 201, t.text); assert.equal(t.body.branchId, b.body.id);
    await assert.rejects(q('UPDATE public.tasks SET client_id = $1 WHERE id = $2', [other, t.body.id]), 'the database refuses it too');
    const o = (await get(COO, `/api/clients/${client}/overview`)).body;
    assert.ok(o.branches.some(x => x.name === 'North')); assert.equal(o.tasks.find(x => x.id === t.body.id).branch_id, b.body.id); assert.equal(o.billing, undefined);
    assert.ok(!(await get(COO, `/api/clients/${other}/overview`)).body.branches.length);
  });
  test('website: stages run in order, corrections go back, the client\'s name is recorded, launch comes last', async () => {
    const base = { clientId: client, name: 'ZZ site', workflow: 'website' };
    assert.equal((await call(COO, 'POST', '/api/projects', base)).status, 400, 'needs a lead and a date');
    const p = await call(COO, 'POST', '/api/projects', { ...base, leadId: 'demo-11', targetDate: '2030-06-30' }); assert.equal(p.status, 201, p.text);
    const id = p.body.id, st = async () => (await get(COO, `/api/projects/${id}`)).body.stages;
    const act = async (who, name, action, x = {}) => call(who, 'PATCH', `/api/projects/${id}/stages/${(await st()).find(s => s.name === name).id}`, { action, ...x });
    assert.equal((await st()).length, 7);
    assert.equal((await act(COO, 'Approved launch', 'complete')).status, 409, 'cannot launch early');
    assert.equal((await act(DEV, 'Requirements', 'complete')).status, 404, 'not on the project');
    assert.equal((await act(COO, 'Requirements', 'complete')).status, 200); assert.equal((await act('demo-11', 'Design', 'complete')).status, 200);
    assert.equal((await act('demo-11', 'Client approval of design', 'approve')).status, 400, 'needs the client\'s name');
    assert.equal((await act('demo-11', 'Client approval of design', 'request_changes', { note: 'Warmer colours' })).status, 200);
    assert.deepEqual((await st()).slice(1, 3).map(s => [s.status, s.revisions]), [['active', 0], ['pending', 1]]);
    assert.equal((await act('demo-11', 'Design', 'complete')).status, 200);
    assert.equal((await act('demo-11', 'Client approval of design', 'approve', { approvedByClient: 'Demo Contact' })).status, 200);
    assert.equal((await act('demo-11', 'Development', 'block')).status, 400); assert.equal((await act('demo-11', 'Development', 'block', { note: 'Waiting for hosting' })).status, 200);
    assert.equal((await act('demo-11', 'Development', 'complete')).status, 409, 'blocked'); assert.equal((await act('demo-11', 'Development', 'unblock')).status, 200);
    const patch = s => call(COO, 'PATCH', `/api/projects/${id}`, { status: s });
    assert.equal((await patch('completed')).status, 409, 'stages still open');
    for (const [n, a, x] of [['Development', 'complete'], ['QA', 'approve'], ['Client UAT', 'approve', { approvedByClient: 'Demo Contact' }], ['Approved launch', 'complete']]) assert.equal((await act(COO, n, a, x)).status, 200, n);
    assert.equal((await call(COO, 'POST', `/api/projects/${id}/archive`)).status, 409); assert.equal((await patch('completed')).status, 200);
    assert.equal((await call(COO, 'POST', `/api/projects/${id}/archive`)).status, 200);
    assert.ok(!(await get(COO, '/api/projects')).body.some(x => x.id === id)); assert.ok((await get(COO, '/api/projects?includeArchived=true')).body.some(x => x.id === id));
  });
});
