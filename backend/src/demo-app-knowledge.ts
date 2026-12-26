import { PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';
import { addDays, businessDay } from './lib/businessDate';
import { digestOf, factsFor } from './lib/dailyReport';
import { PERSON_SQL } from './lib/attendance';

// Fictional documents and confirmed daily reports for the ISOLATED demo database. The texts are examples of the format, not approved company rules: each says so.
// Runs once per database, so nothing a visitor changes is put back.
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const CEO = 1, COO = 2, DESIGN = 4, VIDEO = 6, ADS = 8, DEV = 11, HR = 18, FIN = 19;
const SAMPLE = '_Example text for the demo. It is not an approved company rule._';
type V = { status: string; by: number; day: number; decided?: number; note?: string; body: string };
type D = { key: string; title: string; category: string; department?: string; client?: string; audience?: string; owner: number; review: number; versions: V[]; returned?: string };
const DOCS: D[] = [
  { key: 'onboarding', title: 'Starting work with a new client', category: 'sop', owner: COO, review: 120, versions: [{ status: 'published', by: 17, decided: COO, day: -60, body: `${SAMPLE}\n\n# Before the first meeting\n\n1. Name the owner and the backup on the client page.\n2. Write down which services were agreed and from which day.\n3. Ask for access to each account. Record it in the access register, never a password.\n\n# First week\n\n- Hold the kick-off meeting and write down every promise as a commitment.\n- Create the project and its first milestones.\n- Show the client who to call when the owner is away.` }] },
  { key: 'review', title: 'How creative work is reviewed', category: 'sop', department: 'design', owner: DESIGN, review: 90, versions: [
    { status: 'superseded', by: 5, decided: DESIGN, day: -70, body: `${SAMPLE}\n\n# Review\n\n- One person checks the finished design.\n- Send it to the client.` },
    { status: 'published', by: 5, decided: DESIGN, day: -20, note: 'A second look at spelling and prices', body: `${SAMPLE}\n\n# Before you send it for review\n\n- Check names, prices and dates against the brief.\n- Use the current logo of the client.\n- Add the file or the link to the task.\n\n# The review\n\n1. One colleague reads every word.\n2. The head of design approves or says what has to change.\n3. Only then the client sees it.` }] },
  { key: 'recharge', title: 'Asking for an ad account recharge', category: 'sop', department: 'performance_marketing', owner: ADS, review: 60, versions: [{ status: 'review', by: 9, day: -1, note: 'First version', body: `${SAMPLE}\n\n# When to ask\n\n- The balance covers only a few more days at the current spend.\n\n# What the request says\n\n1. Client, branch and ad account.\n2. The balance you saw and when you saw it.\n3. The amount and the reason.\n\nA person makes the payment. IGT OS never pays by itself.` }] },
  { key: 'billing', title: 'Checks before an invoice is sent', category: 'template', department: 'finance', audience: 'managers', owner: FIN, review: 45, versions: [{ status: 'published', by: FIN, decided: COO, day: -40, body: `${SAMPLE}\n\n# Checklist\n\n- The right legal name and billing address.\n- The right month and services.\n- Agency fee and advertising cost are separate lines.\n- Advances and credit notes are taken into account.\n- The accountant has checked the tax.` }] },
  { key: 'access', title: 'Giving and removing access', category: 'sop', owner: COO, review: -6, versions: [{ status: 'published', by: 17, decided: COO, day: -190, body: `${SAMPLE}\n\n# Giving access\n\n- Ask in Approvals and say why.\n- Give the lowest level that is enough.\n\n# When somebody leaves\n\n- Remove their access on the last working day.\n- Hand over the clients before that day.` }] },
  { key: 'meeting', title: 'After a client meeting', category: 'template', owner: 17, review: 150, versions: [{ status: 'published', by: 17, decided: COO, day: -30, body: `${SAMPLE}\n\n# On the same day\n\n- What was decided, and by whom.\n- What we promised, who answers for it and until when.\n- Which tasks follow from it.\n- What is still unclear.` }] },
  { key: 'luma', title: 'Lumina Eye Clinic: what to watch out for', category: 'client', client: 'LUMA', owner: 10, review: 75, versions: [{ status: 'published', by: 10, decided: COO, day: -25, body: `${SAMPLE}\n\n- Every branch has its own phone number. Check it on each post.\n- No pictures of patients and no before-and-after pictures.\n- The clinic answers on weekdays before noon.` }] },
  { key: 'editing', title: 'Training: subtitles that can be read on a phone', category: 'training', department: 'video', owner: VIDEO, review: 200, returned: 'Please add an example of a good line length', versions: [{ status: 'draft', by: 7, day: -4, body: `${SAMPLE}\n\n# Subtitles\n\n- Two lines at most.\n- Keep them away from the buttons at the bottom of the screen.` }] },
  { key: 'release', title: 'Putting a website online', category: 'guide', department: 'development', owner: DEV, review: 100, versions: [{ status: 'published', by: 12, decided: DEV, day: -15, body: `${SAMPLE}\n\n1. All tests of the release are done and written down.\n2. The client has seen the staging version.\n3. A backup exists and somebody has tried to restore it.\n4. Somebody watches the site for one hour afterwards.` }] },
  { key: 'attendance', title: 'Attendance and leave in short', category: 'policy', owner: HR, review: 180, versions: [{ status: 'published', by: HR, decided: CEO, day: -50, body: `${SAMPLE}\n\n- Clock in when you start and clock out when you stop.\n- Ask for leave before the day, with a reason.\n- The rules that count are the approved ones on the HR page.` }] },
];

export async function seedKnowledge(db: PoolClient, ins: Ins, { uid, U }: DemoTools) {
  if ((await db.query(`SELECT 1 FROM public.knowledge_documents WHERE demo_group = 'fixture' LIMIT 1`)).rowCount) return;
  const today = businessDay(), ago = (days: number, hours = 0) => `now() - interval '${-days * 24 - hours} hours'`;
  for (const d of DOCS) {
    const id = uid(`document:${d.key}`), first = d.versions[0]; let n = 0;
    await ins('knowledge_documents', { id, demo_group: 'fixture', title: d.title, category: d.category, department: d.department ?? null, client_id: d.client ? uid(`client:${d.client}`) : null, audience: d.audience ?? 'everyone', owner_id: U(d.owner), review_on: addDays(today, d.review), created_by: U(first.by) }, { created_at: ago(first.day), updated_at: ago(d.versions[d.versions.length - 1].day) });
    const log = (kind: string, by: number, version: number, day: number, hours: number, note: string | null = null) => ins('record_events', { id: uid(`event:${id}:${n++}`), document_id: id, kind, note, version, actor_id: U(by) }, { created_at: ago(day, hours) });
    for (const [i, v] of d.versions.entries()) {
      const live = ['published', 'superseded'].includes(v.status);
      await ins('knowledge_versions', { id: uid(`version:${d.key}:${i + 1}`), document_id: id, version: i + 1, body: v.body, change_note: v.note ?? null, effective_on: live ? addDays(today, v.day) : null, status: v.status, created_by: U(v.by), decided_by: v.decided ? U(v.decided) : null },
        { created_at: ago(v.day), ...(v.status !== 'draft' ? { submitted_at: ago(v.day, 1) } : {}), ...(live ? { published_at: ago(v.day, 3) } : {}) });
      await log('drafted', v.by, i + 1, v.day, 0); if (v.status !== 'draft' || d.returned) await log('submitted', v.by, i + 1, v.day, 1);
      if (d.returned) await log('returned', d.owner, i + 1, v.day, 5, d.returned); if (live) await log('published', v.decided!, i + 1, v.day, 3);
    }
  }
  // ---- daily reports: a marketer, a designer and a developer confirmed their last recorded day; everybody else is left as it is ----
  await db.query('UPDATE public.daily_report_settings SET starts_on = LEAST(starts_on, $1::date)', [addDays(today, -10)]);
  for (const [n, note] of [[9, 'The new ad texts wait for the client’s prices.'], [5, null], [12, 'Tested on two phones; the other two follow tomorrow.']] as [number, string | null][]) {
    const day = (await db.query(`SELECT max((created_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS d FROM public.audit_log WHERE actor_id = $1 AND action = 'task_status_change' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2 AND $3`, [U(n), addDays(today, -7), addDays(today, -1)])).rows[0].d; if (!day) continue;
    const person = (await db.query(`SELECT ${PERSON_SQL} FROM public.users u LEFT JOIN public.employee_records er ON er.user_id = u.id WHERE u.id = $1`, [U(n)])).rows, facts = (await factsFor(db, person, day)).get(U(n))!;
    await db.query(`INSERT INTO public.daily_reports (user_id, day, version, facts, digest, note, confirmed_at) VALUES ($1, $2, 1, $3, $4, $5, ($2::date + time '18:10') AT TIME ZONE 'Asia/Kolkata')`, [U(n), day, JSON.stringify(facts), digestOf(facts), note]);
  }
}
