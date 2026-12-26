import { Actor, isLeadershipRole } from './access';
import { addDays, businessDay, daysBetween } from './businessDate';
import type { Db } from './hrPolicy';

// The agency's own sales: companies that may become clients. Leadership sees all of it; the head of sales sees every prospect; anybody else sees only the prospects they own.
// Amounts are company revenue, so they go to leadership. The owner of a prospect sees its amounts only when leadership has allowed that.
export interface SalesSettings { stalledDays: number; ownerSeesValue: boolean; confirmedAt: string | null; confirmedBy: string | null }
export const loadSalesSettings = async (db: Db): Promise<SalesSettings> => (await db.query(`SELECT s.stalled_days AS "stalledDays", s.owner_sees_value AS "ownerSeesValue", s.confirmed_at AS "confirmedAt", u.name AS "confirmedBy" FROM public.sales_settings s LEFT JOIN public.users u ON u.id = s.confirmed_by`)).rows[0];

export type SalesUser = Actor & { demoGroup?: string | null };
const SALES_DEPARTMENTS = ['sales', 'bd'];
/** Works in sales. Operations accounts are not sales accounts, whatever their department. */
export const sells = (u: Actor) => u.role === 'team' && SALES_DEPARTMENTS.includes(u.department || '');
export const seesAllProspects = (u: Actor) => isLeadershipRole(u.role) || (sells(u) && !!u.isHead);
/** Adds prospects: sales and leadership. Somebody else can only be made the owner of one. */
export const addsProspects = (u: Actor) => isLeadershipRole(u.role) || sells(u);
export const ownsProspects = async (db: Db, userId: string) => ((await db.query('SELECT 1 FROM public.prospects WHERE owner_id = $1 LIMIT 1', [userId])).rowCount ?? 0) > 0;
export const seesValue = (u: Actor, s: SalesSettings, p: { ownerId: string | null }) => isLeadershipRole(u.role) || (s.ownerSeesValue && p.ownerId === u.id && u.role !== 'viewer');

export const OPEN_STAGES = ['prospect', 'contacted', 'discovery', 'proposal', 'follow_up'];
export const SERVICES = ['website', 'performance_marketing', 'social_media', 'seo', 'design', 'video', 'other'];
export const SOURCES = ['referral', 'website', 'existing_client', 'event', 'social', 'outreach', 'other'];
export const LOST = ['price', 'timing', 'competitor', 'no_answer', 'not_a_fit', 'duplicate', 'other'];

export interface Prospect {
  id: string; number: number; organisation: string; contactName: string | null; contactPhone: string | null; contactEmail: string | null; city: string | null; source: string; services: string[]; need: string | null; stage: string; stageSince: string;
  ownerId: string | null; ownerName: string | null; ownerAble: boolean; nextStep: string | null; nextOn: string | null; closedOn: string | null; lostKind: string | null; closeNote: string | null; clientId: string | null; clientName: string | null; projectId: string | null; setUpAt: string | null; version: number;
  createdBy: string | null; createdAt: string; lastContact: string | null; daysLate: number; quietDays: number; state: string;
  valueVisible: boolean; oneTime?: number | null; monthly?: number | null; proposal: { status: string; sentOn: string | null; validUntil: string | null; expired: boolean } | null; rights: { work: boolean; assign: boolean; reopen: boolean; setUp: boolean };
}
/** How an open prospect stands. A next step whose day has passed is late; no contact for the agreed number of days is quiet. */
const stateOf = (p: any, s: SalesSettings) => (!OPEN_STAGES.includes(p.stage) ? p.stage : !p.ownerAble ? 'no_owner' : p.daysLate > 0 ? 'late' : p.daysLate === 0 ? 'today' : p.quietDays >= s.stalledDays ? 'quiet' : 'planned');
export async function loadProspects(db: Db, u: SalesUser, s: SalesSettings, id?: string): Promise<Prospect[]> {
  const today = businessDay(), lead = isLeadershipRole(u.role);
  const rows = (await db.query(`SELECT p.id, p.number, p.organisation, p.contact_name AS "contactName", p.contact_phone AS "contactPhone", p.contact_email AS "contactEmail", p.city, p.source, p.services, p.need, p.stage, p.stage_since AS "stageSince", p.owner_id AS "ownerId", o.name AS "ownerName", COALESCE(o.is_active AND o.role <> 'viewer', false) AS "ownerAble",
      p.next_step AS "nextStep", p.next_on AS "nextOn", p.closed_on AS "closedOn", p.lost_kind AS "lostKind", p.close_note AS "closeNote", p.client_id AS "clientId", c.name AS "clientName", p.project_id AS "projectId", p.set_up_at AS "setUpAt", p.version, w.name AS "createdBy", p.created_at AS "createdAt", p.one_time::float AS "oneTime", p.monthly::float AS monthly,
      (SELECT max(a.happened_on) FROM public.prospect_activities a WHERE a.prospect_id = p.id AND a.kind <> 'note') AS "lastContact",
      (SELECT json_build_object('status', x.status, 'sentOn', x.sent_on, 'validUntil', x.valid_until) FROM public.proposals x WHERE x.prospect_id = p.id AND x.status <> 'withdrawn' ORDER BY x.created_at DESC LIMIT 1) AS proposal
    FROM public.prospects p LEFT JOIN public.users o ON o.id = p.owner_id LEFT JOIN public.users w ON w.id = p.created_by LEFT JOIN public.clients c ON c.id = p.client_id
    WHERE p.demo_group IS NOT DISTINCT FROM $2::text AND ($3::boolean OR p.owner_id = $1) AND ($4::uuid IS NULL OR p.id = $4) ORDER BY p.next_on NULLS LAST, p.organisation`, [u.id, u.demoGroup ?? null, seesAllProspects(u), id ?? null])).rows;
  return rows.map(({ oneTime, monthly, ...r }) => {
    const open = OPEN_STAGES.includes(r.stage), valueVisible = seesValue(u, s, r), work = lead || r.ownerId === u.id || (sells(u) && !!u.isHead);
    const p = { ...r, daysLate: open && r.nextOn ? daysBetween(r.nextOn, today) : 0, quietDays: open ? Math.max(0, daysBetween(r.lastContact ?? businessDay(new Date(r.createdAt)), today)) : 0 };
    return { ...p, state: stateOf(p, s), proposal: r.proposal && { ...r.proposal, expired: r.proposal.status === 'sent' && !!r.proposal.validUntil && r.proposal.validUntil < today }, valueVisible, ...(valueVisible ? { oneTime, monthly } : {}),
      rights: { work: work && open && u.role !== 'viewer', assign: open && seesAllProspects(u), reopen: r.stage === 'lost' && work, setUp: r.stage === 'won' && !r.setUpAt && lead } } as Prospect;
  });
}

/** Names are compared without case, punctuation and company endings, so "Sun Dental Pvt. Ltd." and "sun dental" are the same company. */
export const plainName = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\b(pvt|private|ltd|limited|llp|inc|co|company|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
const alike = (a: string, b: string) => { const [x, y] = [plainName(a), plainName(b)]; return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 5 && (x.startsWith(`${y} `) || y.startsWith(`${x} `)))); };
/** Clients and open prospects with the same or nearly the same name. Only the name is given back, never the rest of the record. */
export async function similar(db: Db, name: string, group: string | null | undefined, not?: string) {
  const clients = (await db.query('SELECT id, name, short_code AS code, archived_at IS NOT NULL AS archived FROM public.clients WHERE $1::boolean OR NOT COALESCE(is_test_fixture, false)', [group === 'fixture'])).rows.filter(c => alike(c.name, name));
  const prospects = (await db.query(`SELECT p.id, p.organisation AS name, o.name AS owner FROM public.prospects p LEFT JOIN public.users o ON o.id = p.owner_id WHERE p.stage <> 'lost' AND p.set_up_at IS NULL AND p.demo_group IS NOT DISTINCT FROM $1::text AND ($2::uuid IS NULL OR p.id <> $2)`, [group ?? null, not ?? null])).rows.filter(p => alike(p.name, name));
  return { clients, prospects };
}

const add = (rows: Prospect[], k: 'oneTime' | 'monthly') => { const known = rows.filter(r => r[k] !== null && r[k] !== undefined); return { sum: known.length ? Math.round(known.reduce((n, r) => n + r[k]!, 0) * 100) / 100 : null, known: known.length }; };
const money = (rows: Prospect[]) => ({ oneTime: add(rows, 'oneTime').sum, monthly: add(rows, 'monthly').sum, without: rows.filter(r => r.oneTime == null && r.monthly == null).length });
/** Figures for the months asked for, from the prospects somebody may see. Duplicates are left out: they were never a separate chance. Amounts are present only for leadership, and prospects without an amount are counted, not guessed. */
export async function report(db: Db, u: SalesUser, rows: Prospect[], months: string[]) {
  const value = isLeadershipRole(u.role), real = rows.filter(r => r.lostKind !== 'duplicate'), inMonth = (r: Prospect, m: string) => r.closedOn?.slice(0, 7) === m;
  const targets = value ? (await db.query(`SELECT DISTINCT ON (month) to_char(month, 'YYYY-MM') AS month, one_time::float AS "oneTime", monthly::float AS monthly, wins FROM public.sales_targets WHERE demo_group IS NOT DISTINCT FROM $1::text ORDER BY month, created_at DESC`, [u.demoGroup ?? null])).rows : [];
  const share = (list: Prospect[]) => ({ won: list.filter(r => r.stage === 'won').length, decided: list.length }), closed = real.filter(r => r.closedOn && months.includes(r.closedOn.slice(0, 7)));
  const by = (keys: string[], has: (r: Prospect, k: string) => boolean) => keys.map(key => ({ key, open: real.filter(r => OPEN_STAGES.includes(r.stage) && has(r, key)).length, ...share(closed.filter(r => has(r, key))) })).filter(x => x.open || x.decided);
  const wins = closed.filter(r => r.stage === 'won');
  return {
    months: months.map(month => { const won = real.filter(r => r.stage === 'won' && inMonth(r, month)); return { month, added: real.filter(r => businessDay(new Date(r.createdAt)).slice(0, 7) === month).length, won: won.length, lost: real.filter(r => r.stage === 'lost' && inMonth(r, month)).length, ...(value ? { value: money(won), target: targets.find(t => t.month === month) ?? null } : {}) }; }),
    stages: OPEN_STAGES.map(stage => { const list = real.filter(r => r.stage === stage); return { stage, count: list.length, ...(value ? { value: money(list) } : {}) }; }),
    total: share(closed), bySource: by(SOURCES, (r, k) => r.source === k), byService: by(SERVICES, (r, k) => r.services.includes(k)), lostBy: LOST.map(key => ({ key, count: closed.filter(r => r.lostKind === key).length })).filter(x => x.count),
    daysToWin: wins.length ? Math.round(wins.reduce((n, r) => n + Math.max(0, daysBetween(businessDay(new Date(r.createdAt)), r.closedOn!)), 0) / wins.length) : null,
  };
}
export const lastMonths = (n: number, today = businessDay()) => { const out: string[] = []; let d = `${today.slice(0, 7)}-01`; for (let i = 0; i < n; i++) { out.unshift(d.slice(0, 7)); d = `${addDays(d, -1).slice(0, 7)}-01`; } return out; };
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
