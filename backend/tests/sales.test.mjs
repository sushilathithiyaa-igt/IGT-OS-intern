// M8B: the agency's own sales. Uses its own temporary people, prospects and clients (fixtures). Needs DATABASE_URL (same local test DB as the API). Nothing is sent to anybody.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000';
if (!process.env.DATABASE_URL || /railway|prod/i.test(API)) throw new Error('A local API and DATABASE_URL (local test db) are required');
const ORIGIN = { Origin: process.env.WEB_URL || 'http://localhost:3000' };
pg.types.setTypeParser(1082, v => v);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL }), q = (sql, p) => pool.query(sql, p).then(r => r.rows);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), add = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10), agoAt = (days, h = 0) => new Date(Date.now() - days * 864e5 - h * 36e5).toISOString();
const CODE = () => Array.from(crypto.randomBytes(3), b => String.fromCharCode(65 + b % 26)).join(''), TAG = `sl${process.pid}`, PW = `T!${crypto.randomBytes(12).toString('hex')}a`, sessions = {};
const PEOPLE = { ceo: ['super_admin', 'bd'], boss: ['admin', 'bd'], ops: ['ops', 'operations'], head: ['team', 'sales', true], sam: ['team', 'sales'], sia: ['team', 'sales'], dev: ['team', 'development'], fin: ['team', 'finance'], view: ['viewer', 'sales'], real: ['admin', 'bd'] };
const U = Object.fromEntries(Object.keys(PEOPLE).map(k => [k, `${TAG}-${k}`])), C = {}; let kept, n = 0;
const call = async (who, method, path, body) => {
  const form = body instanceof FormData, r = await fetch(`${API}/api${path}`, { method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...ORIGIN, ...(who ? { Cookie: sessions[who] } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined }), text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; } return { status: r.status, body: json, text };
};
const get = (w, p) => call(w, 'GET', p), post = (w, p, b = {}) => call(w, 'POST', p, b), put = (w, p, b) => call(w, 'PUT', p, b), patch = (w, p, b) => call(w, 'PATCH', p, b);
const ok = (r, code = 200) => { assert.equal(r.status, code, r.text.slice(0, 300)); return r.body; }, no = (r, code) => { assert.equal(r.status, code, r.text.slice(0, 300)); assert.ok(r.body.error, 'says why'); return r.body.error; };
const told = async (who, text) => { await new Promise(r => setTimeout(r, 150)); return (await q('SELECT 1 FROM public.notifications WHERE user_id = $1 AND message ILIKE $2', [U[who], `%${text}%`])).length; };
const lib = async f => { await import('ts-node/register/transpile-only').catch(() => {}); return (await import('node:module')).createRequire(import.meta.url)(`../src/lib/${f}.ts`); }, sweeper = async () => { const r = await lib('reminders'); return { sweep: () => r.sweep(pool) }; };

const S = '/sales', name = x => `${TAG} ${x} ${crypto.randomBytes(3).toString('hex')}`;
const fresh = (more = {}) => ({ organisation: name('Firm'), source: 'referral', services: ['website'], nextStep: 'Call them', nextOn: add(today, 2), ...more });
const added = async (who = 'sam', more = {}) => ok(await post(who, S, fresh(more)), 201), again = async (p, who = 'ceo') => ok(await get(who, `${S}/${p.id}`));
const act = (who, p, what, body = {}) => post(who, `${S}/${p.id}/${what}`, { version: p.version, ...body }), next = { nextStep: 'Send the offer', nextOn: add(today, 3) };
const win = async (more = {}, who = 'sam') => { const p = await added(who, more); return ok(await act(who, p, 'close', { outcome: 'won' })); };
const code = () => `${CODE()}`.slice(0, 3), rules = b => put('ceo', `${S}/settings`, { stalledDays: 7, ownerSeesValue: false, ...b });

before(async () => {
  const bcrypt = (await import('bcrypt')).default, hash = await bcrypt.hash(PW, 6);
  for (const [k, [role, dep, isHead]] of Object.entries(PEOPLE)) await q(`INSERT INTO public.users (id, name, email, role, department, password_hash, must_change_password, is_active, account_status, demo_group, is_head_of_department) VALUES ($1, $2, $3, $4, $5, $6, false, true, 'active', $7, $8)`, [U[k], `${TAG} ${k}`, `${U[k]}@test.local`, role, dep, hash, k === 'real' ? null : 'fixture', !!isHead]);
  for (const k of Object.keys(PEOPLE)) {
    const r = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: `${U[k]}@test.local`, password: PW }) });
    assert.equal(r.status, 200, await r.clone().text()); sessions[k] = r.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; ');
  }
  kept = (await q('SELECT * FROM public.sales_settings'))[0]; await q('UPDATE public.sales_settings SET stalled_days = 7, owner_sees_value = false, confirmed_by = NULL, confirmed_at = NULL');
});
after(async () => {
  const all = Object.values(U);
  await q('UPDATE public.sales_settings SET stalled_days = $1, owner_sees_value = $2, confirmed_by = $3, confirmed_at = $4', [kept.stalled_days, kept.owner_sees_value, kept.confirmed_by, kept.confirmed_at]);
  await q('DELETE FROM public.sales_targets WHERE recorded_by = ANY($1)', [all]); await q('DELETE FROM public.prospects WHERE owner_id = ANY($1) OR created_by = ANY($1)', [all]);
  await q('DELETE FROM public.clients WHERE name LIKE $1', [`${TAG} %`]); await q('DELETE FROM public.audit_log WHERE actor_id = ANY($1)', [all]); await q('DELETE FROM public.approval_reminders WHERE user_id = ANY($1)', [all]);
  await q('DELETE FROM public.notifications WHERE user_id = ANY($1) OR actor_id = ANY($1)', [all]); await q('DELETE FROM public.users WHERE id = ANY($1)', [all]); await pool.end();
});

describe('sales: who sees what', () => {
  test('sales people see their own prospects, the head and leadership all, everybody else nothing', async () => {
    const a = await added('sam'), b = await added('sia'), has = async (w, x) => ok(await get(w, S)).prospects.some(y => y.id === x.id);
    assert.deepEqual([await has('sam', a), await has('sam', b), await has('head', a), await has('head', b), await has('ceo', a), await has('boss', b)], [true, false, true, true, true, true]);
    no(await get('sam', `${S}/${b.id}`), 404); no(await act('sam', b, 'close', { outcome: 'won' }), 404); no(await act('sam', b, 'activity', { kind: 'call', summary: 'x', ...next }), 404);
    for (const w of ['ops', 'dev', 'fin', 'view']) { no(await get(w, S), 403); no(await get(w, `${S}/${a.id}`), 403); no(await post(w, S, fresh()), 403); }
    assert.equal((await get(null, S)).status, 401); assert.equal(await has('real', a), false, 'real staff never see demo prospects'); no(await get('real', `${S}/${a.id}`), 404);
  });
  test('somebody outside sales who is given a prospect sees that one, and the page opens for them', async () => {
    const a = await added('sam'), other = await added('sam'); assert.ok(!ok(await get('dev', '/users/me')).granted_pages.includes('/sales'));
    no(await act('sam', a, 'owner', { ownerId: U.dev }), 403); const p = ok(await act('head', a, 'owner', { ownerId: U.dev, note: 'A technical website' })); assert.equal(p.ownerId, U.dev);
    const list = ok(await get('dev', S)); assert.deepEqual(list.prospects.map(x => x.id), [a.id]); assert.equal(list.people.length, 0); assert.ok(ok(await get('dev', '/users/me')).granted_pages.includes('/sales')); assert.ok(await told('dev', 'gave you the prospect'));
    no(await get('dev', `${S}/${other.id}`), 404); no(await post('dev', S, fresh()), 403); no(await get('sam', `${S}/${a.id}`), 404); no(await act('head', p, 'owner', { ownerId: U.view }), 400); no(await act('head', p, 'owner', { ownerId: U.real }), 400);
  });
  test('amounts go to leadership; the owner sees them only when leadership allows it', async () => {
    no(await post('sam', S, fresh({ monthly: 50000 })), 403); const p = await added('ceo', { ownerId: U.sam, oneTime: 120000, monthly: 45000 }); assert.equal(p.monthly, 45000);
    const none = r => { assert.ok(!('monthly' in r.prospects.find(x => x.id === p.id))); assert.ok(!/45000|120000/.test(JSON.stringify(r)), 'no amount anywhere'); };
    none(ok(await get('sam', S))); none(ok(await get('head', S))); const mine = await again(p, 'sam'); assert.equal(mine.valueVisible, false); assert.ok(!/45000|120000/.test(JSON.stringify(mine)));
    no(await post('sam', `${S}/${p.id}/proposals`, { version: p.version, title: 'Offer', oneTime: 5 }), 403); no(await patch('sam', `${S}/${p.id}`, { ...fresh(), version: p.version, monthly: 1 }), 403);
    no(await put('head', `${S}/settings`, { stalledDays: 7, ownerSeesValue: true }), 403); no(await put('head', `${S}/targets`, { month: today.slice(0, 7), wins: 2 }), 403);
    ok(await rules({ ownerSeesValue: true })); assert.equal((await again(p, 'sam')).monthly, 45000); assert.ok(!('monthly' in (await again(p, 'head')))); assert.ok(!JSON.stringify(ok(await get('sam', S)).report).includes('45000')); ok(await rules());
  });
});

describe('sales: the pipeline', () => {
  test('a prospect needs a company, a source, a service, an owner, a next step and its day', async () => {
    for (const bad of [{ organisation: ' ' }, { source: 'magic' }, { services: [] }, { services: ['patients'] }, { nextStep: '' }, { nextOn: null }, { nextOn: add(today, -1) }, { contactEmail: 'nobody' }, { contactPhone: 'call me' }, { need: 'The password is Sunflower#2026' }]) no(await post('sam', S, fresh(bad)), 400);
    no(await post('sam', S, fresh({ ownerId: U.sia })), 403); await assert.rejects(q(`INSERT INTO public.prospects (organisation, source, services) VALUES ('x', 'other', '{other}')`), /open_prospect_has_owner_and_next_step/);
    const p = await added('sam'); await assert.rejects(q('UPDATE public.prospects SET next_on = NULL WHERE id = $1', [p.id]), /open_prospect_has_owner_and_next_step/); await assert.rejects(q('DELETE FROM public.users WHERE id = $1', [U.sam]), /foreign key/);
  });
  test('the same form sent twice, also at the same moment, is one prospect; the same company is noticed', async () => {
    const key = crypto.randomUUID(), f = fresh({ key }), r = await Promise.all([1, 2, 3].map(() => post('sam', S, f))); assert.equal(new Set(r.map(x => x.body.id)).size, 1); no(await post('sia', S, f), 409);
    const twice = await post('sia', S, fresh({ organisation: `${f.organisation.toUpperCase()} Pvt. Ltd.` })); assert.match(no(twice, 409), /already a prospect/); assert.equal(twice.body.similar, true); ok(await post('sia', S, fresh({ organisation: f.organisation, anyway: true })), 201);
  });
  test('a call or meeting is written down with the next step; entries never change', async () => {
    let p = await added('sam'); no(await act('sam', p, 'activity', { kind: 'call', summary: 'Talked', nextStep: 'x' }), 400); no(await act('sam', p, 'activity', { kind: 'call', summary: '', ...next }), 400); no(await act('sam', p, 'activity', { kind: 'meeting', summary: 'x', happenedOn: add(today, 1), ...next }), 400); no(await act('sam', p, 'activity', { kind: 'call', summary: 'x', stage: 'won', ...next }), 400);
    p = ok(await act('sam', p, 'activity', { kind: 'meeting', happenedOn: today, people: 'The owner', summary: 'They need a booking form', stage: 'discovery', ...next }), 201);
    assert.deepEqual([p.stage, p.nextStep, p.nextOn, p.lastContact, p.activities[0].people], ['discovery', next.nextStep, next.nextOn, today, 'The owner']); assert.equal(p.history.at(-1).changes.stage.to, 'discovery');
    await assert.rejects(q('UPDATE public.prospect_activities SET summary = $2 WHERE prospect_id = $1', [p.id, 'other']), /never changed/); no(await post('sam', `${S}/${p.id}/move`, { version: 1, stage: 'proposal', ...next }), 409);
    const two = await Promise.all(['sam', 'head'].map(w => act(w, p, 'move', { stage: 'proposal', ...next }))); assert.deepEqual(two.map(x => x.status).sort(), [200, 409]);
  });
  test('proposals: draft, sent with a follow-up day, answered; a sent one is not rewritten', async () => {
    let p = await added('ceo', { ownerId: U.sam }); p = ok(await post('ceo', `${S}/${p.id}/proposals`, { version: p.version, title: 'Website offer', oneTime: 90000, link: 'https://example.com/offer' }), 201); const x = p.proposals[0], st = (who, body) => post(who, `${S}/${p.id}/proposals/${x.id}/status`, { version: p.version, ...body });
    assert.ok(!('oneTime' in (await again(p, 'sam')).proposals[0])); no(await st('sam', { status: 'accepted' }), 409); no(await st('sam', { status: 'sent' }), 400); no(await st('sam', { status: 'sent', ...next, validUntil: add(today, -3) }), 400);
    p = ok(await st('sam', { status: 'sent', ...next, validUntil: add(today, 10) })); assert.deepEqual([p.stage, p.proposal.status, p.proposal.expired], ['proposal', 'sent', false]); no(await patch('sam', `${S}/${p.id}/proposals/${x.id}`, { version: p.version, title: 'Cheaper' }), 409);
    await q(`UPDATE public.proposals SET sent_on = $2, valid_until = $3 WHERE id = $1`, [x.id, add(today, -9), add(today, -1)]); assert.equal((await again(p)).proposal.expired, true); p = ok(await st('sam', { status: 'declined', note: 'Too late this year' })); assert.equal(p.proposals[0].answerNote, 'Too late this year');
  });
  test('late, quiet and planned are told apart; the owner is reminded once, leadership when it stands still', async () => {
    const p = await added('sam'), state = async () => (await again(p)).state; assert.equal(await state(), 'planned'); await q(`UPDATE public.prospects SET created_at = now() - interval '9 days' WHERE id = $1`, [p.id]); assert.equal(await state(), 'quiet');
    await q('UPDATE public.prospects SET next_on = $2 WHERE id = $1', [p.id, today]); assert.equal(await state(), 'today'); await q('UPDATE public.prospects SET next_on = $2 WHERE id = $1', [p.id, add(today, -2)]); assert.equal(await state(), 'late');
    const { sweep } = await sweeper(); await sweep(); await sweep(); assert.equal(await told('sam', p.organisation), 1); assert.equal(await told('ceo', p.organisation), 0); await q('UPDATE public.prospects SET next_on = $2 WHERE id = $1', [p.id, add(today, -8)]); await sweep(); await sweep(); assert.equal(await told('ceo', p.organisation), 1);
    const item = async w => [...(b => [...b.ceoQueue, ...b.operationsQueue])(ok(await get(w, '/command-center/attention')))].filter(i => i.kind.startsWith('sale_')); assert.ok((await item('ceo')).some(i => i.kind === 'sale_late')); assert.equal((await item('ops')).length, 0, 'operations sees no sales');
  });
  test('lost needs a reason and can be opened again; a closed prospect takes no more entries', async () => {
    let p = await added('sam'); no(await act('sam', p, 'close', { outcome: 'lost' }), 400); no(await act('sam', p, 'close', { outcome: 'maybe' }), 400); p = ok(await act('sam', p, 'close', { outcome: 'lost', lostKind: 'price', note: 'Went cheaper' }));
    assert.deepEqual([p.stage, p.lostKind, p.closedOn], ['lost', 'price', today]); no(await act('sam', p, 'activity', { kind: 'call', summary: 'x', ...next }), 409); no(await act('sam', p, 'close', { outcome: 'won' }), 409); p = ok(await act('sam', p, 'reopen', next)); assert.deepEqual([p.stage, p.lostKind, p.closedOn], ['contacted', null, null]);
  });
  test('somebody who leaves hands their prospects over', async () => { const { openItems } = await lib('offboarding'); await added('sia'); assert.ok((await openItems(pool, U.sia, 'fixture')).find(i => i.key === 'prospects').open >= 1); });
});

describe('sales: figures', () => {
  test('conversion counts decided prospects, leaves duplicates out, and says how many have no amount', async () => {
    const seen = async () => ok(await get('ceo', `${S}?months=3`)).report, month = r => r.months.at(-1), a = await seen(); const w = await win(); let l = await added('sam'), d = await added('sam');
    await q('UPDATE public.prospects SET monthly = 30000 WHERE id = $1', [w.id]); ok(await act('sam', l, 'close', { outcome: 'lost', lostKind: 'timing' })); ok(await act('sam', d, 'close', { outcome: 'lost', lostKind: 'duplicate' })); await win();
    const b = await seen(); assert.deepEqual([b.total.won - a.total.won, b.total.decided - a.total.decided, month(b).won - month(a).won, month(b).value.without - month(a).value.without], [2, 3, 2, 1]); assert.equal((month(b).value.monthly ?? 0) - (month(a).value.monthly ?? 0), 30000);
    const mine = ok(await get('sam', S)).report; assert.ok(!('value' in mine.months.at(-1)) && !('target' in mine.months.at(-1)) && !('value' in mine.stages[0]));
  });
  test('targets are set per month; the newest counts and older ones stay', async () => {
    const m = today.slice(0, 7), T = b => put('ceo', `${S}/targets`, { month: m, ...b }); no(await T({}), 400); no(await T({ wins: 1.5 }), 400); no(await T({ monthly: -1 }), 400); no(await put('ceo', `${S}/targets`, { month: '2026-13', wins: 1 }), 400);
    ok(await T({ monthly: 100000, wins: 2 }), 201); ok(await T({ monthly: 150000, wins: 3 }), 201); assert.deepEqual(ok(await get('ceo', S)).report.months.at(-1).target, { month: m, oneTime: null, monthly: 150000, wins: 3 }); await assert.rejects(q('UPDATE public.sales_targets SET wins = 9 WHERE recorded_by = $1', [U.ceo]), /never changed/);
  });
});

describe('sales: a won prospect becomes a client only when a person confirms it', () => {
  test('winning creates no client; leadership confirms client, owner and project in one step, once', async () => {
    const p = await win({ contactName: 'Asha' }), before = (await q('SELECT count(*)::int AS n FROM public.clients'))[0].n; assert.equal(p.clientId, null); assert.ok(await told('ceo', p.organisation)); no(await get('sam', `${S}/${p.id}/set-up`), 403);
    const idea = ok(await get('ceo', `${S}/${p.id}/set-up`)); assert.equal(idea.workflow, 'website'); assert.match(idea.code, /^[A-Z0-9]{3,4}$/);
    const body = { version: p.version, newClient: { name: p.organisation, code: code(), engagement: 'Active Project' }, project: { name: 'Website', workflow: 'website', leadId: U.dev, targetDate: add(today, 40) } }; no(await post('sam', `${S}/${p.id}/set-up`, body), 403); no(await post('head', `${S}/${p.id}/set-up`, body), 403);
    const r = await Promise.all([1, 2].map(() => post('ceo', `${S}/${p.id}/set-up`, { ...body, ownerId: U.ops }))); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); const done = await again(p); assert.ok(done.clientId && done.projectId && done.setUpAt); assert.equal((await q('SELECT count(*)::int AS n FROM public.clients'))[0].n, before + 1);
    const c = (await q('SELECT * FROM public.clients WHERE id = $1', [done.clientId]))[0]; assert.deepEqual([c.engagement_status, c.contract_status, c.primary_contact_name, c.monthly_retainer_inr], ['Active Project', 'active', 'Asha', 0]); assert.equal((await q('SELECT count(*)::int AS n FROM public.project_stages WHERE project_id = $1', [done.projectId]))[0].n, 7);
    assert.equal((await q(`SELECT user_id FROM public.client_assignments WHERE client_id = $1 AND function = 'account_owner' AND confirmed_at IS NOT NULL AND ended_at IS NULL`, [c.id]))[0].user_id, U.ops); assert.ok(await told('dev', 'You lead the new project')); assert.equal((await q(`SELECT 1 FROM public.audit_log WHERE action = 'client_created' AND entity_id = $1`, [c.id])).length, 1);
  });
  test('an active client without an owner is refused, and the refusal leaves nothing behind', async () => {
    const p = await win({}, 'real'), body = { version: p.version, newClient: { name: p.organisation, code: code(), engagement: 'Active Retainer' }, project: { name: 'Campaign', workflow: 'campaign', leadId: U.real, targetDate: add(today, 30) } }, there = async () => (await q('SELECT id FROM public.clients WHERE name = $1', [p.organisation])).length;
    const refused = await post('real', `${S}/${p.id}/set-up`, body); no(refused, 409); assert.equal(refused.body.ownerNeeded, true); assert.equal(await there(), 0); const done = ok(await post('real', `${S}/${p.id}/set-up`, { ...body, ownerReason: 'The campaign starts tomorrow' })); assert.equal(await there(), 1); assert.ok(done.projectId);
  });
  test('a company that is already a client is linked, not created twice', async () => {
    const first = await win(), set = (p, b) => post('ceo', `${S}/${p.id}/set-up`, { version: p.version, ...b }), made = ok(await set(first, { newClient: { name: first.organisation, code: code(), engagement: 'Active Retainer' } })), p = await win({ organisation: `${first.organisation} Private Limited`, anyway: true });
    assert.deepEqual(ok(await get('ceo', `${S}/${p.id}/set-up`)).similar.map(x => x.id), [made.clientId]); assert.match(no(await set(p, { newClient: { name: p.organisation, code: code(), engagement: 'Active Retainer' } }), 409), /already a client/); no(await set(p, {}), 400); no(await set(p, { clientId: made.clientId, newClient: {} }), 400); no(await set(p, { clientId: crypto.randomUUID() }), 400);
    const done = ok(await set(p, { clientId: made.clientId })); assert.deepEqual([done.clientId, done.projectId], [made.clientId, null]); no(await set(done, { clientId: made.clientId }), 409); no(await get('ceo', `${S}/${p.id}/set-up`), 409);
  });
});
