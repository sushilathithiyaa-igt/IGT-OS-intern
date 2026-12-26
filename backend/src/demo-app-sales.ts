import { PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';
import { addDays, addMonths, businessDay } from './lib/businessDate';

// Fictional prospects for the ISOLATED demo database: one at every stage, late, quiet, due today, won and not set up, lost for several reasons, and one with a developer as owner.
// Runs once per database, so nothing a visitor changes is put back. No company, person, number or amount below is real.
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const CEO = 1, LEAD = 14, MANAGER = 15, DEVELOPER = 11;
// key, company, contact, city, source, services, need, stage, owner, next step, next in days, last contact days ago, added days ago, project fee, monthly fee, lost for
type P = [string, string, string, string, string, string[], string, string, number, string | null, number, number, number, number | null, number | null, string?];
const PROSPECTS: P[] = [
  ['tide', 'Silver Tide Resorts', 'Maya Fernandes', 'Sample Town', 'referral', ['website', 'seo'], 'A new website with online booking for three houses.', 'proposal', LEAD, 'Ask whether they have read the proposal', 1, 2, 18, 240000, null],
  ['oak', 'Oakline Interiors', 'Vivek Rao', 'Demo City', 'website', ['social_media', 'design'], 'Regular posts and a clearer look.', 'discovery', LEAD, 'Discovery meeting in their showroom', 0, 3, 10, null, 35000],
  ['peak', 'Peakway Tours', 'Dolma Lama', 'Demo City', 'event', ['performance_marketing'], 'More enquiries before the summer.', 'follow_up', MANAGER, 'Call about the budget decision', -3, 6, 32, null, 48000],
  ['bean', 'Bluebean Coffee', 'Harish Pillai', 'Sample Town', 'social', ['video', 'social_media'], 'Short videos for four shops.', 'contacted', MANAGER, 'Send two examples of similar work', 4, 1, 6, null, null],
  ['kite', 'Kite Early Learning', 'Shalini Dey', 'Demo City', 'outreach', ['website'], 'A small website before admissions open.', 'prospect', MANAGER, 'First call', 2, 0, 2, null, null],
  ['vault', 'Vaultline Storage', 'Omar Sheriff', 'Example Bay', 'website', ['performance_marketing', 'website'], 'Landing pages and search ads.', 'follow_up', LEAD, 'Ask for the decision of the board', -9, 16, 45, 80000, 40000],
  ['fern', 'Fernhill Diagnostics', 'Anil Kurien', 'Demo City', 'referral', ['website', 'other'], 'A website connected to their report system.', 'discovery', DEVELOPER, 'Check whether their system has an interface', 3, 2, 8, 310000, null],
  ['lark', 'Larkspur Boutique', 'Tina George', 'Demo City', 'referral', ['website', 'social_media'], 'An online shop and monthly posts.', 'won', LEAD, null, -1, 1, 26, 150000, 30000],
  ['moss', 'Mossgate Homes', 'Ravi Teja', 'Sample Town', 'event', ['performance_marketing'], 'Leads for a new housing project.', 'won', MANAGER, null, -36, 36, 70, null, 60000],
  ['ruby', 'Rubyline Events', 'Nisha Paul', 'Example Bay', 'social', ['video'], 'A film about the company.', 'lost', MANAGER, null, -12, 12, 40, 95000, null, 'price'],
  ['zest', 'Zestway Foods', 'Imtiaz Ali', 'Demo City', 'outreach', ['social_media'], 'Posts for a product launch.', 'lost', LEAD, null, -41, 41, 66, null, 25000, 'timing'],
  ['arch', 'Archer Legal', 'Pooja Menon', 'Demo City', 'website', ['seo'], 'To be found more easily.', 'lost', LEAD, null, -70, 72, 95, null, 20000, 'no_answer'],
];
const TALKS: Record<string, [string, number, string, string][]> = { // kind, days after it was added, people, what was said
  tide: [['call', 1, 'Maya Fernandes', 'They want guests to book without calling. The old website is from 2019.'], ['meeting', 6, 'Maya Fernandes and the house manager', 'Discovery meeting: three houses, 24 rooms, two languages. They like simple pages with large photographs.'], ['message', 16, 'Maya Fernandes', 'Proposal sent. She reads it with her partner.']],
  oak: [['call', 2, 'Vivek Rao', 'Two competitors post every week. He has many photographs and no time.'], ['call', 7, 'Vivek Rao', 'Agreed on a meeting in the showroom.']], peak: [['meeting', 9, 'Dolma Lama', 'Discovery meeting: most bookings come from one platform. She wants her own enquiries.'], ['call', 26, 'Dolma Lama', 'The offer is fine, the budget has to be agreed.']],
  bean: [['call', 5, 'Harish Pillai', 'Interested. Asked for examples.']], vault: [['meeting', 12, 'Omar Sheriff and two board members', 'Discovery meeting: storage for shops and families. They have no landing pages.'], ['call', 29, 'Omar Sheriff', 'The board decides at the next meeting.']], fern: [['meeting', 6, 'Anil Kurien', 'Discovery meeting: the website should show when a report is ready. No personal data goes through us.']],
  lark: [['meeting', 5, 'Tina George', 'Discovery meeting: 200 products, delivery in the city.'], ['call', 25, 'Tina George', 'She said yes and wants to start this month.']], moss: [['meeting', 14, 'Ravi Teja', 'Discovery meeting: 40 homes in the first phase.'], ['call', 34, 'Ravi Teja', 'Agreed.']], ruby: [['call', 28, 'Nisha Paul', 'Another team does it for less.']], zest: [['call', 25, 'Imtiaz Ali', 'The launch moves to next year.']], arch: [['message', 23, 'Pooja Menon', 'Third message without an answer.']],
};
// key, title, project fee, monthly fee, status, sent days ago, valid for days, answer
const PROPOSALS: [string, string, number | null, number | null, string, number, number, string | null][] = [
  ['tide', 'Website with booking', 240000, null, 'sent', 2, 14, null], ['peak', 'Meta and search ads', null, 48000, 'sent', 12, 21, null], ['vault', 'Landing pages and search ads', 80000, 40000, 'sent', 20, 14, null], ['fern', 'Website with report status', 310000, null, 'draft', 0, 0, null],
  ['lark', 'Online shop and posts', 150000, 30000, 'accepted', 9, 21, null], ['moss', 'Lead campaign', null, 60000, 'accepted', 44, 21, null], ['ruby', 'Company film', 95000, null, 'declined', 20, 14, 'Too expensive for this year'],
];
export async function seedSales(db: PoolClient, ins: Ins, { uid, U }: DemoTools) {
  const id = (key: string) => uid(`sale:${key}`); if ((await db.query('SELECT 1 FROM public.prospects WHERE id = $1', [id(PROSPECTS[0][0])])).rowCount) return;
  const today = businessDay(), ago = (days: number, hours = 0) => `now() - interval '${days * 24 + hours} hours'`, group = (await db.query('SELECT demo_group FROM public.users WHERE id = $1', [U(CEO)])).rows[0]?.demo_group ?? null;
  for (const [key, organisation, contact, city, source, services, need, stage, owner, step, nextIn, quiet, age, one, monthly, lost] of PROSPECTS) {
    const closed = stage === 'won' || stage === 'lost', day = addDays(today, nextIn), setUp = key === 'moss', log = (n: number, kind: string, by: number, days: number, changes: object | null = null) => ins('record_events', { id: id(`${key}:event:${n}`), prospect_id: id(key), kind, version: n, actor_id: U(by), changes: changes && JSON.stringify(changes) }, { created_at: ago(days) });
    await ins('prospects', { id: id(key), organisation, contact_name: contact, contact_phone: '+91 00000 00000', contact_email: `hello@${key}.example`, city, source, services, need, stage, owner_id: U(owner), next_step: step, next_on: closed ? null : day, one_time: one, monthly, closed_on: closed ? day : null, lost_kind: lost ?? null, close_note: lost === 'price' ? 'Another team offered less.' : null,
      client_id: setUp ? uid('client:GRNT') : null, demo_group: group, version: closed ? 3 : 2, created_by: U(owner === DEVELOPER ? LEAD : owner) }, { created_at: ago(age), stage_since: ago(Math.min(quiet, age)), updated_at: ago(quiet), ...(setUp ? { set_up_at: ago(35) } : {}) });
    await log(1, 'added', owner === DEVELOPER ? LEAD : owner, age); if (stage !== 'prospect') await log(2, 'moved', owner, quiet, { stage: { from: 'prospect', to: closed ? 'proposal' : stage } }); if (closed) await log(3, stage, owner, -nextIn, { stage: { from: 'proposal', to: stage } });
    for (const [i, [kind, after, people, summary]] of (TALKS[key] ?? []).entries()) await ins('prospect_activities', { id: id(`${key}:talk:${i}`), prospect_id: id(key), kind, happened_on: addDays(today, after - age), people, summary, recorded_by: U(owner) }, { created_at: ago(age - after) });
  }
  for (const [key, title, one, monthly, status, sent, valid, answer] of PROPOSALS) { const p = PROSPECTS.find(x => x[0] === key)!, answered = ['accepted', 'declined'].includes(status);
    await ins('proposals', { id: id(`${key}:proposal`), prospect_id: id(key), title, link: 'https://example.com/proposal', one_time: one, monthly, status, sent_on: status === 'draft' ? null : addDays(today, -sent), valid_until: status === 'draft' ? null : addDays(today, valid - sent), answered_on: answered ? addDays(today, p[10]) : null, answer_note: answer, created_by: U(p[8]) }, { created_at: ago(sent + 1) }); }
  for (let i = 0; i < 3; i++) await ins('sales_targets', { id: id(`target:${i}`), month: addMonths(`${today.slice(0, 7)}-01`, -i), one_time: 200000, monthly: 80000, wins: 2, demo_group: group, recorded_by: U(CEO) });
}
