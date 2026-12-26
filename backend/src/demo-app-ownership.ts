import { PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';
import { addDays, businessDay } from './lib/businessDate';

// Fictional ownership, access and leaving records for the ISOLATED demo database. They show the cases that need action: a client without an owner, one without a backup,
// an owner on approved leave with cover accepted, asked and missing, accounts only one person can open, somebody who left but still has access, and a half-finished exit.
// Runs once per database, so nothing a visitor changes is put back. Every account number and address below is invented (reserved example domains).
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const CANNOT_SIGN_IN = 'DEMO-NO-PASSWORD'; // a marker, not a hash: no password matches it
const CEO = 1, COO = 2, LEAVER = 16, OWNER_AWAY = 17, LEFT = 22;

export async function seedOwnership(db: PoolClient, ins: Ins, { uid, U, tag }: DemoTools) {
  if ((await db.query(`SELECT 1 FROM public.access_accounts WHERE demo_group = 'fixture' LIMIT 1`)).rowCount) return;
  const today = businessDay(), d = (n: number) => addDays(today, n), cid = (code: string) => uid(`client:${code}`);

  // [client, owner, backup]; ZENA keeps its unconfirmed entry only, LEXA has no backup
  const OWNERS: [string, number, number | null][] = [['LUMA', 2, 17], ['VISN', 17, 2], ['IRON', 3, 17], ['BRPT', 3, 2], ['LEXA', 15, null], ['MRDN', 3, 17], ['GRNT', 17, 2], ['NOVD', 17, LEAVER], ['FRSH', 17, 15]];
  for (const [code, owner, backup] of OWNERS) {
    await db.query(`UPDATE public.client_assignments SET confirmed_at = now() - interval '40 days', confirmed_by = $3, effective_from = $4 WHERE client_id = $1 AND user_id = $2 AND function = 'account_owner' AND ended_at IS NULL`, [cid(code), U(owner), U(CEO), d(-40)]);
    if (backup) await ins('client_assignments', { id: uid(`backup:${code}`), client_id: cid(code), user_id: U(backup), function: 'backup_owner', assigned_by: U(CEO), confirmed_by: U(CEO), effective_from: d(-40) }, { confirmed_at: `now() - interval '40 days'` });
  }
  await ins('client_assignments', { id: uid('owner:old:VISN'), client_id: cid('VISN'), user_id: U(3), function: 'account_owner', assigned_by: U(CEO), confirmed_by: U(CEO), effective_from: d(-200), effective_to: d(-40), end_reason: 'Moved to other clients' }, { confirmed_at: `now() - interval '200 days'`, ended_at: `now() - interval '40 days'` });
  const PLANS: [string, string, string, string, number, number][] = [['LUMA', 'weekly', 'call', 'Lead numbers and next week’s posts', -3, 12], ['VISN', 'fortnightly', 'video', 'App progress for both branches', -9, 20], ['MRDN', 'monthly', 'meeting', 'Quarter plan and new campus', -46, -6], ['IRON', 'weekly', 'chat', 'Offer calendar', -2, 25]];
  for (const [code, frequency, channel, note, last, next] of PLANS) await ins('client_contact_plans', { client_id: cid(code), frequency, channel, note, last_contact_on: d(last), next_review_on: d(next), updated_by: U(COO) });

  const leave = (await db.query(`SELECT id, from_date, to_date FROM public.leave_requests WHERE user_id = $1 AND status = 'approved' AND from_date > $2 ORDER BY from_date LIMIT 1`, [U(OWNER_AWAY), today])).rows[0];
  if (leave) {
    const steps = (done: number) => JSON.stringify(['Client told who to contact', 'Open work explained', 'Files and links shared'].map((text, i) => ({ text, done: i < done }))), base = { leave_id: leave.id, owner_id: U(OWNER_AWAY), from_date: leave.from_date, to_date: leave.to_date, asked_by: U(COO) };
    await ins('client_cover', { id: uid('cover:VISN'), client_id: cid('VISN'), cover_id: U(COO), status: 'accepted', note: `${tag} The app review with the client is in this week.`, steps: steps(2), ...base }, { answered_at: `now() - interval '1 day'` });
    await ins('client_cover', { id: uid('cover:FRSH'), client_id: cid('FRSH'), cover_id: U(10), status: 'asked', note: `${tag} Only the weekend launch posts need attention.`, steps: steps(0), ...base }); // GRNT and NOVD have nobody yet
  }

  await ins('users', { id: U(LEFT), name: 'Rohit Bansal', email: 'rohit.bansal@demo.igt.local', role: 'team', department: 'performance_marketing', password_hash: CANNOT_SIGN_IN, must_change_password: false, is_active: false, account_status: 'disabled', color: '#64748B', employee_id: 'DEMO-022', title: 'Performance Marketer', is_demo: true, demo_group: 'fixture', deactivated_by: U(CEO) }, { deactivated_at: `now() - interval '20 days'` });
  await ins('employee_records', { user_id: U(LEFT), employment_status: 'exited', employment_type: 'full_time', joining_date: d(-500), exit_date: d(-20), exit_reason: 'Resigned', updated_by: U(18) });

  type P = number | string | null; // an employee, somebody outside, or nobody
  const who = (key: string, p: P) => ({ [`${key}_user_id`]: typeof p === 'number' ? U(p) : null, [`${key}_name`]: typeof p === 'string' ? p : null });
  const ACCOUNTS: [string, string | null, string, string, string, [string | null, P], [string | null, P], P, number | null, number | null, [P, string][]][] = [
    // key, client, platform, name, public id, owner, billing, second admin, checked, next check, who can open it
    ['luma-ads', 'LUMA', 'google_ads', 'Lumina search ads', '000-000-0101', ['client', 'Anita Joseph'], ['client', 'Anita Joseph'], 8, -12, 78, [[8, 'admin'], [9, 'editor'], ['Anita Joseph', 'admin']]],
    ['luma-web', 'LUMA', 'website', 'Lumina website', 'https://lumina.example', ['client', 'Anita Joseph'], ['agency', 2], 12, -30, 60, [[11, 'admin'], [12, 'admin']]],
    ['visn-meta', 'VISN', 'meta_ads', 'Visionary Meta ads', 'act_000000000202', ['client', 'Arvind Nair'], ['client', 'Arvind Nair'], null, -25, 65, [[9, 'admin']]],
    ['iron-meta', 'IRON', 'meta_ads', 'IronForge Meta ads', 'act_000000000303', ['client', 'Kabir Anand'], ['client', 'Kabir Anand'], 8, -100, 5, [[LEFT, 'admin'], [8, 'admin']]],
    ['brpt-domain', 'BRPT', 'domain', 'BrightPath domain', 'brightpath.example', ['client', null], [null, null], null, null, null, [[11, 'admin'], [13, 'admin']]],
    ['frsh-host', 'FRSH', 'hosting', 'FreshCrate hosting', 'freshcrate.example', ['vendor', 'Sample Hosting Co'], ['agency', 19], 12, -120, -15, [[11, 'admin'], [12, 'editor']]],
    ['novd-ads', 'NOVD', 'google_ads', 'Nova search ads', '000-000-0404', ['client', 'Clinic manager'], ['client', 'Clinic manager'], LEAVER, -20, 70, [[LEAVER, 'admin'], [9, 'editor']]],
    ['novd-crm', 'NOVD', 'crm', 'Nova enquiry CRM', 'crm.novadental.example', ['client', 'Clinic manager'], ['client', 'Clinic manager'], null, -20, 70, [['Clinic manager', 'admin'], [17, 'admin'], [LEAVER, 'editor']]],
    ['grnt-drive', 'GRNT', 'drive', 'Granite project photos', 'https://drive.example/granite', ['agency', 17], [null, null], 2, -8, 82, [[17, 'admin'], [2, 'admin'], [21, 'editor']]],
    ['igt-domain', null, 'domain', 'Demo Agency domain', 'demo-agency.example', ['agency', CEO], ['agency', 19], 20, -15, 75, [[CEO, 'admin'], [20, 'admin']]],
  ];
  for (const [key, code, platform, label, identifier, [op, o], [bp, b], second, checked, next, people] of ACCOUNTS) {
    await ins('access_accounts', { id: uid(`access:${key}`), demo_group: 'fixture', client_id: code ? cid(code) : null, platform, label, identifier, owner_party: op, ...who('owner', o), billing_party: bp, ...who('billing', b), ...who('secondary', second),
      last_verified_on: checked === null ? null : d(checked), verified_by: checked === null ? null : U(20), next_review_on: next === null ? null : d(next), evidence: checked === null ? null : 'Compared with the people list inside the account', vault_reference: key === 'luma-ads' ? 'Demo vault: Lumina ads' : null, created_by: U(20) });
    for (const [p, level] of people) await ins('access_grants', { id: uid(`grant:${key}:${p}`), account_id: uid(`access:${key}`), user_id: typeof p === 'number' ? U(p) : null, person_name: typeof p === 'string' ? p : null, level, granted_by: U(20) });
  }

  const exit = (await db.query('SELECT exit_date FROM public.employee_records WHERE user_id = $1', [U(LEAVER)])).rows[0]?.exit_date;
  if (exit) {
    await ins('offboardings', { id: uid('offboarding:16'), user_id: U(LEAVER), last_day: exit, started_by: U(18), previous_status: 'confirmed' });
    await db.query(`UPDATE public.employee_checklist SET critical = true WHERE user_id = $1 AND kind = 'offboarding' AND title IN ('Client handover notes', 'Return laptop')`, [U(LEAVER)]);
  }
}
