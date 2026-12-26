// M6A: client owners and backups, contact plans, leave cover, the access register, offboarding, and who may do or see what. Uses its own temporary people and clients.
// The clients are fixtures, so they are never counted as real ones. Needs DATABASE_URL (same local test DB as the API).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000';
if (!process.env.DATABASE_URL || /railway|prod/i.test(API)) throw new Error('A local API and DATABASE_URL (local test db) are required');
const ORIGIN = { Origin: process.env.WEB_URL || 'http://localhost:3000' };
pg.types.setTypeParser(1082, v => v);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL }), q = (sql, p) => pool.query(sql, p).then(r => r.rows);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), add = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const CODE = Array.from(crypto.randomBytes(2), b => String.fromCharCode(65 + b % 26)).join(''), TAG = `ow${process.pid}`, PW = `T!${crypto.randomBytes(12).toString('hex')}a`, sessions = {};
const PEOPLE = { boss: ['admin', 'bd'], boss2: ['admin', 'bd'], ops: ['ops', 'operations'], hr: ['team', 'hr'], ann: ['team', 'design'], bob: ['team', 'design'], cat: ['team', 'video'], dan: ['team', 'video'], fin: ['team', 'finance'], view: ['viewer', 'design'] };
const U = Object.fromEntries(Object.keys(PEOPLE).map(k => [k, `${TAG}-${k}`])), C = {};
const call = async (who, method, path, body) => {
  const r = await fetch(`${API}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...ORIGIN, Cookie: sessions[who] }, body: body ? JSON.stringify(body) : undefined }), text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; } return { status: r.status, body: json, text };
};
const get = (w, p) => call(w, 'GET', p), post = (w, p, b = {}) => call(w, 'POST', p, b), put = (w, p, b) => call(w, 'PUT', p, b);
const ok = (r, code = 200) => { assert.equal(r.status, code, r.text.slice(0, 300)); return r.body; };
const owners = (who, c, primaryId, backupId, more = {}) => put(who, `/ownership/clients/${C[c]}/owners`, { primaryId: primaryId && U[primaryId], backupId: backupId && U[backupId], reason: 'test', ...more });
const view = (who, c) => get(who, `/ownership/clients/${C[c]}`);
const leave = async (who, from, to, status = 'approved') => (await q(`INSERT INTO public.leave_requests (user_id, user_name, type, from_date, to_date, reason, status) VALUES ($1::varchar, $2, 'casual', $3, $4, $5, $6) RETURNING id`, [U[who], who, from, to, TAG, status]))[0].id;
const heard = async (who, text) => (await q('SELECT 1 FROM public.notifications WHERE user_id = $1 AND message ILIKE $2', [U[who], `%${text}%`])).length > 0;
const audited = async (action, id) => (await q('SELECT meta FROM public.audit_log WHERE action = $1 AND entity_id = $2', [action, id])).length;
const settle = () => new Promise(r => setTimeout(r, 150));

before(async () => {
  const bcrypt = (await import('bcrypt')).default, hash = await bcrypt.hash(PW, 6);
  for (const [k, [role, dep]] of Object.entries(PEOPLE)) await q(`INSERT INTO public.users (id, name, email, role, department, password_hash, must_change_password, is_active, account_status) VALUES ($1, $2, $3, $4, $5, $6, false, true, 'active')`, [U[k], `Zz ${k} ${TAG}`, `${U[k]}@test.local`, role, dep, hash]);
  for (const k of ['a', 'b', 'c', 'd', 'e']) C[k] = (await q(`INSERT INTO public.clients (name, short_code, category, contract_status, engagement_status, is_test_fixture) VALUES ($1, $2, 'other', 'active', 'Active Retainer', true) RETURNING id`, [`Zz client ${k} ${TAG}`, `Z${k.toUpperCase()}${CODE}`]))[0].id;
  for (const k of Object.keys(PEOPLE)) {
    const r = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: `${U[k]}@test.local`, password: PW }) });
    assert.equal(r.status, 200, await r.clone().text()); sessions[k] = r.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; ');
  }
});
after(async () => {
  const ids = Object.values(U), clients = Object.values(C);
  await q('DELETE FROM public.offboardings WHERE user_id = ANY($1)', [ids]);
  await q('DELETE FROM public.access_accounts WHERE created_by = ANY($1)', [ids]);
  await q('DELETE FROM public.leave_requests WHERE user_id = ANY($1)', [ids]);
  await q('DELETE FROM public.tasks WHERE title LIKE $1', [`${TAG}%`]);
  await q('DELETE FROM public.audit_log WHERE actor_id = ANY($1) OR entity_id = ANY($1) OR entity_id = ANY($2)', [ids, clients]);
  await q('DELETE FROM public.notifications WHERE user_id = ANY($1) OR actor_id = ANY($1)', [ids]);
  await q('DELETE FROM public.projects WHERE name LIKE $1', [`${TAG}%`]);
  await q('DELETE FROM public.clients WHERE id = ANY($1)', [clients]);
  await q('DELETE FROM public.users WHERE id = ANY($1)', [ids]);
  await pool.end();
});

describe('client owners', () => {
  test('a client without a confirmed owner says so, and an old unconfirmed entry is only a suggestion', async () => {
    await q(`INSERT INTO public.client_assignments (client_id, user_id, function) VALUES ($1, $2, 'account_owner')`, [C.a, U.ann]);
    const v = ok(await view('boss', 'a'));
    assert.deepEqual([v.primary, v.backup, v.gaps], [null, null, ['owner', 'backup']]);
    assert.deepEqual(v.suggested.map(s => s.id), [U.ann]);
  });
  test('only leadership sets owners; the pair must be two different, active people', async () => {
    for (const w of ['ops', 'hr', 'ann', 'fin', 'view']) assert.equal((await owners(w, 'a', 'ann', 'bob')).status, 403, w);
    assert.equal((await owners('boss', 'a', 'ann', 'ann')).status, 400);
    assert.equal((await owners('boss', 'a', null, 'bob')).status, 400);
    assert.equal((await owners('boss', 'a', 'view', 'bob')).status, 400, 'a view-only account cannot be responsible');
    assert.equal((await owners('boss', 'a', 'ann', 'bob', { from: add(today, 1) })).status, 400, 'no future owner');
    await q('UPDATE public.users SET is_active = false WHERE id = $1', [U.dan]);
    assert.equal((await owners('boss', 'a', 'dan', 'bob')).status, 400); await q('UPDATE public.users SET is_active = true WHERE id = $1', [U.dan]);
    assert.equal((await put('boss', '/ownership/clients/not-an-id/owners', { primaryId: U.ann })).status, 404);
  });
  test('confirming, changing with a reason, and the history', async () => {
    ok(await owners('boss', 'a', 'ann', 'bob', { from: add(today, -10) })); await settle();
    let v = ok(await view('ann', 'a')); assert.deepEqual([v.primary.id, v.backup.id, v.gaps, v.suggested], [U.ann, U.bob, [], []]);
    assert.ok(await heard('ann', 'now the owner') && await heard('bob', 'now the backup owner'));
    assert.equal((await owners('boss', 'a', 'cat', 'bob', { reason: '' })).status, 400, 'a change needs a reason');
    assert.equal((await owners('boss', 'a', 'cat', 'bob', { from: add(today, -20) })).status, 400, 'not before the current owner began');
    ok(await owners('boss', 'a', 'cat', 'bob', { reason: 'New team' }));
    v = ok(await view('boss', 'a')); assert.equal(v.primary.id, U.cat);
    const old = v.history.find(h => h.function === 'account_owner' && h.to); assert.deepEqual([old.from, old.to, old.endReason], [add(today, -10), today, 'New team']);
    assert.ok(await audited('client_owner_set', C.a) >= 2);
  });
  test('two people changing it at once: one wins, the other is told; the database allows one owner only', async () => {
    const expected = { primaryId: U.cat, backupId: U.bob }, r = await Promise.all([owners('boss', 'a', 'ann', 'bob', { expected }), owners('boss2', 'a', 'dan', 'bob', { expected })]);
    assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
    await assert.rejects(q(`INSERT INTO public.client_assignments (client_id, user_id, function, confirmed_at) VALUES ($1, $2, 'account_owner', now())`, [C.a, U.fin]), /uq_client_accountable/);
    ok(await owners('boss', 'a', 'ann', 'bob'));
  });
  test('the owner is kept out of the plain team list, so history cannot be skipped', async () => {
    const list = ok(await get('boss', `/clients/${C.a}/assignments`)), row = list.find(a => a.function === 'account_owner');
    assert.equal((await call('boss', 'DELETE', `/clients/${C.a}/assignments/${row.id}`)).status, 409);
    assert.equal((await post('boss', `/clients/${C.a}/assignments`, { userId: U.cat, function: 'backup_owner' })).status, 400);
  });
  test('an owner who has left counts as missing', async () => {
    ok(await owners('boss', 'b', 'dan', 'bob')); await q(`INSERT INTO public.employee_records (user_id, exit_date) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET exit_date = $2`, [U.dan, add(today, -1)]);
    assert.deepEqual(ok(await view('boss', 'b')).gaps, ['owner']);
    await q('UPDATE public.employee_records SET exit_date = $2 WHERE user_id = $1', [U.dan, today]); assert.deepEqual(ok(await view('boss', 'b')).gaps, [], 'the last day itself still counts');
    await q('DELETE FROM public.employee_records WHERE user_id = $1', [U.dan]);
  });
  test('people outside the client see nothing; the overall list is for leadership and operations', async () => {
    assert.equal((await view('fin', 'a')).status, 404); assert.equal((await view('cat', 'b')).status, 404);
    for (const w of ['ann', 'hr', 'fin', 'view']) assert.equal((await get(w, '/ownership')).status, 403, w);
    assert.ok(ok(await get('ops', '/ownership')).clients.some(c => c.id === C.a));
  });
  test('new projects and larger targets wait for an owner unless the urgency is written down; smaller targets never wait', async () => {
    const free = (await q(`SELECT c.id FROM public.clients c WHERE c.archived_at IS NULL AND NOT COALESCE(c.is_test_fixture, false) AND c.engagement_status = 'Active Project' AND NOT EXISTS (SELECT 1 FROM public.client_assignments a WHERE a.client_id = c.id AND a.confirmed_at IS NOT NULL AND a.ended_at IS NULL) ORDER BY c.name DESC LIMIT 1`))[0];
    assert.ok(free, 'an active client without an owner'); const body = { name: `${TAG} project`, clientId: free.id };
    const no = await post('ops', '/projects', body); assert.equal(no.status, 409); assert.equal(no.body.ownerNeeded, true);
    assert.equal((await post('ops', '/projects', { ...body, ownerReason: 'password: hunter22' })).status, 400);
    const p = ok(await post('ops', '/projects', { ...body, ownerReason: 'Site is down' }), 201); await settle();
    assert.match((await q(`SELECT meta FROM public.audit_log WHERE action = 'project_created' AND entity_id = $1`, [p.id]))[0].meta.toString(), /Site is down/);
    const target = { clientId: free.id, month: today.slice(0, 7), contentType: 'story', repeats: false };
    assert.equal((await put('ops', '/content/targets', { ...target, quantity: 3 })).status, 409); assert.equal((await put('ops', '/content/targets', { ...target, quantity: 0 })).status, 200);
    await q(`DELETE FROM public.client_deliverables WHERE client_id = $1 AND content_type = 'story' AND quantity_per_month = 0`, [free.id]);
  });
});

describe('contact plan', () => {
  test('the owner, the backup and operations keep it; two edits at once do not overwrite each other', async () => {
    const plan = (who, b) => put(who, `/ownership/clients/${C.a}/plan`, { frequency: 'weekly', channel: 'call', lastContactOn: today, nextReviewOn: add(today, 30), version: 0, ...b });
    assert.equal((await plan('fin')).status, 404);
    await q(`INSERT INTO public.client_assignments (client_id, user_id, function) VALUES ($1, $2, 'editing')`, [C.a, U.dan]); assert.equal((await plan('dan')).status, 403, 'a team member may read, not change');
    assert.equal((await plan('ann', { lastContactOn: add(today, 1) })).status, 400); assert.equal((await plan('ann', { frequency: 'hourly' })).status, 400); assert.equal((await plan('ann', { note: 'login code 482913' })).status, 400);
    const r = await Promise.all([plan('ann'), plan('bob')]); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
    ok(await plan('ops', { version: 1, frequency: 'monthly' })); assert.equal((await plan('ann', { version: 1 })).status, 409);
    assert.equal(ok(await view('dan', 'a')).plan.frequency, 'monthly');
  });
});

describe('leave cover', () => {
  let id, cover; const from = add(today, 5), to = add(today, 7);
  test('approved full-day leave of the owner needs cover; waiting and half-day leave does not', async () => {
    await leave('ann', from, to, 'pending'); assert.equal(ok(await view('ops', 'a')).cover.length, 0);
    await q(`INSERT INTO public.leave_requests (user_id, user_name, type, from_date, to_date, day_part, status) VALUES ($1, 'x', 'casual', $2, $2, 'first_half', 'approved')`, [U.ann, add(today, 2)]); assert.equal(ok(await view('ops', 'a')).cover.length, 0);
    await q(`DELETE FROM public.leave_requests WHERE user_id = $1`, [U.ann]); id = await leave('ann', from, to);
    await q(`INSERT INTO public.tasks (title, client_id, category, status, priority, assigned_to, deadline_date, created_by) VALUES ($1, $2, 'operations', 'todo', 'medium', ARRAY[$3::varchar], $4, $5)`, [`${TAG} due`, C.a, U.ann, from, U.ops]);
    const n = ok(await view('ops', 'a')).cover; assert.equal(n.length, 1); assert.equal(n[0].settled, false); assert.deepEqual(n[0].work.map(w => w.title), [`${TAG} due`]); assert.equal(/casual/.test(JSON.stringify(n)), false, 'the kind of leave stays with HR');
  });
  test('operations or the owner asks; not the person away, nobody else who is away, no secrets', async () => {
    const ask = (w, userId, m = {}) => post(w, '/ownership/cover', { clientId: C.a, leaveId: id, userId, ...m });
    assert.equal((await ask('dan', U.cat)).status, 403); assert.equal((await ask('ops', U.ann)).status, 400); assert.equal((await ask('ops', U.cat, { note: 'Password = letmein99' })).status, 400);
    const other = await leave('cat', to, to); assert.equal((await ask('ops', U.cat)).status, 409, 'away on the last day'); await q('DELETE FROM public.leave_requests WHERE id = $1', [other]);
    cover = ok(await ask('ann', U.cat, { note: 'Watch the launch' }), 201).id; assert.equal((await ask('ops', U.cat)).status, 409); assert.equal((await ask('ops', U.bob)).status, 409, 'a second request must name the one it replaces');
    await settle(); assert.ok(await heard('cat', 'Please confirm'));
  });
  test('asking gives no access; only the person asked answers; accepting opens the client until the leave ends', async () => {
    assert.equal((await view('cat', 'a')).status, 404); assert.equal(ok(await get('cat', '/ownership/mine')).cover[0].id, cover);
    for (const w of ['ops', 'boss', 'bob']) assert.equal((await post(w, `/ownership/cover/${cover}/answer`, { accept: true })).status, 404, w);
    ok(await post('cat', `/ownership/cover/${cover}/answer`, { accept: true })); assert.equal((await post('cat', `/ownership/cover/${cover}/answer`, { accept: false, note: 'x' })).status, 409);
    const v = ok(await view('cat', 'a')); assert.equal(v.cover[0].settled, true); assert.equal(v.cover[0].work.length, 1); assert.equal(v.rights.setOwners, false);
    assert.deepEqual((await q('SELECT assigned_to FROM public.tasks WHERE title = $1', [`${TAG} due`]))[0].assigned_to, [U.ann], 'the task keeps its owner');
    ok(await call('cat', 'PATCH', `/ownership/cover/${cover}/steps`, { index: 0, done: true })); assert.equal((await call('cat', 'PATCH', `/ownership/cover/${cover}/steps`, { index: 99, done: true })).status, 404); assert.equal((await call('dan', 'PATCH', `/ownership/cover/${cover}/steps`, { index: 0, done: false })).status, 404);
    await q('UPDATE public.client_cover SET from_date = $2, to_date = $2 WHERE id = $1', [cover, add(today, -1)]); assert.equal((await view('cat', 'a')).status, 404, 'access ends with the cover'); await q('UPDATE public.client_cover SET from_date = $2, to_date = $3 WHERE id = $1', [cover, from, to]);
  });
  test('declining needs a reason and leaves the client uncovered; replacing withdraws the first request', async () => {
    const c2 = ok(await post('ops', '/ownership/cover', { clientId: C.a, leaveId: id, userId: U.bob, replaces: cover }), 201).id;
    assert.equal((await view('cat', 'a')).status, 404); assert.equal((await post('bob', `/ownership/cover/${c2}/answer`, { accept: false })).status, 400); ok(await post('bob', `/ownership/cover/${c2}/answer`, { accept: false, note: 'Full week' }));
    const n = ok(await view('ops', 'a')).cover[0]; assert.deepEqual([n.settled, n.cover.status, n.cover.answerNote], [false, 'declined', 'Full week']);
    ok(await post('ops', '/ownership/cover', { clientId: C.a, leaveId: id, userId: U.cat }), 201);
  });
  test('approving leave through the leave page tells operations; cancelling it withdraws the cover', async () => {
    await q(`UPDATE public.leave_requests SET status = 'pending' WHERE id = $1`, [id]); await q(`DELETE FROM public.notifications WHERE user_id = $1`, [U.ops]);
    ok(await call('hr', 'PATCH', `/leave-requests/${id}`, { status: 'approved' })); await settle(); assert.ok(await heard('ops', 'Leave cover is needed'));
    ok(await post('hr', `/leave-requests/${id}/cancel`, { reason: 'Trip off' })); await settle(); assert.ok(await heard('cat', 'no longer need to cover'));
    const v = ok(await view('ops', 'a')); assert.equal(v.cover.length, 0); assert.ok(v.pastCover.some(p => p.endedReason === 'The leave was cancelled'));
  });
});

describe('access register', () => {
  let a; const make = (who, b = {}) => post(who, '/access-register', { clientId: C.a, platform: 'google_ads', label: `${TAG} ads`, owner: { name: 'Client contact', party: 'client' }, ...b });
  test('leadership and operations only; the platform, client and person are checked', async () => {
    for (const w of ['ann', 'hr', 'fin', 'view']) { assert.equal((await get(w, '/access-register')).status, 403, w); assert.equal((await make(w)).status, 403, w); }
    assert.equal((await make('ops', { platform: 'bank' })).status, 400); assert.equal((await make('ops', { clientId: '00000000-0000-0000-0000-000000000000' })).status, 400); assert.equal((await make('ops', { label: ' ' })).status, 400);
    a = ok(await make('ops', { identifier: '123-456-7890', vaultReference: 'Vault: client ads' }), 201); assert.deepEqual(a.risks.map(r => r.key).sort(), ['never_checked', 'no_admin', 'no_billing']);
  });
  test('no field accepts a password, key or code', async () => {
    const fake = 'x'.repeat(4), bad = ['Password: hunter22', 'pwd=abc123', 'OTP is 482913', 'recovery code: 8842-1123', `sk_live_${fake}${fake}12`, `AKIA${'ABCD'.repeat(4)}`, `ghp_${'a1B2'.repeat(6)}`, 'https://user:pass1@host.example', 'https://x.example/?token=abcdef123', `-----BEGIN ${'PRIVATE'} KEY-----`, 'aB3dE5gH7jK9mN1pQ3'];
    for (const text of bad) for (const f of ['label', 'identifier', 'note', 'vaultReference']) assert.equal((await make('ops', { [f]: text })).status, 400, `${f}: ${text.slice(0, 12)}`);
    assert.equal((await make('ops', { owner: { name: 'Password: hunter22' } })).status, 400); assert.equal((await post('ops', `/access-register/${a.id}/grants`, { name: 'pin 4821', level: 'admin' })).status, 400);
    assert.equal((await post('ops', `/access-register/${a.id}/verify`, { evidence: 'token=abcd1234', nextReviewOn: add(today, 9), version: a.version })).status, 400);
    for (const fine of ['act_1234567890', 'https://drive.google.com/drive/folders/1aB2cD3eF4gH5iJ6kL7mN8oP9qR0', 'G-ABCD12345', 'Ask the client to add a second administrator', 'name.surname@client.example']) { const r = ok(await make('ops', { note: fine }), 201); await q('DELETE FROM public.access_accounts WHERE id = $1', [r.id]); }
    assert.equal((await q(`SELECT count(*)::int AS n FROM public.audit_log WHERE actor_id = $1 AND meta::text ~* 'hunter22|abcd1234'`, [U.ops]))[0].n, 0);
  });
  test('people, risks and checks', async () => {
    ok(await post('ops', `/access-register/${a.id}/grants`, { userId: U.dan, level: 'admin' }), 201); assert.equal((await post('ops', `/access-register/${a.id}/grants`, { userId: U.dan, level: 'admin' })).status, 409);
    a = ok(await post('ops', `/access-register/${a.id}/grants`, { name: 'Client contact', level: 'viewer' }), 201); assert.ok(a.risks.some(r => r.key === 'sole_admin'));
    a = ok(await post('ops', `/access-register/${a.id}/grants`, { name: 'client contact', level: 'admin' }), 201); assert.equal(a.grants.length, 2, 'the level changes, no second entry'); assert.ok(!a.risks.some(r => r.key === 'sole_admin'));
    assert.equal((await post('ops', `/access-register/${a.id}/verify`, { evidence: 'Looked', nextReviewOn: today, version: a.version })).status, 400);
    a = ok(await post('ops', `/access-register/${a.id}/verify`, { evidence: 'Compared the list', nextReviewOn: add(today, 30), version: a.version })); assert.deepEqual([a.lastVerifiedOn, a.risks.map(r => r.key)], [today, ['no_billing']]);
    await q('UPDATE public.access_accounts SET next_review_on = $2 WHERE id = $1', [a.id, add(today, -1)]); assert.ok(ok(await get('ops', '/access-register')).accounts.find(x => x.id === a.id).risks.some(r => r.key === 'check_due'));
    await q(`UPDATE public.users SET is_active = false WHERE id = $1`, [U.dan]); const keys = ok(await get('ops', '/access-register')).accounts.find(x => x.id === a.id).risks.map(r => r.key); assert.ok(keys.includes('gone') && keys.includes('sole_admin'), 'somebody who left is no administrator'); await q(`UPDATE public.users SET is_active = true WHERE id = $1`, [U.dan]);
  });
  test('two edits at once: one is refused', async () => {
    const edit = label => call('ops', 'PATCH', `/access-register/${a.id}`, { clientId: C.a, platform: 'google_ads', label, owner: { name: 'Client contact', party: 'client' }, version: a.version }), r = await Promise.all([edit(`${TAG} one`), edit(`${TAG} two`)]);
    assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); a = r.find(x => x.status === 200).body;
  });
  test('the owner sees what exists, a member sees only their own access, others nothing', async () => {
    const o = ok(await get('ann', `/access-register/client/${C.a}`)); assert.equal(o.view, 'owner'); assert.ok(o.accounts[0].risks); for (const k of ['identifier', 'vaultReference', 'note', 'evidence', 'grants', 'billing']) assert.equal(k in o.accounts[0], false, k);
    const d = ok(await get('dan', `/access-register/client/${C.a}`)); assert.equal(d.view, 'own'); assert.equal(d.accounts[0].level, 'admin'); assert.equal('risks' in d.accounts[0], false);
    assert.equal((await get('fin', `/access-register/client/${C.a}`)).status, 404); assert.equal(ok(await get('dan', '/access-register/mine')).length, 1); assert.deepEqual(ok(await get('ann', '/access-register/mine')), []);
  });
  test('removing needs evidence, and an account with people on it cannot be closed', async () => {
    const g = a.grants.find(x => x.userId === U.dan), close = () => call('ops', 'PATCH', `/access-register/${a.id}`, { clientId: C.a, platform: 'google_ads', label: a.label, status: 'closed', version: a.version });
    assert.equal((await close()).status, 409); assert.equal((await post('ops', `/access-register/${a.id}/grants/${g.id}/remove`)).status, 400); assert.equal((await post('ann', `/access-register/${a.id}/grants/${g.id}/remove`, { evidence: 'x' })).status, 403);
    for (const x of a.grants) ok(await post('ops', `/access-register/${a.id}/grants/${x.id}/remove`, { evidence: 'Gone from the people list' }));
    assert.equal((await post('ops', `/access-register/${a.id}/grants/${g.id}/remove`, { evidence: 'again' })).status, 404); assert.equal(ok(await close()).status, 'closed'); await settle(); assert.equal(await audited('access_removed', a.id), 2);
  });
  test('a demo account and real staff never see each other’s accounts', async () => {
    const r = ok(await make('ops', { label: `${TAG} group` }), 201); await q(`UPDATE public.access_accounts SET demo_group = 'fixture' WHERE id = $1`, [r.id]);
    assert.ok(!ok(await get('boss', '/access-register')).accounts.some(x => x.id === r.id)); assert.equal((await post('boss', `/access-register/${r.id}/verify`, { evidence: 'x', nextReviewOn: add(today, 9), version: 1 })).status, 404);
  });
});

describe('offboarding', () => {
  const url = (k = 'dan', rest = '') => `/offboarding/${U[k]}${rest}`, items = r => Object.fromEntries(r.items.map(i => [i.key, i])); let account;
  before(async () => {
    ok(await owners('boss', 'b', 'ann', 'bob')); // an earlier test made dan the owner of b
    ok(await owners('boss', 'c', 'dan', 'bob')); ok(await owners('boss', 'd', 'ann', 'dan'));
    await q(`INSERT INTO public.tasks (title, client_id, category, status, priority, assigned_to, created_by) VALUES ($1, $2, 'operations', 'todo', 'medium', ARRAY[$3::varchar], $4)`, [`${TAG} open`, C.c, U.dan, U.ops]);
    account = ok(await post('ops', '/access-register', { clientId: C.c, platform: 'domain', label: `${TAG} domain`, owner: { userId: U.dan, party: 'agency' }, billing: { name: 'Client', party: 'client' } }), 201); account = ok(await post('ops', `/access-register/${account.id}/grants`, { userId: U.dan, level: 'admin' }), 201);
  });
  test('HR or leadership starts it, never for themselves, and employment cannot simply be set to "left"', async () => {
    for (const w of ['ops', 'ann', 'fin', 'view']) assert.equal((await post(w, url(), { lastDay: today })).status, 403, w);
    assert.equal((await post('hr', url('hr'), { lastDay: today })).status, 403); assert.equal((await post('hr', url('boss'), { lastDay: today })).status, 403, 'an administrator only by an administrator'); assert.equal((await post('hr', url(), { lastDay: 'soon' })).status, 400);
    assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.dan}`, { employmentStatus: 'exited', exitDate: today })).status, 409);
    const r = await Promise.all([post('hr', url(), { lastDay: today }), post('boss', url(), { lastDay: today })]); assert.deepEqual(r.map(x => x.status).sort(), [201, 409]); await settle(); assert.ok(await heard('ops', 'leaves on'));
    assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.dan}`, { employmentStatus: 'confirmed', exitDate: null })).status, 409, 'an open offboarding cannot be edited away');
  });
  test('it lists what is really open; HR sees counts of client work, operations not HR’s steps, employees nothing', async () => {
    const b = items(ok(await get('boss', url()))); assert.deepEqual(['clients', 'tasks', 'access', 'steps', 'account'].map(k => b[k].open), [2, 1, 2, 1, 1]);
    const h = items(ok(await get('hr', url()))); assert.equal(h.tasks.open, 1); assert.equal(h.tasks.rows, null); assert.equal(h.access.rows, null); assert.equal(h.steps.rows.length, 1);
    const o = items(ok(await get('ops', url()))); assert.equal(o.tasks.rows.length, 1); assert.equal(o.steps.rows, null);
    for (const w of ['dan', 'ann', 'fin', 'view']) assert.equal((await get(w, url())).status, 403, w);
  });
  test('it cannot be verified or closed while anything critical is open', async () => {
    const v = await post('hr', url('dan', '/verify'), { note: 'fine' }); assert.equal(v.status, 409); assert.ok(v.body.open.includes('access')); assert.equal((await post('boss', url('dan', '/close'))).status, 409);
    await assert.rejects(q(`UPDATE public.offboardings SET status = 'closed' WHERE user_id = $1`, [U.dan]), /closed_after_two_people/);
  });
  test('closing the sign-in is immediate and does not wait for the checklist', async () => {
    ok(await post('boss', `/users/${U.dan}/disable`, { reason: 'test' })); assert.equal((await get('dan', '/users/me')).status, 401);
    assert.equal(items(ok(await get('boss', url()))).account.open, 0); assert.equal((await post('hr', url('dan', '/verify'), { note: 'x' })).status, 409);
  });
  test('a client moves only when the new person accepts', async () => {
    const hand = (w, c, fn, to) => post(w, url('dan', '/handover'), { clientId: C[c], function: fn, successorId: U[to] });
    assert.equal((await hand('hr', 'c', 'account_owner', 'cat')).status, 403); assert.equal((await hand('boss', 'c', 'account_owner', 'dan')).status, 400); assert.equal((await hand('boss', 'd', 'backup_owner', 'ann')).status, 409, 'already the owner'); assert.equal((await hand('boss', 'a', 'account_owner', 'cat')).status, 409, 'not theirs');
    ok(await hand('boss', 'c', 'account_owner', 'cat'), 201); let h = ok(await get('cat', '/ownership/mine')).handovers[0]; assert.equal((await post('bob', `/offboarding/handover/${h.id}/answer`, { accept: true })).status, 404);
    assert.equal((await post('cat', `/offboarding/handover/${h.id}/answer`, { accept: false })).status, 400); ok(await post('cat', `/offboarding/handover/${h.id}/answer`, { accept: false, note: 'Too much' })); assert.equal(ok(await view('boss', 'c')).primary.id, U.dan);
    ok(await hand('boss', 'c', 'account_owner', 'bob'), 201); h = ok(await get('bob', '/ownership/mine')).handovers[0]; ok(await post('bob', `/offboarding/handover/${h.id}/answer`, { accept: true }));
    const v = ok(await view('boss', 'c')); assert.equal(v.primary.id, U.bob); assert.deepEqual(v.gaps, ['backup'], 'the backup became the owner, so a backup is needed');
    ok(await hand('boss', 'd', 'backup_owner', 'cat'), 201); h = ok(await get('cat', '/ownership/mine')).handovers[0]; ok(await post('cat', `/offboarding/handover/${h.id}/answer`, { accept: true })); assert.equal(items(ok(await get('boss', url()))).clients.open, 0);
  });
  test('accounts need a recorded removal and transfer; tasks a new owner; steps are HR’s', async () => {
    ok(await post('ops', `/access-register/${account.id}/grants/${account.grants[0].id}/remove`, { evidence: 'Not in the list any more' }));
    assert.equal((await post('ops', `/access-register/${account.id}/transfer`, { role: 'owner', to: { userId: U.dan }, evidence: 'x' })).status, 400, 'not to the person who left'); assert.equal((await post('ops', `/access-register/${account.id}/transfer`, { role: 'owner', to: { userId: U.ops } })).status, 400, 'evidence is needed');
    ok(await post('ops', `/access-register/${account.id}/transfer`, { role: 'owner', to: { userId: U.ops }, evidence: 'Registrar shows the new owner' }));
    await q(`UPDATE public.tasks SET assigned_to = ARRAY[$2::varchar] WHERE title = $1`, [`${TAG} open`, U.cat]);
    const step = items(ok(await get('hr', url()))).steps.rows[0]; assert.equal((await call('ops', 'PATCH', `/hr/checklist/${step.id}`, { done: true })).status, 403); assert.equal((await call('hr', 'DELETE', `/hr/checklist/${step.id}`)).status, 403, 'HR cannot delete a critical step'); ok(await call('hr', 'PATCH', `/hr/checklist/${step.id}`, { done: true }));
    assert.equal(ok(await get('boss', url())).critical, 0);
  });
  test('one person verifies, another administrator signs off, not before the last day; work that reappears blocks it again', async () => {
    assert.equal((await post('boss', url('dan', '/close'))).status, 409, 'not verified yet'); assert.equal((await post('hr', url('dan', '/verify'))).status, 400);
    ok(await post('boss', url('dan', '/verify'), { note: 'All moved' })); assert.equal((await post('boss', url('dan', '/close'))).status, 403, 'not the person who verified'); assert.equal((await post('hr', url('dan', '/close'))).status, 403);
    await q(`UPDATE public.tasks SET assigned_to = ARRAY[$2::varchar] WHERE title = $1`, [`${TAG} open`, U.dan]); assert.equal((await post('boss2', url('dan', '/close'))).status, 409); await q(`UPDATE public.tasks SET assigned_to = ARRAY[$2::varchar] WHERE title = $1`, [`${TAG} open`, U.cat]);
    await q('UPDATE public.offboardings SET last_day = $2 WHERE user_id = $1', [U.dan, add(today, 1)]); assert.equal((await post('boss2', url('dan', '/close'))).status, 409); await q('UPDATE public.offboardings SET last_day = $2 WHERE user_id = $1', [U.dan, today]);
    const r = await Promise.all([post('boss2', url('dan', '/close')), post('boss2', url('dan', '/close'))]); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
    assert.equal((await q('SELECT employment_status FROM public.employee_records WHERE user_id = $1', [U.dan]))[0].employment_status, 'exited'); await settle();
    for (const x of ['offboarding_started', 'handover_accepted', 'offboarding_verified', 'offboarding_closed']) assert.ok(await audited(x, U.dan), x);
  });
  test('stopping an offboarding puts the employment status back', async () => {
    await q(`INSERT INTO public.employee_records (user_id, employment_status) VALUES ($1, 'probation')`, [U.cat]); ok(await post('hr', url('cat'), { lastDay: add(today, 20) }), 201); assert.equal((await post('hr', url('cat', '/cancel'))).status, 400); ok(await post('hr', url('cat', '/cancel'), { reason: 'Stays' }));
    assert.deepEqual((await q('SELECT employment_status, exit_date FROM public.employee_records WHERE user_id = $1', [U.cat]))[0], { employment_status: 'probation', exit_date: null });
  });
});

test('the CEO queue carries the gaps, and test clients never appear in it', async () => {
  const r = ok(await get('boss', '/command-center/attention')), all = [...r.ceoQueue, ...r.operationsQueue]; assert.ok(all.some(i => i.kind === 'owner_needed' && i.route === 'ceo')); assert.equal(JSON.stringify(all.filter(i => /^owner|^cover/.test(i.id))).includes(TAG), false);
  assert.equal((await get('ann', '/command-center/attention')).status, 403);
});
