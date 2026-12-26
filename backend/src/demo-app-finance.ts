import { PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';
import { addDays, businessDay } from './lib/businessDate';

// Fictional billing details, invoices, payments and supplier bills for the ISOLATED demo database: every state once. No name, number or amount below is real.
// Runs once per database, so nothing a visitor changes is put back.
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const CEO = 1, COO = 2, FINANCE = 19;
// client, legal name, GST number, fee, billing day, scope, who pays for advertising
const PROFILES: [string, string, string | null, number | null, number, string, string][] = [
  ['LUMA', 'Lumina Eye Clinic LLP', '99ABCDE0001F1Z5', 55000, 1, 'Social media, ads and website care for three branches', 'client_pays'], ['IRON', 'IronForge Fitness Pvt Ltd', '99ABCDE0002F1Z5', 42000, 1, 'Ads and videos', 'client_pays'],
  ['BRPT', 'BrightPath Healthcare Trust', '99ABCDE0003F1Z5', 48000, 1, 'Social media and events', 'none'], ['LEXA', 'Lexicon Law Academy Pvt Ltd', '99ABCDE0004F1Z5', 30000, 5, 'Search ads and landing pages', 'billed_apart'],
  ['MRDN', 'Meridian Motors LLP', null, 36000, 10, 'Social media and showroom videos', 'client_pays'], ['NOVD', 'Nova Dental Studio', '99ABCDE0006F1Z5', 38000, 1, 'Ads and posts', 'client_pays'],
  ['VISN', 'Visionary Opticals Pvt Ltd', '99ABCDE0007F1Z5', 34000, 25, 'Ads for two branches', 'client_pays'], ['GRNT', 'Granite and Co Builders LLP', '99ABCDE0008F1Z5', 28000, 1, 'Website care', 'none'],
];
// this month's invoices: number, state in the ledger, paid, credited
const MONTH: [string, string, number, number][] = [['003', 'paid', 55000, 0], ['006', 'pending', 20000, 0], ['009', 'pending', 0, 0], ['012', 'pending', 0, 5000], ['018', 'cancelled', 0, 0], ['021', 'pending', 0, 0]];
const SETTLED = ['001', '002', '004', '005', '007', '008', '010', '011', '013', '014', '016', '017', '019', '020', '028', '029'];

export async function seedFinance(db: PoolClient, ins: Ins, { uid, U }: DemoTools) {
  if ((await db.query('SELECT 1 FROM public.billing_profiles LIMIT 1')).rowCount) return;
  const today = businessDay(), month = `${today.slice(0, 7)}-01`, ago = (d: number, h = 0) => `now() - interval '${d * 24 + h} hours'`, no = (n: string) => `DEMO-INV-${n}`, client = (c: string) => uid(`client:${c}`);
  for (const [i, [c, legal, gst, fee, day, scope, ads]] of PROFILES.entries()) await ins('billing_profiles', { client_id: client(c), legal_name: legal, gstin: gst, ledger_customer_id: `DEMO-CUST-${i + 1}`, cycle: 'monthly', fee, scope, ad_costs: ads, bill_day: day, updated_by: U(FINANCE) });
  const mirror = (n: string, status: string | null, paid: number | null, credited: number) => db.query(`UPDATE public.invoices SET source = 'demo', external_id = 'DEMO-' || invoice_number, total = amount_inr, status = COALESCE($2::invoice_status, status), paid = COALESCE($3, CASE WHEN status = 'paid' THEN amount_inr ELSE 0 END), credited = $4, checked_at = now() - interval '2 hours' WHERE invoice_number = $1 AND source = 'unchecked'`, [no(n), status, paid, credited]);
  for (const n of SETTLED) await mirror(n, null, null, 0); for (const [n, status, paid, credited] of MONTH) await mirror(n, status, paid, credited);
  // one invoice somebody looked up by hand a week ago (too old now); the remaining ones were never checked
  await db.query(`UPDATE public.invoices SET source = 'manual', total = amount_inr, checked_at = now() - interval '8 days', checked_by = $2 WHERE invoice_number = $1`, [no('015'), U(FINANCE)]);
  await ins('integration_runs', { id: uid('fin:run'), provider: 'zoho', mode: 'demo', ok: true, seen: 23, changed: 22, problems: JSON.stringify([{ ref: 'DEMO-INV-900', why: 'The customer "Orchid Fitness Studio" (DEMO-CUST-900) is not linked to a client' }]) }, { started_at: ago(0, 2), finished_at: ago(0, 2) });

  const done = (keys: string[], by = FINANCE, name = 'Finance') => JSON.stringify(Object.fromEntries(keys.map(k => [k, { by: U(by), name, at: new Date(Date.now() - 864e5).toISOString() }]))), first = ['entity', 'period', 'lines', 'advance'], fin = (await db.query('SELECT name FROM public.users WHERE id = $1', [U(FINANCE)])).rows[0]?.name;
  const preps: [string, string, string, string, number, number, string, string[]][] = [['visn', 'VISN', 'Visionary Opticals Pvt Ltd', 'Monthly fee', 34000, 0, 'submitted', first], ['lexa', 'LEXA', 'Lexicon Law Academy Pvt Ltd', 'Advertising costs, first half', 0, 18000, 'approved', [...first, 'tax']], ['luma', 'LUMA', 'Lumina Eye Clinic LLP', 'Camp website', 65000, 0, 'draft', ['entity']]];
  for (const [key, c, legal, title, fee, ads, status, checks] of preps) {
    const id = uid(`fin:prep:${key}`), sent = status !== 'draft', yes = status === 'approved'; let n = 0; const log = (kind: string, by: number, at: string, note: string | null = null) => ins('record_events', { id: uid(`fin:prep:${key}:${n++}`), preparation_id: id, kind, note, version: n, actor_id: U(by) }, { created_at: at });
    await ins('invoice_preparations', { id, client_id: client(c), month, title, legal_name: legal, fee, ad_costs: ads, checks: done(checks, FINANCE, fin), status, prepared_by: U(FINANCE), decided_by: yes ? U(CEO) : null, version: 3 }, { created_at: ago(3), ...(sent ? { submitted_at: ago(1, 4) } : {}), ...(yes ? { decided_at: ago(1, 1) } : {}) });
    await log('drafted', FINANCE, ago(3)); if (sent) await log('submitted', FINANCE, ago(1, 4)); if (yes) await log('approved', CEO, ago(1, 1));
  }
  // money that arrived: exact amount, a part, unknown payer, already matched but not yet in the ledger, an advance
  const RECEIPTS: [string, number, number, string, string, string | null, string | null][] = [['nova', 1, 38000, 'NOVA DENTAL STUDIO', 'NEFT DEMO 21 INV021', null, null], ['iron', 4, 10000, 'IRONFORGE FITNESS', 'UPI DEMO 4471', 'IRON', null], ['who', 6, 7500, 'S K TRADERS', 'IMPS DEMO 9027', null, null], ['brpt', 2, 48000, 'BRIGHTPATH HEALTHCARE', 'RTGS DEMO 5520', 'BRPT', null], ['lark', 9, 25000, 'T GEORGE', 'UPI DEMO 1188', null, 'Paid before the first invoice of a new client']];
  for (const [key, days, amount, payer, reference, c, advance] of RECEIPTS) {
    const id = uid(`fin:receipt:${key}`); await ins('payment_receipts', { id, received_on: addDays(today, -days), amount, payer, reference, reference_key: reference.toLowerCase().replace(/[^a-z0-9]+/g, ''), client_id: c ? client(c) : null, closed_as: advance ? 'advance' : null, close_note: advance, demo_group: 'fixture', recorded_by: U(FINANCE) }, { created_at: ago(days) });
    await ins('record_events', { id: uid(`fin:receipt:${key}:0`), receipt_id: id, kind: 'recorded', version: 1, actor_id: U(FINANCE) }, { created_at: ago(days) });
  }
  const paid = (await db.query('SELECT id FROM public.invoices WHERE invoice_number = $1', [no('009')])).rows[0]?.id;
  if (paid) { await ins('payment_matches', { id: uid('fin:match:brpt'), receipt_id: uid('fin:receipt:brpt'), invoice_id: paid, amount: 48000, confirmed_by: U(FINANCE) }, { confirmed_at: ago(1) }); await ins('record_events', { id: uid('fin:receipt:brpt:1'), receipt_id: uid('fin:receipt:brpt'), kind: 'matched', note: no('009'), version: 2, actor_id: U(FINANCE) }, { created_at: ago(1) }); await db.query('UPDATE public.payment_receipts SET version = 2 WHERE id = $1', [uid('fin:receipt:brpt')]); }

  // supplier, amount, purpose, bill number, due in days, state
  const BILLS: [string, string, number, string, string, number, string][] = [['camera', 'Shutter Hire Demo', 9500, 'Camera and lights for the camp film', 'SH-201', 4, 'submitted'], ['host', 'Cloudbox Demo', 6200, 'Hosting for client websites, one quarter', 'CB-77', -2, 'approved'], ['print', 'Quickprint Demo', 3400, 'Posters for the eye camp', 'QP-1130', -8, 'paid'], ['stock', 'Imagebank Demo', 15000, 'Yearly picture licence', 'IB-9', 12, 'returned']];
  for (const [key, vendor, amount, purpose, bill, due, status] of BILLS) {
    const id = uid(`fin:bill:${key}`), decided = status !== 'submitted', isPaid = status === 'paid', note = status === 'returned' ? 'Do we still use all five seats? Please check.' : null; let n = 0; const log = (kind: string, by: number, at: string, text: string | null = null) => ins('record_events', { id: uid(`fin:bill:${key}:${n++}`), vendor_payment_id: id, kind, note: text, version: n, actor_id: U(by) }, { created_at: at });
    await ins('vendor_payments', { id, vendor, amount, purpose, bill_number: bill, due_on: addDays(today, due), status, requested_by: U(COO), decided_by: decided ? U(CEO) : null, decision_note: note, paid_on: isPaid ? addDays(today, -3) : null, payment_ref: isPaid ? 'DEMO-PAY-3400' : null, paid_by: isPaid ? U(FINANCE) : null, version: 4, demo_group: 'fixture' }, { created_at: ago(6), submitted_at: ago(status === 'submitted' ? 0 : 6, 3), ...(decided ? { decided_at: ago(4) } : {}) });
    await log('submitted', COO, ago(6)); if (decided) await log(status === 'returned' ? 'returned' : 'approved', CEO, ago(4), note); if (isPaid) await log('paid', FINANCE, ago(3), 'DEMO-PAY-3400');
  }
}
