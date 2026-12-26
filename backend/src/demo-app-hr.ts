import { types, type PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';
import { addDays, addMonths, businessDay, eachDay, indiaInstant } from './lib/businessDate';
import { countedDays, holidayOn, isWeeklyOff, leaveYearOf, loadPolicy } from './lib/hrPolicy';
import { addLedger, LeaveError, postLeave, restoreLeave, splitLeave, storeSplit, syncLeave } from './lib/leave';
import { approvalTotals, monthOf, Person, PERSON_SQL } from './lib/attendance';

// HR records for the ISOLATED demo database: company rules, employee records, two months of attendance, leave with a ledger, corrections, timesheets,
// expenses and recruitment. Everything is fictional. The rules here are examples for the demo and say nothing about the real company's policy.
// Leave goes through the same functions the application uses, so every demo balance adds up. Runs once per database; later runs leave people's changes alone.
types.setTypeParser(1082, v => v); // calendar days stay plain 'YYYY-MM-DD' text, as in the application's own connection
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const FICTIONAL = 'Fictional rule for the demo, not a company policy';
const CEO = 1, HR = 18, FINANCE = 19;

/** A small valid one-page PDF. */
function pdf(text: string): Buffer {
  const body = `BT /F1 16 Tf 60 760 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at: number[] = [];
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

export async function seedHr(db: PoolClient, ins: Ins, { uid, U, tag }: DemoTools) {
  if ((await db.query('SELECT 1 FROM public.employee_records WHERE user_id = $1', [U(CEO)])).rowCount) return;
  const today = businessDay(), thisMonth = `${today.slice(0, 7)}-01`, lastMonth = addMonths(thisMonth, -1), year = leaveYearOf(today, 4);
  const names = new Map((await db.query('SELECT id, name FROM public.users')).rows.map(r => [r.id, r.name as string])), who = (n: number) => ({ id: U(n), name: names.get(U(n))! });

  // ---- rules ----
  const RULES: Record<string, unknown> = {
    work_start: '10:00', grace_minutes: 10, work_end: '18:00', full_day_minutes: 420, shifts: [{ id: 'early', name: 'Early shift', start: '08:00', end: '16:00', grace: 10 }], weekly_off: { days: [0], saturdays: [2, 4] },
    holidays: [{ date: addDays(thisMonth, 2), name: 'Demo festival' }, { date: addDays(addMonths(thisMonth, 1), 25), name: 'Demo national day' }], no_record_unpaid: false, leave_year_start: 4, leave_tracking_from: year, count_off_days: false, heads_decide_leave: true, heads_decide_attendance: true,
    leave_types: [['casual', 'Casual leave', true, 8, 'yearly', 0], ['sick', 'Sick leave', true, 6, 'yearly', 0], ['earned', 'Earned leave', true, 12, 'monthly', 10], ['lwp', 'Leave without pay', false, 0, 'yearly', 0]].map(([code, name, paid, yearlyDays, accrual, carryMax]) => ({ code, name, paid, yearlyDays, accrual, carryMax, carryMonths: null, active: true })),
  };
  for (const [key, value] of Object.entries(RULES)) await db.query('INSERT INTO public.hr_policies (key, value, approved_by, approved_at, source) VALUES ($1, $2, $3, now(), $4) ON CONFLICT (key) DO UPDATE SET value = $2, approved_by = $3, approved_at = now(), source = $4', [key, JSON.stringify(value), U(CEO), FICTIONAL]);
  await db.query(`INSERT INTO public.hr_policies (key, proposed, proposed_by, proposed_at, proposed_note, source) VALUES ('heads_decide_timesheets', 'true', $1, now(), 'Heads know the work best', $2) ON CONFLICT (key) DO NOTHING`, [U(HR), FICTIONAL]);
  const p = await loadPolicy(db), working = (d: string) => !isWeeklyOff(p, d) && !holidayOn(p, d), workday = (d: string, step: number) => { while (!working(d)) d = addDays(d, step); return d; };
  const back = (n: number) => { let d = workday(addDays(today, -1), -1); while (--n > 0) d = workday(addDays(d, -1), -1); return d; }; // the n-th working day before today

  // ---- records ----
  const joined = (n: number) => (n === 21 ? addDays(lastMonth, 9) : n === 13 ? addMonths(thisMonth, -4) : `${2025 - (n % 5)}-${String((n % 12) + 1).padStart(2, '0')}-05`);
  for (let n = 1; n <= 21; n++) {
    const leaving = n === 16;
    await ins('employee_records', { user_id: U(n), employment_status: leaving ? 'notice' : n === 21 || n === 13 ? 'probation' : 'confirmed', employment_type: n === 21 ? 'intern' : 'full_time', joining_date: joined(n) < today ? joined(n) : addDays(today, -200), exit_date: leaving ? addDays(today, 27) : null,
      exit_reason: leaving ? 'Moving to another city' : null, shift_id: n === 9 ? 'early' : null, hr_note: n === 13 ? `${tag} Probation review next month.` : null, updated_by: U(HR) });
    await db.query('UPDATE public.users SET created_at = LEAST(created_at, $2::date) WHERE id = $1', [U(n), joined(n)]);
  }
  const steps = async (n: number, kind: string, done: number, list: string[]) => { for (const [i, title] of list.entries()) await ins('employee_checklist', { id: uid(`step:${n}:${kind}:${i}`), user_id: U(n), kind, title, position: i, due_date: addDays(today, i < done ? -5 : 3 + i), done_by: i < done ? U(HR) : null }, { done_at: i < done ? `now() - interval '4 days'` : 'NULL' }); };
  await steps(21, 'onboarding', 3, ['Signed offer letter', 'Identity proof', 'Laptop handed over', 'Bank details form', 'Team introduction', 'First-week review']);
  await steps(16, 'offboarding', 1, ['Resignation accepted', 'Client handover notes', 'Return laptop', 'Exit interview', 'Close accounts']);
  const DOCS: [number, string, string, boolean][] = [[5, 'contract', 'Offer letter', true], [5, 'identity', 'Identity proof', false], [12, 'contract', 'Appointment letter', true], [21, 'contract', 'Internship letter', true], [21, 'identity', 'College identity card', false], [16, 'exit', 'Resignation letter', false], [18, 'policy', 'Leave policy sample', true]];
  for (const [n, category, title, shared] of DOCS) { const data = pdf(`DEMO - ${title} - fictional document`); await ins('employee_documents', { id: uid(`doc:${n}:${title}`), user_id: U(n), category, title, file_name: `demo-${title.toLowerCase().replace(/ /g, '-')}.pdf`, mime_type: 'application/pdf', size_bytes: data.length, file_data: data, shared_with_employee: shared, uploaded_by: U(HR) }); }

  // ---- leave ----
  for (let n = 1; n <= 21; n++) await syncLeave(db, U(n), p);
  const decideSplit = async (id: number, n: number, type: string, from: string, to: string, part: string, status: string) => {
    try {
      const s = await splitLeave(db, U(n), p, { type, from, to, part, id });
      await storeSplit(db, id, s);
      if (status === 'approved' || status === 'cancelled') await postLeave(db, { id, user_id: U(n), type }, p, s, who(HR), `Approved leave, ${from === to ? from : `${from} to ${to}`}`);
    } catch (e) { if (!(e instanceof LeaveError)) throw e; } // the date the base seed chose is a day off
  };
  await addLedger(db, { userId: U(9), type: 'casual', entry: 'adjustment', days: -8, date: addDays(year, 1), reason: 'Leave taken before this demo began', actorId: U(HR), actorName: who(HR).name });
  await addLedger(db, { userId: U(2), type: 'earned', entry: 'opening', days: 4.5, date: year, period: 'opening', reason: 'Balance from the old register', actorId: U(HR), actorName: who(HR).name });
  for (const r of (await db.query(`SELECT * FROM public.leave_requests WHERE reason LIKE $1 ORDER BY id`, [`${tag}%`])).rows) {
    await decideSplit(r.id, Number(r.user_id.slice(-2)), r.type, r.from_date, r.to_date, r.day_part, r.status);
    if (r.status === 'approved') await db.query(`UPDATE public.leave_requests SET decided_by = $2, decided_at = now() - interval '3 days' WHERE id = $1`, [r.id, U(HR)]);
  }
  const later = (n: number) => workday(addDays(today, n), 1);
  const LEAVES: [number, string, string, string, string, string, string, string?][] = [ // person, type, from, to, part, reason, status, note
    [9, 'casual', later(9), workday(addDays(later(9), 1), 1), 'full', 'Sister’s wedding', 'pending'], [7, 'casual', later(5), later(5), 'first_half', 'Bank appointment', 'pending'], [12, 'sick', back(4), back(4), 'second_half', 'Dentist', 'approved'],
    [15, 'lwp', back(7), back(7), 'full', 'Personal work', 'approved'], [14, 'casual', later(3), later(3), 'full', 'Day trip', 'rejected', 'Client presentation on that day'], [10, 'earned', later(12), workday(addDays(later(12), 1), 1), 'full', 'Family visit', 'cancelled', 'Trip postponed'],
    [18, 'casual', later(8), later(8), 'full', 'House shifting', 'pending'], [11, 'earned', later(14), workday(addDays(later(14), 2), 1), 'full', 'Trek', 'approved'], [17, 'earned', later(5), workday(addDays(later(5), 1), 1), 'full', 'Family function', 'approved'], [3, 'earned', addDays(workday(addDays(lastMonth, 8), 1), 0), workday(addDays(lastMonth, 10), 1), 'full', 'Hometown visit', 'approved'],
  ];
  for (const [n, type, from, to, part, reason, status, note] of LEAVES) {
    const decided = status !== 'pending', manager = n === HR ? CEO : HR;
    const id = (await db.query(`INSERT INTO public.leave_requests (user_id, user_name, type, from_date, to_date, day_part, reason, reporting_manager, status, decided_by, decided_at, decision_note, cancelled_by, cancelled_at, cancel_reason, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9::text, CASE WHEN $9::text IS NOT NULL THEN now() - interval '1 day' END, $10, $11::text, CASE WHEN $11::text IS NOT NULL THEN now() END, $12, now() - interval '3 days') RETURNING id`,
      [U(n), who(n).name, type, from, to, part, `${tag} ${reason}`, status, decided ? U(manager) : null, status === 'rejected' ? note : null, status === 'cancelled' ? U(n) : null, status === 'cancelled' ? note : null])).rows[0].id;
    await decideSplit(id, n, type, from, to, part, status);
    if (status === 'cancelled') await restoreLeave(db, { id, user_id: U(n), type }, who(n), `Cancelled: ${note}`);
  }

  // ---- attendance from the start of last month ----
  const away = new Set((await db.query(`SELECT user_id, from_date, to_date FROM public.leave_requests WHERE status = 'approved' AND day_part = 'full' AND from_date <= $1`, [today])).rows.flatMap(l => countedDays(p, l.from_date, l.to_date, 'full').map(d => `${l.user_id}:${d.date}`)));
  await db.query(`DELETE FROM public.attendance_logs a USING public.leave_requests l WHERE l.user_id = a.user_id AND l.status = 'approved' AND l.day_part = 'full' AND a.date BETWEEN l.from_date AND l.to_date`);
  await db.query(`UPDATE public.attendance_logs SET late_minutes = CASE WHEN status = 'late' THEN 20 ELSE 0 END, early_minutes = 0`);
  await db.query(`UPDATE public.attendance_logs SET status = 'late', late_minutes = floor(extract(epoch FROM clock_in - (date + time '08:00')::timestamptz) / 60) WHERE user_id = $1`, [U(9)]); // the early shift: the base demo clocks this person in at the normal hour
  await db.query(`UPDATE public.attendance_logs SET clock_in = (date + time '07:55')::timestamptz, clock_out = CASE WHEN clock_out IS NOT NULL THEN (date + time '16:20')::timestamptz END, status = 'present', late_minutes = 0 WHERE user_id = $1 AND date <> $2`, [U(9), back(2)]);
  const missedDays: Record<string, [number, string]> = { a: [5, back(2)], b: [12, back(6)], c: [15, back(3)] }, gone: [number, string][] = [[21, back(8)], [13, back(5)]];
  for (let n = 1; n <= 21; n++) for (const [i, d] of eachDay(lastMonth, addDays(today, -1)).entries()) {
    if (!working(d) || away.has(`${U(n)}:${d}`) || d < joined(n) || gone.some(([k, x]) => k === n && x === d)) continue;
    const roll = (n * 7 + i * 5) % 23, late = roll === 3 || (n === 7 && roll < 5) ? 15 + ((n + i) % 4) * 10 : 0, early = roll === 11 ? 35 : 0, base = n === 9 ? 480 : 600;
    const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, start = late ? base + late : base - 5 - ((n + i) % 20), end = early ? base + 480 - early : base + 480 + 10 + ((n * 3 + i) % 40);
    const id = uid(`hr-att:${n}:${d}`), had = (await db.query('SELECT id FROM public.attendance_logs WHERE user_id = $1 AND date = $2', [U(n), d])).rows[0];
    if (!had) await ins('attendance_logs', { id, user_id: U(n), date: d, clock_in: indiaInstant(d, hhmm(start)), clock_out: indiaInstant(d, hhmm(end)), status: late ? 'late' : 'present', late_minutes: late, early_minutes: early });
    const rest = 30 + ((n + i) % 3) * 10;
    await ins('attendance_breaks', { id: uid(`hr-brk:${n}:${d}`), attendance_id: had?.id ?? id, user_id: U(n), break_start: indiaInstant(d, hhmm(base + 190)), break_end: indiaInstant(d, hhmm(base + 190 + rest)) });
  }
  const punch = async (n: number, d: string) => (await db.query(`UPDATE public.attendance_logs SET clock_out = clock_in + interval '8 hours', status = 'auto_closed', early_minutes = NULL WHERE user_id = $1 AND date = $2 RETURNING id, clock_in`, [U(n), d])).rows[0];
  const correction = (n: number, d: string, log: any, reason: string, extra: Record<string, any> = {}) => ins('attendance_corrections', { id: uid(`fix:${n}:${d}`), user_id: U(n), date: d, attendance_id: log?.id ?? null, clock_in: log?.clock_in ?? indiaInstant(d, '10:00'), clock_out: indiaInstant(d, '18:20'), reason, original_in: log?.clock_in ?? null, requested_by: U(n), ...extra });
  await correction(5, missedDays.a[1], await punch(...missedDays.a), 'Forgot to clock out after the shoot'); await punch(...missedDays.b);
  const fixed = await punch(...missedDays.c); await correction(15, missedDays.c[1], fixed, 'Client meeting ran late, no clock-out', { status: 'approved', decided_by: U(HR), decided_at: new Date(), decision_note: 'Checked with the client calendar' });
  if (fixed) await db.query(`UPDATE public.attendance_logs SET clock_out = $2, status = 'present', late_minutes = 0, early_minutes = 0, corrected_at = now() WHERE id = $1`, [fixed.id, indiaInstant(missedDays.c[1], '18:20')]);
  await correction(13, gone[1][1], null, 'Worked from the client office, could not clock in');
  // Last month is approved for part of the team
  const people = (await db.query(`SELECT ${PERSON_SQL}, er.shift_id FROM public.users u LEFT JOIN public.employee_records er ON er.user_id = u.id WHERE u.id = ANY($1)`, [[2, 4, 6, 8, 11, 17, 19].map(U)])).rows as Person[];
  for (const [id, m] of await monthOf(db, people, lastMonth.slice(0, 7), p)) await ins('attendance_months', { user_id: id, month: lastMonth, totals: JSON.stringify(approvalTotals(m.totals)), approved_by: U(HR) });

  // ---- timesheets: last week's timers and other work ----
  const week = addDays(today, -7 - ((new Date(today).getUTCDay() + 6) % 7)), SHEETS: [number, string, string, string | null, string?][] = [[12, 'web-rel', 'Release support', 'submitted'], [5, 'poster-fix', 'Photo selection for posters', 'submitted'], [7, 'tour-col', 'Footage backup', 'approved'], [10, 'soc-plan', 'Community messages', 'returned', 'Please add the client for the messages.'], [21, 'int-notes', 'Training: office tools', null]];
  for (const [n, task, other, status, note] of SHEETS) {
    let total = 0;
    for (let i = 0; i < 5; i++) {
      const d = addDays(week, i); if (!working(d) || away.has(`${U(n)}:${d}`)) continue;
      const min = 25 + ((n + i) % 3) * 10, extra = 45 + (i % 2) * 30, wrong = i === 1 && status === 'submitted'; total += extra + (wrong ? 25 : min);
      await ins('time_logs', { id: uid(`sheet:${n}:${i}`), task_id: uid(`work:${task}`), user_id: U(n), duration_minutes: wrong ? 180 : min, note: `${tag} logged work`, started_at: indiaInstant(d, '11:00'), ended_at: new Date(indiaInstant(d, '11:00').getTime() + (wrong ? 180 : min) * 60_000), corrected_minutes: wrong ? 25 : null, correction_reason: wrong ? 'Timer kept running through lunch' : null });
      await ins('work_entries', { id: uid(`other:${n}:${i}`), user_id: U(n), date: d, minutes: extra, description: i % 2 ? other : 'Team meeting', client_id: i % 2 && n !== 21 ? uid('client:LUMA') : null });
    }
    if (status) await ins('timesheets', { id: uid(`ts:${n}`), user_id: U(n), week_start: week, status, minutes: total, decided_by: status === 'submitted' ? null : U(17), decided_at: status === 'submitted' ? null : new Date(), decision_note: note ?? null });
  }

  // ---- expenses and recruitment ----
  const CLAIMS: [number, number, string, number, string, string, string?][] = [[5, 1240, 'travel', 1, 'Cab to the Lumina photo shoot', 'pending'], [14, 2860.5, 'meals', 4, 'Lunch with a prospective client', 'approved'], [15, 780, 'travel', 9, 'Train to the client office', 'reimbursed'], [10, 1999, 'software', 6, 'Caption tool subscription', 'rejected', 'The company already has a licence'], [19, 450, 'office', 2, 'Courier of signed papers', 'pending'], [21, 320, 'travel', 1, 'Bus pass for site visits', 'pending']];
  for (const [i, [n, amount, category, ago, purpose, status, note]] of CLAIMS.entries()) await ins('expense_claims', { id: uid(`claim:${i}`), user_id: U(n), amount_inr: amount, category, spent_on: addDays(today, -ago), purpose: `${purpose} (demo)`, receipt_ref: `DEMO-R${i + 1}`, status, decided_by: status === 'pending' ? null : U(n === FINANCE ? CEO : FINANCE), decided_at: status === 'pending' ? null : new Date(), decision_note: note ?? null,
    reimbursed_at: status === 'reimbursed' ? new Date() : null, reimbursement_ref: status === 'reimbursed' ? 'DEMO-PAY-1' : null });
  const JOBS: [string, string, number, string][] = [['Graphic Designer', 'design', 2, 'open'], ['Performance Marketing Executive', 'performance_marketing', 1, 'open'], ['Office Assistant', 'operations', 1, 'on_hold']];
  for (const [i, [title, department, positions, status]] of JOBS.entries()) await ins('job_openings', { id: uid(`job:${i}`), title, department, positions, status, description: `${tag} Fictional opening`, created_by: U(HR) });
  const PEOPLE: [number, string, string[], string?][] = [[0, 'Ritu Fernandes', ['applied', 'screening', 'interview'], 'Portfolio is strong'], [0, 'Manoj Kurup', ['applied']], [0, 'Swati Bose', ['applied', 'screening', 'interview', 'offer', 'hired'], 'Joins next month'], [1, 'Faisal Rahman', ['applied', 'screening'], 'Call on Monday'], [1, 'Divya Raghavan', ['applied', 'rejected'], 'Looking for a remote role']];
  for (const [i, [job, name, stages, note]] of PEOPLE.entries()) {
    const id = uid(`cand:${i}`), soon = workday(addDays(today, 2), 1);
    await ins('candidates', { id, opening_id: uid(`job:${job}`), name, email: `candidate${i + 1}@example.com`, source: i % 2 ? 'Job portal' : 'Referral', stage: stages.at(-1), interview_at: stages.includes('interview') ? indiaInstant(stages.at(-1) === 'interview' ? soon : back(6), '15:00') : null, created_by: U(HR) });
    for (const [k, stage] of stages.entries()) await ins('candidate_events', { id: uid(`cande:${i}:${k}`), candidate_id: id, stage, note: k === stages.length - 1 ? note ?? null : null, actor_id: U(HR) }, { created_at: `now() - interval '${(stages.length - k) * 2} days'` });
  }
}
