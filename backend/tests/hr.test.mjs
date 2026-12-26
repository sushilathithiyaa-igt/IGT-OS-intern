// M6: company rules, leave balances and the ledger, attendance corrections and month approval, timesheets, expenses, recruitment, employee records and
// documents, and who may see what. Uses its own temporary people and its own rules (put back afterwards). Needs DATABASE_URL (same local test DB as the API).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';

const API = process.env.API_URL || 'http://localhost:4000';
if (!process.env.DATABASE_URL || /railway|prod/i.test(API)) throw new Error('A local API and DATABASE_URL (local test db) are required');
const ORIGIN = { Origin: process.env.WEB_URL || 'http://localhost:3000' };
pg.types.setTypeParser(1082, v => v);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (sql, p) => pool.query(sql, p).then(r => r.rows);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const add = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const wd = d => new Date(d).getUTCDay();
const nextWorking = (d, n = 0) => { while (wd(d) === 0 || n-- > 0) d = add(d, 1); return d; }; // Sunday is the only day off here
const monday = d => add(d, -((wd(d) + 6) % 7));
const Y = +today.slice(0, 4), YEAR = `${Y}-01-01`, NEXT = `${Y + 1}-01-01`;
const TAG = `hr${process.pid}`;

// Temporary people: signed in with a session the tests write themselves through the demo or password login would need seeded accounts, so each gets a real password.
const PEOPLE = { hr: ['team', 'hr', false], boss: ['admin', 'bd', false], ops: ['ops', 'operations', false], fin: ['team', 'finance', false], head: ['team', 'design', true], ann: ['team', 'design', false], bob: ['team', 'design', false], cat: ['team', 'video', false], view: ['viewer', 'hr', false] };
const U = Object.fromEntries(Object.keys(PEOPLE).map(k => [k, `${TAG}-${k}`.slice(0, 20)])), sessions = {}, PW = `T!${crypto.randomBytes(12).toString('hex')}a`;
const call = async (who, method, path, body) => {
  const form = body instanceof FormData;
  const r = await fetch(`${API}/api${path}`, { method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...ORIGIN, Cookie: sessions[who] }, body: form ? body : body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json, text };
};
const get = (who, path) => call(who, 'GET', path), post = (who, path, body) => call(who, 'POST', path, body);
const ok = (r, code = 200) => { assert.equal(r.status, code, r.text.slice(0, 300)); return r.body; };
const setRule = async (key, value) => q(`INSERT INTO public.hr_policies (key, value, approved_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, proposed = NULL, approved_at = now()`, [key, value === null ? null : JSON.stringify(value)]);
const TYPES = [{ code: 'casual', name: 'Casual leave', paid: true, yearlyDays: 6, accrual: 'yearly', carryMax: 2, carryMonths: null, active: true }, { code: 'monthly', name: 'Earned leave', paid: true, yearlyDays: 12, accrual: 'monthly', carryMax: 5, carryMonths: 3, active: true }, { code: 'lwp', name: 'Leave without pay', paid: false, yearlyDays: 0, accrual: 'yearly', carryMax: 0, carryMonths: null, active: true }];
const rules = async (over = {}) => { for (const [k, v] of Object.entries({ leave_types: TYPES, leave_year_start: 1, leave_tracking_from: YEAR, weekly_off: { days: [0], saturdays: [] }, count_off_days: false, holidays: [], ...over })) await setRule(k, v); };
const noLeave = async who => { await q('DELETE FROM public.leave_requests WHERE user_id = $1', [U[who]]); await q('DELETE FROM public.leave_ledger WHERE user_id = $1', [U[who]]); };
const balance = async (who, type = 'casual', by = who) => ok(await get(by, `/leave-requests/balance?userId=${U[who]}`)).balances.find(b => b.code === type);
const ask = (who, from, to = from, over = {}) => post(who, '/leave-requests', { type: 'casual', fromDate: from, toDate: to, reason: `${TAG} test`, ...over });
const decide = (by, id, status = 'approved', extra = {}) => call(by, 'PATCH', `/leave-requests/${id}`, { status, ...extra });
let saved;

before(async () => {
  saved = await q('SELECT * FROM public.hr_policies');
  const bcrypt = (await import('bcrypt')).default, hash = await bcrypt.hash(PW, 6);
  for (const [k, [role, dep, head]] of Object.entries(PEOPLE)) await q(`INSERT INTO public.users (id, name, email, role, department, is_head_of_department, password_hash, must_change_password, is_active, account_status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, false, true, 'active', '2020-01-01')`, [U[k], `Zz ${k} ${TAG}`, `${U[k]}@test.local`, role, dep, head, hash]);
  for (const k of ['ann', 'bob', 'cat', 'head', 'hr', 'fin', 'ops']) await q(`INSERT INTO public.employee_records (user_id, joining_date) VALUES ($1, '2020-01-01')`, [U[k]]);
  for (const k of Object.keys(PEOPLE)) {
    const r = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ORIGIN }, body: JSON.stringify({ email: `${U[k]}@test.local`, password: PW }) });
    assert.equal(r.status, 200, await r.clone().text()); sessions[k] = r.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=$/.test(c)).join('; ');
  }
  await q(`DELETE FROM public.attendance_logs WHERE user_id LIKE $1`, [`${TAG}-%`]);
});
after(async () => {
  const ids = Object.values(U);
  await q('DELETE FROM public.job_openings WHERE created_by = ANY($1)', [ids]);
  await q('DELETE FROM public.leave_requests WHERE user_id = ANY($1)', [ids]);
  await q('DELETE FROM public.audit_log WHERE actor_id = ANY($1) OR entity_id = ANY($1)', [ids]);
  await q('DELETE FROM public.notifications WHERE user_id = ANY($1) OR actor_id = ANY($1)', [ids]);
  await q('DELETE FROM public.tasks WHERE title LIKE $1', [`${TAG}%`]);
  await q('DELETE FROM public.users WHERE id = ANY($1)', [ids]);
  await q('DELETE FROM public.hr_policies');
  for (const r of saved) await q('INSERT INTO public.hr_policies (key, value, proposed, proposed_by, proposed_at, proposed_note, approved_by, approved_at, source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [r.key, JSON.stringify(r.value), r.proposed && JSON.stringify(r.proposed), r.proposed_by, r.proposed_at, r.proposed_note, r.approved_by, r.approved_at, r.source].map((v, i) => (i === 1 && r.value === null ? null : v)));
  await pool.end();
});

describe('company rules', () => {
  test('nothing about leave is decided until leadership approves it, and until then no paid or unpaid figure is shown', async () => {
    await q(`DELETE FROM public.hr_policies WHERE key IN ('leave_types', 'leave_year_start', 'leave_tracking_from', 'weekly_off', 'count_off_days', 'holidays')`);
    const b = ok(await get('ann', '/leave-requests/balance')); assert.equal(b.ready, false); assert.equal(b.missing.length, 5); assert.deepEqual(b.balances, []);
    const d = nextWorking(add(today, 20)), r = ok(await ask('ann', d)); assert.equal(r.data.split.decided, false); assert.equal(r.data.split.unpaidDays, null);
    ok(await decide('hr', r.data.id));
    const row = (await q('SELECT status, days, paid_days, unpaid_days FROM public.leave_requests WHERE id = $1', [r.data.id]))[0];
    assert.deepEqual(row, { status: 'approved', days: null, paid_days: null, unpaid_days: null }); assert.equal((await q('SELECT 1 FROM public.leave_ledger WHERE user_id = $1', [U.ann])).length, 0);
    // HR proposes, HR cannot approve, a colleague can do neither; the value in force changes only on approval
    assert.equal((await call('ann', 'PUT', '/hr/policies/leave_year_start', { value: 1 })).status, 403);
    assert.equal((await call('hr', 'PUT', '/hr/policies/leave_year_start', { value: 13 })).status, 400);
    ok(await call('hr', 'PUT', '/hr/policies/leave_year_start', { value: 1, note: 'From the handbook' }));
    const seen = async who => ok(await get(who, '/hr/policies')).policies.find(p => p.key === 'leave_year_start');
    assert.equal((await seen('hr')).state, 'waiting'); assert.equal((await seen('hr')).value, null); assert.equal((await seen('ann')).proposed, undefined, 'a proposal is not shown to everyone');
    assert.equal((await post('hr', '/hr/policies/leave_year_start/decision', { status: 'approved' })).status, 403);
    ok(await post('boss', '/hr/policies/leave_year_start/decision', { status: 'approved' })); assert.equal((await seen('ann')).value, 1);
    assert.equal((await post('boss', '/hr/policies/leave_year_start/decision', { status: 'approved' })).status, 409);
    // once the whole policy exists, the old request is worked out only when HR asks for that one request
    await rules(); await balance('ann');
    assert.equal((await q('SELECT paid_days FROM public.leave_requests WHERE id = $1', [r.data.id]))[0].paid_days, null);
    if (d < NEXT) { const s = ok(await post('hr', `/leave-requests/${r.data.id}/settle`)); assert.equal(s.paidDays, 1); assert.equal((await balance('ann')).used, 1); }
    await noLeave('ann');
  });
  test('rules used today are marked as carried over, not approved', async () => {
    const r = saved.filter(x => ['work_start', 'grace_minutes', 'work_end'].includes(x.key)); assert.equal(r.length, 3); assert.ok(r.every(x => x.source?.startsWith('Carried over')));
  });
});

describe('leave balances', () => {
  // dates inside this leave year where possible; near its end the same days fall in the next year, which must work as well
  const D = nextWorking(`${Y}-03-02`);
  test('request, reserve, approve, cancel and restore, with every step in the ledger', async () => {
    await rules(); await noLeave('bob');
    assert.equal((await balance('bob')).available, 6);
    const pre = ok(await get('bob', `/leave-requests/preview?type=casual&fromDate=${D}&toDate=${add(D, 1)}`)); assert.equal(pre.paidDays, pre.days);
    const id = ok(await ask('bob', D, nextWorking(add(D, 1)))).data.id;
    let b = await balance('bob'); assert.equal(b.remaining, 6, 'nothing is deducted before approval'); assert.equal(b.available, 6 - b.pending); assert.equal(b.pending, 2);
    assert.equal((await decide('bob', id)).status, 403); assert.equal((await decide('ann', id)).status, 403); assert.equal((await decide('head', id)).status, 403, 'heads decide only when the policy says so');
    assert.equal((await decide('hr', id, 'approved', { expected: { paidDays: 0, unpaidDays: 2 } })).status, 409, 'the reviewer approves what they saw');
    const done = ok(await decide('hr', id, 'approved', { expected: { paidDays: 2, unpaidDays: 0 } })); assert.equal(done.paid_days, 2);
    b = await balance('bob'); assert.equal(b.remaining, 4); assert.equal(b.pending, 0); assert.equal(b.used, 2);
    assert.equal((await decide('hr', id)).status, 409, 'decided once');
    assert.equal((await post('bob', `/leave-requests/${id}/cancel`, { reason: 'x' })).status, D <= today ? 409 : 200, 'started leave is cancelled by HR');
    if (D <= today) { assert.equal((await post('hr', `/leave-requests/${id}/cancel`, {})).status, 400); ok(await post('hr', `/leave-requests/${id}/cancel`, { reason: 'Plans changed' })); }
    assert.equal((await balance('bob')).remaining, 6); assert.equal((await post('hr', `/leave-requests/${id}/cancel`, { reason: 'again' })).status, 409);
    const l = ok(await get('bob', '/leave-requests/ledger')); assert.deepEqual(l.map(x => x.entry).filter(e => e !== 'accrual').sort(), ['leave', 'restored']); assert.ok(l.every(x => x.reason), 'every line says why'); assert.ok(l.filter(x => x.entry !== 'accrual').every(x => x.actorName), 'and every decision says who');
    await assert.rejects(q('UPDATE public.leave_ledger SET days = 99 WHERE user_id = $1', [U.bob]), /append-only/);
  });
  test('rejected and withdrawn requests change nothing', async () => {
    await noLeave('bob');
    const a = ok(await ask('bob', D)).data.id; ok(await decide('hr', a, 'rejected', { note: 'Release week' })); assert.equal((await balance('bob')).available, 6);
    const b = ok(await ask('bob', D)).data.id; ok(await post('bob', `/leave-requests/${b}/cancel`)); assert.equal((await balance('bob')).available, 6);
  });
  test('paid first, then unpaid, and the exhausted message is the server’s', async () => {
    await noLeave('bob'); await balance('bob');
    ok(await post('hr', '/leave-requests/ledger', { userId: U.bob, type: 'casual', entry: 'adjustment', days: -5, reason: 'Taken before the system' }), 201);
    const three = [D]; while (three.length < 3) three.push(nextWorking(add(three.at(-1), 1)));
    let p = ok(await get('bob', `/leave-requests/preview?type=casual&fromDate=${three[0]}&toDate=${three[2]}`)); assert.deepEqual([p.days, p.paidDays, p.unpaidDays, p.exhausted], [3, 1, 2, false]);
    const id = ok(await ask('bob', three[0], three[2])).data.id; ok(await decide('ops', id)); assert.deepEqual(await balance('bob').then(b => [b.remaining, b.unpaidUsed]), [0, 2]);
    const later = nextWorking(add(three[2], 7)); p = ok(await get('bob', `/leave-requests/preview?type=casual&fromDate=${later}&toDate=${later}`));
    assert.equal(p.exhausted, true); assert.equal(p.message, 'Paid leave exhausted — this request may be treated as unpaid leave, subject to company policy and approval.');
    assert.equal(ok(await get('bob', `/leave-requests/preview?type=lwp&fromDate=${later}&toDate=${later}`)).unpaidDays, 1);
    await noLeave('bob');
  });
  test('half days, overlaps, days off and holidays', async () => {
    await noLeave('bob');
    assert.equal((await ask('bob', D, add(D, 1), { dayPart: 'first_half' })).status, 400);
    const h = ok(await ask('bob', D, D, { dayPart: 'first_half' })).data; assert.equal(h.split.paidDays, 0.5);
    assert.equal((await ask('bob', D, D, { dayPart: 'first_half' })).status, 409); assert.equal((await ask('bob', D)).status, 409); assert.equal((await ask('bob', add(D, -2), add(D, 2))).status, 409);
    ok(await ask('bob', D, D, { dayPart: 'second_half' })); assert.equal((await balance('bob')).pending, 1);
    // twenty identical requests at the same moment: exactly one is kept
    const other = nextWorking(add(D, 14)), many = await Promise.all(Array.from({ length: 20 }, () => ask('bob', other))); assert.equal(many.filter(r => r.status === 200).length, 1); assert.equal(many.filter(r => r.status === 409).length, 19);
    let sun = D; while (wd(sun) !== 0) sun = add(sun, 1);
    assert.equal((await ask('bob', add(sun, 21))).status, 400, 'a day off needs no leave');
    const p = async () => ok(await get('bob', `/leave-requests/preview?type=casual&fromDate=${add(sun, 27)}&toDate=${add(sun, 29)}`)).days; assert.equal(await p(), 2, 'Saturday and Monday');
    await setRule('count_off_days', true); assert.equal(await p(), 3); await setRule('count_off_days', false);
    await setRule('holidays', [{ date: add(sun, 29), name: 'Test holiday' }]); assert.equal(await p(), 1); await setRule('holidays', []); await noLeave('bob');
  });
  test('leave year boundary: each year pays from its own balance, and the excess lapses', async () => {
    await noLeave('bob');
    const from = `${Y}-12-30`, to = `${Y + 1}-01-05`, s = ok(await get('bob', `/leave-requests/preview?type=casual&fromDate=${from}&toDate=${to}`));
    assert.equal(s.unpaidDays, 0); assert.ok(s.perDay.some(d => d.date < NEXT) && s.perDay.some(d => d.date >= NEXT));
    const id = ok(await ask('bob', from, to)).data.id; ok(await decide('hr', id));
    const l = (await q(`SELECT effective_date AS d, days::float AS n FROM public.leave_ledger WHERE request_id = $1 ORDER BY 1`, [id])); assert.equal(l.length, 2); assert.ok(l[0].d < NEXT && l[1].d >= NEXT);
    assert.equal((await balance('bob')).used, -l[0].n, 'this year shows only its own days'); await noLeave('bob');
    // last year left 6 days, 2 carry forward, 4 lapse; then a late approval in the closed year uses lapsed days, not this year's
    await setRule('leave_tracking_from', `${Y - 1}-01-01`); let b = await balance('bob'); assert.deepEqual([b.opening, b.expired, b.accrued, b.remaining], [6, 4, 6, 8]);
    const old = nextWorking(`${Y - 1}-06-01`), o = ok(await ask('bob', old, old)).data.id; ok(await decide('hr', o)); b = await balance('bob'); assert.equal(b.remaining, 8, 'a day that would have lapsed was used');
    ok(await post('hr', `/leave-requests/${o}/cancel`, { reason: 'Worked that day' })); assert.equal((await balance('bob')).remaining, 8, 'and lapses again when it is given back');
    // monthly credit: one twelfth for each month begun
    const m = await balance('bob', 'monthly'), months = +today.slice(5, 7); assert.equal(m.accrued, months); assert.equal(m.opening, 12);
    if (months >= 4) assert.equal(m.expired, 12, '7 over the limit, then the 5 carried days after three months');
    await setRule('leave_tracking_from', YEAR); await noLeave('bob');
    assert.equal((await ask('bob', nextWorking(`${Y - 1}-06-01`))).body.data.split.decided, false, 'leave before the start date is never recalculated'); await noLeave('bob');
  });
  test('no joining date, no credit; balances and their history are private', async () => {
    await q('UPDATE public.employee_records SET joining_date = NULL WHERE user_id = $1', [U.cat]); await noLeave('cat');
    const b = ok(await get('cat', '/leave-requests/balance')); assert.equal(b.joiningDateMissing, true); assert.equal(b.balances[0].remaining, 0);
    await q(`UPDATE public.employee_records SET joining_date = '2020-01-01' WHERE user_id = $1`, [U.cat]);
    for (const who of ['ann', 'head', 'fin', 'ops', 'view']) for (const p of ['balance', 'ledger']) assert.equal((await get(who, `/leave-requests/${p}?userId=${U.bob}`)).status, 403, `${who} ${p}`);
    assert.equal((await get('ops', '/leave-requests/balances')).status, 403); assert.ok(ok(await get('hr', '/leave-requests/balances')).people.some(p => p.id === U.bob));
    assert.equal((await post('hr', '/leave-requests/ledger', { userId: U.hr, type: 'casual', entry: 'adjustment', days: 5, reason: 'x' })).status, 403); assert.equal((await post('hr', '/leave-requests/ledger', { userId: U.bob, type: 'casual', entry: 'adjustment', days: 5 })).status, 400);
    ok(await post('hr', '/leave-requests/ledger', { userId: U.cat, type: 'casual', entry: 'opening', days: 1.5, reason: 'From the old sheet' }), 201); assert.equal((await post('hr', '/leave-requests/ledger', { userId: U.cat, type: 'casual', entry: 'opening', days: 2, reason: 'again' })).status, 409);
  });
  test('a head sees who is away but not why, and decides only when the approved policy allows it', async () => {
    await noLeave('ann'); const id = ok(await ask('ann', D)).data.id, c = ok(await ask('cat', D)).data.id;
    assert.ok(ok(await get('head', '/leave-requests')).requests.every(r => r.user_id === U.head)); await setRule('heads_decide_leave', true);
    const list = ok(await get('head', '/leave-requests')); assert.ok(list.canDecide && list.requests.some(r => r.id === id) && !list.requests.some(r => r.id === c));
    assert.equal((await decide('head', c)).status, 403, 'another department'); ok(await decide('head', id)); await setRule('heads_decide_leave', null);
    const away = ok(await get('head', `/leave-requests/absences?from=${D}&to=${D}`)); assert.deepEqual(away.map(a => a.userId), [U.ann]); assert.ok(!('type' in away[0]) && !('reason' in away[0]));
    assert.deepEqual(ok(await get('bob', `/leave-requests/absences?from=${D}&to=${D}`)), []); assert.equal((await ask('view', D)).status, 403); await noLeave('ann'); await noLeave('cat');
  });
});

describe('attendance', () => {
  const M = add(`${today.slice(0, 7)}-01`, -1).slice(0, 7), day = nextWorking(`${M}-05`), day2 = nextWorking(add(day, 1)); // last month
  test('clock in, break and out are kept in Indian time', async () => {
    const s = ok(await post('ann', '/attendance/clock-in'), 201); assert.equal(s.date, today); const m = new Date(Date.now() + 5.5 * 3600000), late = m.getUTCHours() >= 10; await setRule('work_start', '10:00'); assert.ok(['late', 'present'].includes(s.status)); if (saved.find(r => r.key === 'work_start')?.value === '10:00') assert.equal(s.status, late ? 'late' : 'present');
    ok(await post('ann', '/attendance/break-start')); ok(await post('ann', '/attendance/break-end')); ok(await post('ann', '/attendance/clock-out'));
    const c = ok(await get('ann', '/attendance/month')), d = c.days.find(x => x.date === today); assert.equal(d.state, 'present'); assert.equal(d.sessions.length, 1); assert.ok(d.sessions[0].clockOut);
  });
  test('a forgotten clock-out counts no hours until it is corrected and approved', async () => {
    const [{ id }] = await q(`INSERT INTO public.attendance_logs (user_id, date, clock_in, clock_out, status) VALUES ($1, $2::date, ($2 || 'T09:50:00+05:30')::timestamptz, ($2 || 'T17:50:00+05:30')::timestamptz, 'auto_closed') RETURNING id`, [U.ann, day]);
    const month = async (who = 'ann') => ok(await get(who, `/attendance/month?month=${M}&userId=${U.ann}`)), at = (c, d) => c.days.find(x => x.date === d);
    let c = await month(); assert.equal(at(c, day).missed, true); assert.equal(at(c, day).workedMinutes, 0); assert.equal(c.totals.missed, 1);
    const fix = { date: day, attendanceId: id, clockIn: '10:20', clockOut: '17:30', reason: 'Forgot to clock out' };
    assert.equal((await post('ann', '/attendance/corrections', { ...fix, reason: '' })).status, 400); assert.equal((await post('ann', '/attendance/corrections', { ...fix, date: add(today, 1) })).status, 400); assert.equal((await post('bob', '/attendance/corrections', fix)).status, 404, 'not somebody else’s record');
    const r = ok(await post('ann', '/attendance/corrections', fix), 201).id; assert.equal((await post('ann', '/attendance/corrections', fix)).status, 409); assert.equal(at(await month(), day).missed, true, 'nothing changes before approval');
    for (const [who, code] of [['ann', 403], ['bob', 404], ['head', 403], ['fin', 404]]) assert.equal((await post(who, `/attendance/corrections/${r}/decision`, { status: 'approved' })).status, code, who);
    assert.equal((await post('hr', '/attendance/months/approve', { userId: U.ann, month: M })).status, 409, 'decide the correction first');
    ok(await post('hr', `/attendance/corrections/${r}/decision`, { status: 'approved' })); c = await month(); const d = at(c, day); assert.deepEqual([d.missed, d.late, d.early, d.workedMinutes], [false, 20, 30, 430]);
    const [log] = await q('SELECT original_in, original_out FROM public.attendance_corrections WHERE id = $1', [r]); assert.ok(log.original_in && log.original_out === null, 'what was recorded is kept');
    // HR enters a whole missed day directly; past midnight belongs to the day it started
    ok(await post('hr', '/attendance/corrections', { userId: U.ann, date: day2, clockIn: '18:00', clockOut: '00:30', reason: 'Event cover' }), 201); assert.equal(at(await month(), day2).workedMinutes, 390); assert.equal((await post('hr', '/attendance/corrections', { userId: U.ann, date: day2, clockIn: '20:00', clockOut: '21:00', reason: 'x' })).status, 409, 'overlap');
  });
  test('a later rule never rewrites an earlier day; a month is approved once, noticed when changed, and reopened with a reason', async () => {
    const before = ok(await get('ann', `/attendance/month?month=${M}`)).totals; await setRule('work_start', '08:00'); const after = ok(await get('ann', `/attendance/month?month=${M}`)).totals; assert.equal(after.late, before.late); await setRule('work_start', '10:00');
    assert.equal((await post('hr', '/attendance/months/approve', { userId: U.ann, month: today.slice(0, 7) })).status, 409, 'not over'); assert.equal((await post('head', '/attendance/months/approve', { userId: U.ann, month: M })).status, 403); assert.equal((await post('hr', '/attendance/months/approve', { userId: U.hr, month: M })).status, 403);
    ok(await post('hr', '/attendance/months/approve', { userId: U.ann, month: M })); const d3 = nextWorking(add(day2, 1)); assert.equal((await post('ann', '/attendance/corrections', { date: d3, clockIn: '10:00', clockOut: '18:00', reason: 'x' })).status, 409);
    let a = ok(await get('ann', `/attendance/month?month=${M}`)).approval; assert.equal(a.changedSince, false);
    await setRule('leave_tracking_from', `${Y - 1}-01-01`); const l = ok(await ask('ann', d3)).data.id; ok(await decide('hr', l)); a = ok(await get('ann', `/attendance/month?month=${M}`)).approval; assert.equal(a.changedSince, true);
    const rep = ok(await get('hr', `/hr/report?month=${M}`)).people.find(p => p.id === U.ann); assert.equal(rep.changedSince, true); assert.equal(rep.totals.paidLeave, 1, 'the approved leave is in the monthly report'); assert.equal(rep.leave[0].id, l);
    assert.equal((await post('hr', '/attendance/months/reopen', { userId: U.ann, month: M })).status, 400); ok(await post('hr', '/attendance/months/reopen', { userId: U.ann, month: M, reason: 'Late leave' })); await setRule('leave_tracking_from', YEAR); await noLeave('ann');
  });
  test('time covered by two records is counted once', async () => {
    const d = nextWorking(`${M}-15`), ins = (from, to) => q(`INSERT INTO public.attendance_logs (user_id, date, clock_in, clock_out, status) VALUES ($1, $2::date, ($2 || $3)::timestamptz, ($2 || $4)::timestamptz, 'present')`, [U.bob, d, `T${from}:00+05:30`, `T${to}:00+05:30`]);
    await ins('10:00', '13:00'); await ins('10:00', '13:00'); await ins('12:00', '14:00'); await ins('15:00', '16:00');
    const x = ok(await get('bob', `/attendance/month?month=${M}`)).days.find(y => y.date === d); assert.equal(x.workedMinutes, 300); await q('DELETE FROM public.attendance_logs WHERE user_id = $1 AND date = $2', [U.bob, d]);
  });
  test('days without a record are listed, and unpaid only if that rule was approved', async () => {
    const t = async () => ok(await get('hr', `/hr/report?month=${M}`)).people.find(p => p.id === U.bob).totals; let x = await t(); assert.ok(x.noRecord > 15); assert.equal(x.unpaidDays, 0); await setRule('no_record_unpaid', true); x = await t(); assert.equal(x.unpaidDays, x.noRecord); await setRule('no_record_unpaid', null);
  });
  test('whose attendance: everyone’s for HR and operations, the department for its head without leave details, own for the rest', async () => {
    const ids = async who => ok(await get(who, '/attendance/team')).people.map(p => p.id);
    for (const who of ['hr', 'ops', 'boss']) assert.ok((await ids(who)).includes(U.cat), who);
    const h = ok(await get('head', '/attendance/team')); assert.ok(h.people.some(p => p.id === U.ann) && !h.people.some(p => p.id === U.cat)); assert.equal(h.people.find(p => p.id === U.ann).totals.unpaidLeave, null);
    for (const who of ['ann', 'fin', 'view']) assert.equal((await get(who, '/attendance/team')).status, 403, who); assert.equal((await get('ann', `/attendance/month?userId=${U.bob}`)).status, 404); assert.equal((await get('head', `/attendance/month?userId=${U.cat}`)).status, 404);
    assert.equal((await get('head', '/hr/report')).status, 403);
  });
});

describe('timesheets', () => {
  const week = monday(today); let task, log, sheet;
  test('timers fill the week; other work and corrections are added with a reason', async () => {
    const [c] = await q('SELECT id FROM public.clients WHERE archived_at IS NULL LIMIT 1');
    [task] = await q(`INSERT INTO public.tasks (title, client_id, category, assigned_to, created_by, status) VALUES ($1, $2, 'design_creative', $3, $4, 'in_progress') RETURNING id`, [`${TAG} task`, c.id, [U.ann], U.boss]);
    [log] = await q(`INSERT INTO public.time_logs (task_id, user_id, started_at, ended_at, duration_minutes) VALUES ($1, $2, ($3 || 'T00:10:00+05:30')::timestamptz, ($3 || 'T02:10:00+05:30')::timestamptz, 120) RETURNING id`, [task.id, U.ann, week]); // 00:10 in India is still Sunday in UTC
    let w = ok(await get('ann', '/timesheets/week')); assert.equal(w.minutes, 120); assert.equal(w.entries[0].date, week);
    const e = ok(await post('ann', '/timesheets/entries', { date: week, minutes: 30, description: 'Team meeting' }), 201).id; assert.equal((await post('ann', '/timesheets/entries', { date: add(today, 1), minutes: 30, description: 'x' })).status, 400); assert.equal((await post('ann', '/timesheets/entries', { date: week, minutes: 30, description: 'x', clientId: c.id })).status, 201);
    assert.equal((await post('cat', '/timesheets/entries', { date: week, minutes: 30, description: 'x', clientId: c.id })).status, 403, 'a client they do not work with');
    assert.equal((await call('ann', 'PATCH', `/timesheets/timers/${log.id}`, { minutes: 90 })).status, 400); assert.equal((await call('bob', 'PATCH', `/timesheets/timers/${log.id}`, { minutes: 90, reason: 'x' })).status, 404);
    ok(await call('ann', 'PATCH', `/timesheets/timers/${log.id}`, { minutes: 90, reason: 'Left it running' })); w = ok(await get('ann', '/timesheets/week')); assert.equal(w.minutes, 150); assert.equal(w.entries.find(x => x.id === log.id).recordedMinutes, 120);
    assert.equal((await q('SELECT duration_minutes FROM public.time_logs WHERE id = $1', [log.id]))[0].duration_minutes, 120, 'the recorded time stands until approval'); assert.ok(e);
  });
  test('submit, return, submit again and approve; the correction then counts everywhere', async () => {
    ok(await post('ann', '/timesheets/submit', { week })); assert.equal((await post('ann', '/timesheets/entries', { date: week, minutes: 5, description: 'x' })).status, 409); assert.equal((await post('ann', '/timesheets/submit', { week })).status, 409);
    sheet = ok(await get('hr', '/timesheets/review')).sheets.find(s => s.userId === U.ann); assert.equal(ok(await get('head', '/timesheets/review')).allowed, false); const go = (who, b) => post(who, `/timesheets/${sheet.id}/decision`, b);
    assert.equal((await go('ann', { status: 'approved', minutes: 150 })).status, 403); assert.equal((await go('head', { status: 'approved', minutes: 150 })).status, 403); assert.equal((await go('bob', { status: 'approved', minutes: 150 })).status, 404); assert.equal((await go('hr', { status: 'returned' })).status, 400);
    ok(await go('hr', { status: 'returned', note: 'Add the client call' })); ok(await post('ann', '/timesheets/submit', { week })); assert.equal((await go('ops', { status: 'approved', minutes: 1 })).status, 409, 'approves the total they saw'); ok(await go('ops', { status: 'approved', minutes: 150 }));
    const [l] = await q('SELECT duration_minutes, recorded_minutes FROM public.time_logs WHERE id = $1', [log.id]); assert.deepEqual(l, { duration_minutes: 90, recorded_minutes: 120 });
    const m = ok(await get('ann', `/timesheets/month?month=${week.slice(0, 7)}`)); assert.ok(m.minutes >= 150); assert.equal(m.weeks.find(x => x.week === week).status, 'approved'); assert.equal((await get('bob', `/timesheets/week?userId=${U.ann}`)).status, 404);
  });
});

describe('employee records and documents', () => {
  const PDF = Buffer.from('%PDF-1.4\n% confidential test\n');
  const upload = (who, data, over = {}) => { const f = new FormData(); f.set('file', new Blob([data], { type: 'application/pdf' }), over.name ?? 'offer.pdf'); f.set('title', 'Offer letter'); f.set('category', 'contract'); if (over.shared) f.set('shared', 'true'); return call(who, 'POST', `/hr/employees/${U.ann}/documents`, f); };
  test('only HR and leadership open a record; the employee sees their own without the HR note', async () => {
    ok(await call('hr', 'PATCH', `/hr/employees/${U.ann}`, { employeeId: `${TAG}-7`, joiningDate: '2021-04-05', employmentStatus: 'confirmed', employmentType: 'full_time', hrNote: 'SECRET NOTE' }));
    for (const who of ['ann', 'head', 'ops', 'fin', 'view']) for (const p of ['/hr/employees', `/hr/employees/${U.ann}`, '/hr/overview']) assert.equal((await get(who, p)).status, 403, `${who} ${p}`);
    for (const who of ['ann', 'head', 'ops']) assert.equal((await call(who, 'PATCH', `/hr/employees/${U.ann}`, { joiningDate: '2010-01-01' })).status, 403);
    const me = await get('ann', '/hr/me'); assert.equal(me.body.employee.joiningDate, '2021-04-05'); assert.ok(!/SECRET/.test(me.text)); assert.match((await get('hr', `/hr/employees/${U.ann}`)).text, /SECRET NOTE/);
    assert.ok(!/salary|ctc|payroll/i.test((await get('hr', `/hr/employees/${U.ann}`)).text)); const audit = await get('ops', '/audit-log'); assert.ok(!audit.text.includes('hr_record_updated') && !/SECRET/.test((await get('boss', '/audit-log')).text));
  });
  test('valid dates, unique employee numbers, no changes to one’s own or an administrator’s record by HR', async () => {
    assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.ann}`, { exitDate: '2019-01-01' })).status, 400); assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.ann}`, { employmentStatus: 'notice' })).status, 400); assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.bob}`, { employeeId: `${TAG}-7` })).status, 409);
    assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.ann}`, { managerId: U.ann })).status, 400); assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.hr}`, { joiningDate: '2001-01-01' })).status, 403); assert.equal((await call('hr', 'PATCH', `/hr/employees/${U.boss}`, { title: 'x' })).status, 403);
    ok(await call('hr', 'PATCH', `/hr/employees/${U.ann}`, { role: 'admin', department: 'finance' })); assert.deepEqual(await q('SELECT role, department FROM public.users WHERE id = $1', [U.ann]), [{ role: 'team', department: 'design' }], 'access is not an HR field');
  });
  test('documents: checked by content, private until shared, every opening by HR recorded', async () => {
    assert.equal((await upload('ann', PDF)).status, 403); assert.equal((await upload('hr', Buffer.from('<html><script>'))).status, 400); assert.equal((await upload('hr', Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]))).status, 413);
    const id = ok(await upload('hr', PDF), 201).id, open = who => get(who, `/hr/documents/${id}/download`);
    for (const who of ['ann', 'bob', 'head', 'ops', 'fin', 'view']) assert.equal((await open(who)).status, 404, who); assert.match((await open('hr')).text, /confidential test/); assert.ok((await q(`SELECT 1 FROM public.audit_log WHERE action = 'hr_document_opened' AND entity_id = $1`, [U.ann])).length);
    ok(await call('hr', 'PATCH', `/hr/documents/${id}`, { shared: true })); assert.equal((await open('ann')).status, 200); assert.equal((await open('bob')).status, 404); assert.equal(ok(await get('ann', '/hr/me')).documents.length, 1);
    ok(await call('hr', 'PATCH', `/hr/documents/${id}`, { removed: true })); assert.equal((await open('hr')).status, 404);
  });
  test('joining steps and the overview agree with the pages', async () => {
    ok(await post('hr', `/hr/employees/${U.ann}/checklist`, { kind: 'onboarding', titles: ['Laptop', 'Bank form'] }), 201); let o = ok(await get('hr', '/hr/overview')), c = o.checklists.find(x => x.id === U.ann); assert.deepEqual([c.total, c.done], [2, 0]);
    for (const s of ok(await get('hr', `/hr/employees/${U.ann}`)).steps) ok(await call('hr', 'PATCH', `/hr/checklist/${s.id}`, { done: true })); o = ok(await get('boss', '/hr/overview')); assert.ok(!o.checklists.some(x => x.id === U.ann));
    // Other test files clock their own people in at the same moment, so both pages are read together again if the counts moved in between; a real difference stays and fails.
    let present, listed; for (let n = 0; n < 6; n++) { const [a, t] = await Promise.all([get('hr', '/hr/overview'), get('hr', '/attendance/team')]); o = ok(a); present = o.attendance.present; listed = ok(t).people.filter(p => p.days.find(d => d.date === today)?.state === 'present').length; if (present === listed) break; await new Promise(r => setTimeout(r, 400)); }
    assert.equal(present, listed); assert.equal(o.staffing.reduce((n, s) => n + s.people, 0), o.people);
    const id = ok(await ask('cat', nextWorking(add(today, 3)))).data.id; assert.ok(ok(await get('hr', '/hr/overview')).pendingLeave.some(l => l.id === id)); ok(await decide('hr', id)); o = ok(await get('hr', '/hr/overview')); assert.ok(!o.pendingLeave.some(l => l.id === id) && o.upcoming.some(l => l.id === id)); await noLeave('cat');
  });
});

describe('expenses and recruitment', () => {
  test('a claim is private to its owner, Finance and leadership; decided by someone else; then marked reimbursed', async () => {
    const claim = { amount: 1250.5, category: 'travel', spentOn: today, purpose: 'Client visit', receiptRef: 'R-1' }; assert.equal((await post('ann', '/expenses', { ...claim, amount: -1 })).status, 400); assert.equal((await post('ann', '/expenses', { ...claim, receiptRef: '' })).status, 400); assert.equal((await post('ann', '/expenses', { ...claim, spentOn: add(today, 1) })).status, 400);
    const id = ok(await post('ann', '/expenses', claim), 201).id, sees = async who => ok(await get(who, '/expenses')).claims.some(c => c.id === id); assert.equal(await sees('ann'), true); assert.equal(await sees('fin'), true); assert.equal(await sees('boss'), true); for (const who of ['bob', 'head', 'hr', 'ops', 'view']) assert.equal(await sees(who), false, who);
    const go = (who, b) => post(who, `/expenses/${id}/decision`, b); for (const who of ['ann', 'hr', 'ops']) assert.equal((await go(who, { status: 'approved' })).status, 403); assert.equal((await go('fin', { status: 'reimbursed', note: 'x' })).status, 409); ok(await go('fin', { status: 'approved' })); assert.equal((await post('ann', `/expenses/${id}/withdraw`)).status, 409); ok(await go('fin', { status: 'reimbursed', note: 'UTR 1' }));
    const mine = ok(await post('fin', '/expenses', claim), 201).id; assert.equal((await post('fin', `/expenses/${mine}/decision`, { status: 'approved' })).status, 403, 'not their own');
  });
  test('recruitment is for HR and leadership; an outcome is final', async () => {
    for (const who of ['ann', 'head', 'ops', 'fin', 'view']) assert.equal((await get(who, '/recruitment')).status, 403, who);
    const o = ok(await post('hr', '/recruitment/openings', { title: `${TAG} Designer`, department: 'design', positions: 1 }), 201).id, c = ok(await post('hr', '/recruitment/candidates', { openingId: o, name: 'Test Person' }), 201).id, to = b => post('hr', `/recruitment/candidates/${c}/stage`, b);
    assert.equal((await to({ stage: 'interview' })).status, 400); ok(await to({ stage: 'interview', interviewAt: new Date().toISOString(), note: 'With the design lead' })); assert.equal((await to({ stage: 'rejected' })).status, 400); ok(await to({ stage: 'hired' })); assert.equal((await to({ stage: 'offer' })).status, 409);
    assert.equal(ok(await get('boss', '/recruitment')).candidates.find(x => x.id === c).events.length, 3); ok(await call('hr', 'PATCH', `/recruitment/openings/${o}`, { status: 'filled' })); assert.equal((await post('hr', '/recruitment/candidates', { openingId: o, name: 'Late' })).status, 409);
  });
});
