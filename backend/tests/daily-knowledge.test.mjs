// M7B: daily reports built from real records, and the knowledge base. Uses its own temporary people and client (fixtures). Needs DATABASE_URL (same local test DB as the API).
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
const CODE = Array.from(crypto.randomBytes(3), b => String.fromCharCode(65 + b % 26)).join(''), TAG = `dk${process.pid}`, PW = `T!${crypto.randomBytes(12).toString('hex')}a`, sessions = {}, GROUP = 'fixture';
const PEOPLE = { ceo: ['super_admin', 'bd'], boss: ['admin', 'bd'], ops: ['ops', 'operations'], hr: ['team', 'hr'], head: ['team', 'design', true], ann: ['team', 'design'], bob: ['team', 'video'], view: ['viewer', 'design'] };
const U = Object.fromEntries(Object.keys(PEOPLE).map(k => [k, `${TAG}-${k}`])); let client, startsOn;
const call = async (who, method, path, body) => {
  const form = body instanceof FormData, r = await fetch(`${API}/api${path}`, { method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...ORIGIN, ...(who ? { Cookie: sessions[who] } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined }), text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; } return { status: r.status, body: json, text };
};
const get = (w, p) => call(w, 'GET', p), post = (w, p, b = {}) => call(w, 'POST', p, b), put = (w, p, b) => call(w, 'PUT', p, b), patch = (w, p, b) => call(w, 'PATCH', p, b);
const ok = (r, code = 200) => { assert.equal(r.status, code, r.text.slice(0, 300)); return r.body; }, no = (r, code) => { assert.equal(r.status, code, r.text.slice(0, 300)); assert.ok(r.body.error, 'says why'); return r.body.error; };
const settle = () => new Promise(r => setTimeout(r, 150));
const told = async (who, text) => { await settle(); return (await q('SELECT 1 FROM public.notifications WHERE user_id = $1 AND message ILIKE $2', [U[who], `%${text}%`])).length; };
let n = 0;
/** Saving a reminder rule runs the reminders at once. */
const sweep = () => put('ceo', '/approvals/rules/document', { remindAfter: 24, escalateAfter: 48 });
const task = async (by, to, title = `${TAG} task ${++n}`, more = {}) => ok(await post(by, '/tasks', { title, clientId: client, category: 'design_creative', priority: 'medium', assignedTo: [U[to]], ...more }), 201).id;
const move = async (who, id, status, note) => ok(await put(who, `/tasks/${id}`, { status, note }));
const mine = async (who, day = today) => ok(await get(who, `/daily-reports/me?day=${day}`)), ids = l => l.map(x => x.id);

before(async () => {
  const bcrypt = (await import('bcrypt')).default, hash = await bcrypt.hash(PW, 6);
  for (const [k, [role, dep, head]] of Object.entries(PEOPLE)) await q(`INSERT INTO public.users (id, name, email, role, department, password_hash, must_change_password, is_active, account_status, is_head_of_department, demo_group) VALUES ($1, $2, $3, $4, $5, $6, false, true, 'active', $7, $8)`, [U[k], `${TAG} ${k}`, `${U[k]}@test.local`, role, dep, hash, !!head, GROUP]);
  client = (await q(`INSERT INTO public.clients (name, short_code, category, contract_status, engagement_status, is_test_fixture) VALUES ($1, $2, 'other', 'active', 'Active Retainer', true) RETURNING id`, [`${TAG} client`, CODE]))[0].id;
  for (const k of Object.keys(PEOPLE)) {
    const r = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: `${U[k]}@test.local`, password: PW }) });
    assert.equal(r.status, 200, await r.clone().text()); sessions[k] = r.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; ');
  }
  startsOn = (await q('SELECT starts_on FROM public.daily_report_settings'))[0].starts_on; await q('UPDATE public.daily_report_settings SET starts_on = $1', [add(today, -10)]);
});
after(async () => {
  const all = Object.values(U);
  await q('UPDATE public.daily_report_settings SET starts_on = $1', [startsOn]);
  await q('DELETE FROM public.knowledge_documents WHERE created_by = ANY($1)', [all]);
  await q('DELETE FROM public.leave_requests WHERE user_id = ANY($1)', [all]);
  await q('DELETE FROM public.tasks WHERE client_id = $1', [client]);
  await q('DELETE FROM public.audit_log WHERE actor_id = ANY($1) OR entity_id = ANY($1)', [all]);
  await q('DELETE FROM public.notifications WHERE user_id = ANY($1) OR actor_id = ANY($1)', [all]);
  await q('DELETE FROM public.clients WHERE id = $1', [client]);
  await q('DELETE FROM public.users WHERE id = ANY($1)', [all]);
  await pool.end();
});

describe('daily report', () => {
  test('an empty day says that nothing was recorded, not zero', async () => {
    const r = await mine('bob'); assert.equal(r.empty, true); assert.equal(r.facts.time, null); assert.equal(r.state, 'draft'); assert.equal(r.confirmed, null);
    assert.match(no(await post('bob', '/daily-reports/confirm', { day: today, digest: r.digest }), 400), /Nothing is recorded/);
  });
  test('it is built from the steps of the day: one line for each task, with who approved it and why it came back', async () => {
    const done = await task('ops', 'ann'), back = await task('ops', 'ann'), stuck = await task('ops', 'ann'), going = await task('ops', 'ann'), sent = await task('ops', 'ann'), next = await task('ops', 'ann', `${TAG} due soon`, { deadline: add(today, 1) });
    for (const t of [done, back, stuck, going, sent]) await move('ann', t, 'in_progress');
    for (const t of [done, back, sent]) await move('ann', t, 'in_review');
    await move('ops', done, 'done'); await move('ops', back, 'rework', 'Use the new logo'); await move('ann', stuck, 'blocked', 'Waiting for photos');
    const { facts: f, digest } = await mine('ann');
    assert.deepEqual(ids(f.finished), [done]); assert.equal(f.finished[0].by, `${TAG} ops`); assert.deepEqual(ids(f.submitted), [sent]); assert.deepEqual(ids(f.returned), [back]); assert.match(f.returned[0].reason, /new logo/);
    assert.deepEqual(ids(f.blocked), [stuck]); assert.match(f.blocked[0].reason, /photos/); assert.deepEqual(ids(f.started), [going]); assert.equal(f.finished[0].client, `${TAG} client`);
    assert.ok(ids(f.now.next).includes(next)); assert.deepEqual(ids(f.now.blocked), [stuck]); assert.ok(f.time, 'the timers of the tasks were recorded');
    assert.equal((await mine('ann')).digest, digest, 'opening it again gives the same report');
    const o = (await mine('ops')).facts; assert.deepEqual(new Map(o.reviewed.map(x => [x.id, x.what])), new Map([[done, 'Approved'], [back, 'Sent back']])); assert.equal(o.created.length, 6); assert.equal(o.finished.length, 0, 'the work of others is not claimed');
  });
  test('a promise to a client that was kept is part of the day', async () => {
    const k = ok(await post('ops', '/commitments', { clientId: client, title: `${TAG} promise`, ownerId: U.ops, dueOn: add(today, 2) }), 201), now = ok(await get('ops', `/commitments/${k.id}`));
    ok(await post('ops', `/commitments/${k.id}/complete`, { note: 'Sent by courier', version: now.version })); assert.deepEqual((await mine('ops')).facts.promises.map(x => [x.id, x.what]), [[k.id, 'Kept']]);
  });
  test('confirming stores one unchangeable version; sending it twice or at the same time stays one', async () => {
    const r = await mine('ann'), send = () => post('ann', '/daily-reports/confirm', { day: today, digest: r.digest, note: 'Photos come tomorrow' });
    assert.deepEqual((await Promise.all([send(), send(), send()])).map(x => x.status).sort(), [200, 200, 201]); ok(await send());
    const c = await mine('ann'); assert.equal(c.state, 'confirmed'); assert.equal(c.confirmed.version, 1); assert.equal(c.confirmed.note, 'Photos come tomorrow'); assert.equal(c.versions.length, 1);
    await assert.rejects(q('UPDATE public.daily_reports SET note = $2 WHERE user_id = $1', [U.ann, 'x']), /cannot be changed/);
    assert.equal((await q(`SELECT 1 FROM public.audit_log WHERE actor_id = $1 AND action = 'daily_report_confirmed'`, [U.ann])).length, 1);
    assert.match(no(await post('ann', '/daily-reports/confirm', { day: today, digest: r.digest, note: 'password: hunter22' }), 400), /password/);
  });
  test('something recorded afterwards is noticed; the old view is refused; the first version stays readable', async () => {
    const old = await mine('ann'), t = await task('ops', 'ann'); await move('ann', t, 'in_progress');
    const now = await mine('ann'); assert.equal(now.state, 'changed'); assert.equal(now.confirmed.facts.started.length, 1); assert.equal(now.facts.started.length, 2);
    no(await post('ann', '/daily-reports/confirm', { day: today, digest: old.digest, note: 'x' }), 409);
    ok(await post('ann', '/daily-reports/confirm', { day: today, digest: now.digest, note: 'One more task' }), 201);
    const c = await mine('ann'); assert.equal(c.state, 'confirmed'); assert.deepEqual(c.versions.map(v => v.version), [2, 1]); assert.equal(c.versions[1].note, 'Photos come tomorrow');
  });
  test('a past day: open work is not guessed, a worked day is missing, leave is not', async () => {
    const y = add(today, -1), d2 = add(today, -2), t = await task('ops', 'bob');
    await q(`INSERT INTO public.audit_log (actor_id, actor_name, action, entity, entity_ref, entity_id, meta, created_at) VALUES ($1, 'x', 'task_status_change', 'Task', 'x', $2, 'in_progress → in_review', ($3::date + time '23:50') AT TIME ZONE 'Asia/Kolkata')`, [U.bob, t, y]);
    const r = await mine('bob', y); assert.deepEqual(ids(r.facts.submitted), [t], '23:50 in India belongs to that day'); assert.equal(r.facts.now, null); assert.equal(r.state, 'missing');
    assert.equal((await mine('bob')).facts.submitted.length, 0);
    await q(`INSERT INTO public.leave_requests (user_id, user_name, type, from_date, to_date, reason, reporting_manager, status, day_part, days) VALUES ($1, 'x', 'casual', $2, $2, 'x', 'x', 'approved', 'full', 1)`, [U.bob, d2]);
    assert.ok(['away'].includes((await mine('bob', d2)).state), 'leave is never a missing report');
    assert.notEqual((await mine('bob', add(today, -3))).state, 'missing', 'a day without any record is not called missing');
    ok(await post('bob', '/daily-reports/confirm', { day: y, digest: r.digest }), 201);
    const old = await mine('bob', add(today, -9)); assert.equal(old.canConfirm, false); no(await post('bob', '/daily-reports/confirm', { day: add(today, -9), digest: old.digest, note: 'late' }), 409);
    no(await get('bob', `/daily-reports/me?day=${add(today, 1)}`), 400);
    const list = ok(await get('bob', '/daily-reports/mine')).days; assert.equal(list.length, 14); assert.equal(list[1].state, 'confirmed'); assert.equal(list[2].state, 'away');
  });
  test('who may read it: heads their department without leadership, operations everybody, HR and colleagues nobody', async () => {
    const people = async w => ok(await get(w, '/daily-reports/team')).people.map(p => p.person.id), head = await people('head'), ops = await people('ops');
    assert.ok(head.includes(U.ann) && !head.includes(U.bob) && !head.includes(U.view)); assert.ok(ops.includes(U.ann) && ops.includes(U.bob) && !ops.includes(U.ceo), 'the CEO is not asked for a report');
    for (const w of ['ann', 'hr', 'bob']) no(await get(w, '/daily-reports/team'), 403);
    ok(await get('head', `/daily-reports/${U.ann}`)); for (const [w, of] of [['head', 'bob'], ['ann', 'bob'], ['hr', 'ann'], ['bob', 'ann']]) no(await get(w, `/daily-reports/${U[of]}`), 404);
    for (const p of ['/daily-reports/me', '/daily-reports/team', '/knowledge']) { assert.equal((await get(null, p)).status, 401); if (p !== '/knowledge') no(await get('view', p), 403); }
    const real = (await q('SELECT id FROM public.users WHERE demo_group IS NULL AND is_active LIMIT 1'))[0]; if (real) { assert.ok(!ops.includes(real.id)); no(await get('ceo', `/daily-reports/${real.id}`), 404); }
    const d = ok(await get('ops', '/daily-reports/team')); assert.ok(d.digest.finished.some(x => x.people.includes(`${TAG} ann`))); assert.ok(d.digest.blocked.some(x => /photos/.test(x.reason))); assert.ok(d.people.every((p, i, a) => !i || a[i - 1].person.name.localeCompare(p.person.name) <= 0), 'by name, not by output'); assert.ok(!/retainer|invoice|salary/i.test(JSON.stringify(d)));
  });
  test('the reminder: leadership only, once, not for people who confirmed', async () => {
    const before = ok(await get('ceo', '/daily-reports/settings')); no(await put('ops', '/daily-reports/settings', { reminders: true, remindAt: null }), 403); no(await put('ceo', '/daily-reports/settings', { reminders: true, remindAt: '25:00' }), 400);
    const s = ok(await put('ceo', '/daily-reports/settings', { reminders: true, remindAt: '00:01' })); assert.equal(s.effective, '00:01');
    await q(`INSERT INTO public.audit_log (actor_id, actor_name, action, entity, entity_ref, entity_id, meta) SELECT $1::varchar, 'x', 'task_status_change', 'Task', 'x', id::text, 'todo → in_progress' FROM public.tasks WHERE $1::varchar = ANY(assigned_to) LIMIT 1`, [U.bob]);
    const p = (await q(`SELECT value FROM public.hr_policies WHERE key = 'weekly_off'`))[0]?.value, h = (await q(`SELECT value FROM public.hr_policies WHERE key = 'holidays'`))[0]?.value ?? [], wd = new Date(today).getUTCDay(), off = p && (p.days.includes(wd) || (wd === 6 && p.saturdays.includes(Math.ceil(+today.slice(8) / 7)))) || h.some(x => x.date === today);
    ok(await sweep()); ok(await sweep());
    assert.equal(await told('bob', 'daily report is ready'), off ? 0 : 1); assert.equal(await told('ann', 'daily report is ready'), 0);
    ok(await put('ceo', '/daily-reports/settings', { reminders: before.reminders, remindAt: before.remindAt }));
  });
});

const DOC = (more = {}) => ({ title: `${TAG} doc ${++n}`, category: 'sop', department: null, audience: 'everyone', ownerId: U.head, reviewOn: add(today, 90), body: `# Steps\n\n- Read the brief ${TAG}zebra`, ...more });
const doc = async (who, id) => ok(await get(who, `/knowledge/${id}`)), rev = d => d.versions[0].rev;
const write = async (who, more) => ok(await post(who, '/knowledge', DOC(more)), 201).id;
const submit = async (who, id) => ok(await post(who, `/knowledge/${id}/submit`, { rev: rev(await doc(who, id)) }));
const inbox = async (who, id) => ok(await get(who, '/approvals')).items.find(i => i.kind === 'document' && i.id === id);
const decide = (who, i, action, note) => post(who, `/approvals/document/${i.id}/decision`, { action, version: i.version, note });
const publish = async (writer, by, more) => { const id = await write(writer, more); await submit(writer, id); ok(await decide(by, await inbox(by, id), 'approve')); return id; };
const listed = async (who, text = '') => ids(ok(await get(who, `/knowledge?q=${encodeURIComponent(text)}`)).documents);

describe('knowledge base', () => {
  test('a draft is only for its writer and reviewers; it needs an owner and a review day; the approvals inbox publishes it', async () => {
    const id = await write('ann', { department: 'design', ownerId: null, reviewOn: null }), d = await doc('ann', id);
    assert.equal(d.openStatus, 'draft'); assert.equal(d.publishedVersion, null); no(await get('bob', `/knowledge/${id}`), 404); assert.ok(!(await listed('bob', `${TAG}zebra`)).includes(id));
    assert.match(no(await post('ann', `/knowledge/${id}/submit`, { rev: rev(d) }), 400), /owner/);
    ok(await patch('ann', `/knowledge/${id}/draft`, { ...DOC({ title: d.title, department: 'design' }), rev: rev(d) })); no(await patch('ann', `/knowledge/${id}/draft`, { ...DOC(), rev: rev(d) }), 409);
    await submit('ann', id); assert.equal((await inbox('head', id)).asked, true, 'the head of the department is asked'); assert.equal(await told('head', 'asks you to review a document'), 1);
    const own = await inbox('ann', id); assert.deepEqual(own.actions, []); no(await decide('ann', own, 'approve'), 403); assert.equal(await inbox('bob', id), undefined);
    no(await post('bob', `/knowledge/${id}/decision`, { action: 'approve', expectedVersion: 3 }), 404);
    const i = await inbox('head', id); no(await decide('head', i, 'corrections'), 400); ok(await decide('head', i, 'corrections', 'Add the sizes')); assert.equal((await inbox('ann', id)).returned, 'Add the sizes');
    await submit('ann', id); const again = await inbox('head', id), both = await Promise.all([decide('head', again, 'approve'), decide('ops', again, 'approve')]); assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
    const p = await doc('ann', id); assert.equal(p.publishedVersion, 1); assert.deepEqual(p.history.map(e => e.kind), ['drafted', 'edited', 'submitted', 'returned', 'submitted', 'published']); assert.equal(await told('ann', 'was published'), 1);
    assert.ok(ok(await get(both[0].status === 200 ? 'head' : 'ops', '/approvals/history?kind=document')).items.some(h => h.id === id && h.outcome === 'approved'));
    no(await get('bob', `/knowledge/${id}`), 404); assert.ok(!(await listed('bob', `${TAG}zebra`)).includes(id), 'another department does not find it'); assert.ok((await listed('ann', `${TAG}zebra brief`)).includes(id)); assert.ok(!(await listed('ann', `${TAG}zebra nothing`)).includes(id));
  });
  test('a new version replaces the old one only when it is published; published text cannot change', async () => {
    const id = await publish('head', 'ops', { body: `Old way ${TAG}` });
    no(await post('bob', `/knowledge/${id}/versions`, { body: 'New way' }), 400);
    const two = await Promise.all([post('bob', `/knowledge/${id}/versions`, { body: `New way ${TAG}`, changeNote: 'Shorter' }), post('ann', `/knowledge/${id}/versions`, { body: 'Other way', changeNote: 'Longer' })]); assert.deepEqual(two.map(r => r.status).sort(), [201, 409]);
    const writer = two[0].status === 201 ? 'bob' : 'ann', reader = writer === 'bob' ? 'ann' : 'bob', seen = await doc(reader, id);
    assert.equal(seen.versions.length, 1); assert.match(seen.versions[0].body, /Old way/); assert.equal(seen.openStatus, null, 'a reader is not told about a draft'); assert.deepEqual(seen.history, []);
    await submit(writer, id); ok(await decide('ops', await inbox('ops', id), 'approve'));
    const d = await doc('ops', id); assert.deepEqual(d.versions.map(v => [v.version, v.status]), [[2, 'published'], [1, 'superseded']]); assert.equal((await doc(reader, id)).versions.length, 1);
    await assert.rejects(q(`UPDATE public.knowledge_versions SET body = 'x' WHERE document_id = $1 AND status = 'published'`, [id]), /cannot be changed/);
    await assert.rejects(q(`UPDATE public.knowledge_versions SET status = 'published' WHERE document_id = $1 AND version = 1`, [id]), /cannot be changed/);
  });
  test('a company policy is published by leadership only, and nobody publishes their own text except the CEO', async () => {
    const id = await write('hr', { category: 'policy' }); await submit('hr', id); assert.equal(await inbox('ops', id), undefined); assert.equal((await inbox('ceo', id)).asked, true); no(await get('ops', `/knowledge/${id}`), 404);
    ok(await decide('boss', await inbox('boss', id), 'approve')); assert.equal((await doc('bob', id)).publishedVersion, 1);
    const b = await write('boss'); await submit('boss', b); no(await decide('boss', await inbox('boss', b), 'approve'), 403); await publish('ceo', 'ceo');
  });
  test('readers: audience, client and the viewer account; details of a published document need the right to publish', async () => {
    const lead = await publish('ceo', 'ceo', { audience: 'leadership' }), man = await publish('ops', 'ceo', { audience: 'managers' }), cl = await publish('ops', 'ceo', { category: 'client', clientId: client }), all = await publish('ops', 'ceo');
    const sees = async w => { const l = await listed(w, `${TAG}zebra`); return [lead, man, cl, all].map(x => l.includes(x)); };
    assert.deepEqual(await sees('ops'), [false, true, true, true]); assert.deepEqual(await sees('hr'), [false, false, false, true]); assert.deepEqual(await sees('ann'), [false, false, true, true], 'she works for this client'); assert.deepEqual(await sees('view'), [false, false, false, true]);
    no(await get('hr', `/knowledge/${cl}`), 404); no(await get('ops', `/knowledge/${lead}`), 404); no(await post('view', '/knowledge', DOC()), 403);
    no(await patch('ann', `/knowledge/${all}`, { ...DOC(), audience: 'everyone' }), 403); no(await patch('ops', `/knowledge/${all}`, { ...DOC(), ownerId: null }), 400);
    ok(await patch('ops', `/knowledge/${all}`, DOC({ title: `${TAG} renamed` }))); no(await post('ann', '/knowledge', DOC({ title: `${TAG} RENAMED` })), 409); no(await post('ann', '/knowledge', DOC({ department: 'video' })), 403); no(await post('hr', '/knowledge', DOC({ category: 'client', clientId: client })), 403);
    assert.match(no(await post('ann', '/knowledge', DOC({ body: 'Login password: Winter2026!' })), 400), /password/);
  });
  test('review day: the owner is told once and can confirm it; archiving hides it', async () => {
    const id = await publish('ops', 'ceo', { ownerId: U.ann }); await q('UPDATE public.knowledge_documents SET review_on = $2 WHERE id = $1', [id, add(today, -1)]);
    assert.equal((await doc('ann', id)).reviewLate, true); ok(await sweep()); ok(await sweep()); assert.equal(await told('ann', 'is still correct'), 1);
    no(await post('bob', `/knowledge/${id}/reviewed`, { reviewOn: add(today, 90) }), 403); no(await post('ann', `/knowledge/${id}/reviewed`, { reviewOn: today }), 400); assert.equal(ok(await post('ann', `/knowledge/${id}/reviewed`, { reviewOn: add(today, 90) })).reviewLate, false);
    no(await post('ann', `/knowledge/${id}/archive`, { note: 'x' }), 403); no(await post('ops', `/knowledge/${id}/archive`), 400); ok(await post('ops', `/knowledge/${id}/archive`, { note: 'Not used any more' }));
    no(await get('bob', `/knowledge/${id}`), 404); no(await post('ops', `/knowledge/${id}/archive`, { restore: true }), 403); ok(await post('ceo', `/knowledge/${id}/archive`, { restore: true })); ok(await get('bob', `/knowledge/${id}`));
  });
  test('files belong to the document; taking a draft back and dropping it', async () => {
    const id = await write('ann', { department: 'design' }), f = new FormData(); f.set('label', 'Checklist'); f.set('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'list.pdf'); ok(await call('ann', 'POST', `/knowledge/${id}/evidence`, f), 201);
    const file = (await doc('ann', id)).files[0]; assert.equal((await get('ann', `/knowledge/${id}/evidence/${file.id}`)).status, 200); no(await get('bob', `/knowledge/${id}/evidence/${file.id}`), 404);
    await submit('ann', id); no(await patch('ann', `/knowledge/${id}/draft`, { ...DOC(), rev: rev(await doc('ann', id)) }), 409); ok(await post('ann', `/knowledge/${id}/drop`, { back: true, rev: rev(await doc('ann', id)) })); assert.equal(await inbox('head', id), undefined);
    ok(await post('ann', `/knowledge/${id}/drop`, { rev: rev(await doc('ann', id)) })); assert.ok((await doc('ann', id)).archivedAt);
  });
});
