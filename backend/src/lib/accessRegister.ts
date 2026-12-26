import { TODAY_SQL, businessDay } from './businessDate';
import type { Db } from './hrPolicy';

// The access register: accounts outside IGT OS (ads, website, domain, drive ...), who owns and bills them and who can open them.
// Risks are worked out from the records each time they are read; none of them is typed in or stored.
export const PLATFORMS = ['google_ads', 'meta_ads', 'website', 'domain', 'hosting', 'crm', 'drive', 'analytics', 'social', 'other'] as const;
export const PARTIES = ['client', 'agency', 'vendor'], LEVELS = ['admin', 'editor', 'viewer'];
const PAID = ['google_ads', 'meta_ads', 'domain', 'hosting']; // stops working when nobody pays
export type RiskKey = 'gone' | 'no_admin' | 'sole_admin' | 'no_owner' | 'no_billing' | 'leaving' | 'never_checked' | 'check_due';
export const RISK: Record<RiskKey, { level: 'high' | 'medium'; text: string }> = {
  gone: { level: 'high', text: 'Someone who left still has access' }, no_admin: { level: 'high', text: 'No administrator is recorded' }, sole_admin: { level: 'high', text: 'Only one person can administer it' },
  no_owner: { level: 'high', text: 'Nobody is recorded as the account owner' }, no_billing: { level: 'medium', text: 'No billing administrator' }, leaving: { level: 'medium', text: 'Someone who is leaving has access' },
  never_checked: { level: 'medium', text: 'Never verified' }, check_due: { level: 'medium', text: 'The review date has passed' },
};
export interface Grant { id: string; userId: string | null; name: string; level: string; gone: boolean; leaving: boolean; grantedAt: string }
export interface Account {
  id: string; clientId: string | null; clientName: string | null; branchId: string | null; branchName: string | null; platform: string; label: string; identifier: string | null; status: string; version: number;
  owner: Role | null; billing: Role | null; secondary: Role | null; lastVerifiedOn: string | null; verifiedBy: string | null; nextReviewOn: string | null; evidence: string | null; vaultReference: string | null; note: string | null; grants: Grant[]; risks: { key: RiskKey; level: 'high' | 'medium'; text: string }[];
}
export interface Role { userId: string | null; name: string | null; party: string | null; gone: boolean; leaving: boolean }

// "gone" = cannot sign in any more or past the last working day; "leaving" = an exit date or an open offboarding
const GONE = (u: string) => `(NOT ${u}.is_active OR EXISTS (SELECT 1 FROM public.employee_records r WHERE r.user_id = ${u}.id AND r.exit_date < ${TODAY_SQL}))`;
const LEAVING = (u: string) => `(EXISTS (SELECT 1 FROM public.employee_records r WHERE r.user_id = ${u}.id AND r.exit_date >= ${TODAY_SQL}) OR EXISTS (SELECT 1 FROM public.offboardings o WHERE o.user_id = ${u}.id AND o.status = 'open'))`;
const person = (r: any, k: string, party: string | null): Role | null => (r[`${k}_user_id`] || r[`${k}_name`] || party ? { userId: r[`${k}_user_id`], name: r[`${k}_person`] ?? r[`${k}_name`], party, gone: !!r[`${k}_gone`], leaving: !!r[`${k}_leaving`] } : null);

function risksOf(a: Omit<Account, 'risks'>): Account['risks'] {
  if (a.status === 'closed') return [];
  const roles = [a.owner, a.billing, a.secondary].filter(Boolean) as Role[], people = [...a.grants, ...roles.filter(r => r.userId)], today = businessDay(), out: RiskKey[] = [];
  const admins = new Set([...a.grants.filter(g => g.level === 'admin' && !g.gone).map(g => g.userId ?? g.name.toLowerCase()), ...(a.secondary && !a.secondary.gone ? [a.secondary.userId ?? a.secondary.name?.toLowerCase()] : [])].filter(Boolean));
  if (people.some(p => p.gone)) out.push('gone');
  if (!admins.size) out.push('no_admin'); else if (admins.size === 1) out.push('sole_admin');
  if (!a.owner) out.push('no_owner');
  if (PAID.includes(a.platform) && !a.billing) out.push('no_billing');
  if (people.some(p => p.leaving && !p.gone)) out.push('leaving');
  if (!a.lastVerifiedOn) out.push('never_checked'); else if (a.nextReviewOn && a.nextReviewOn < today) out.push('check_due');
  return out.map(key => ({ key, ...RISK[key] }));
}

/** Accounts with their people and risks. `where` sees the account as "a" and the client as "c"; the demo group is always the first argument. */
export async function loadAccounts(db: Db, demoGroup: string | null | undefined, where = 'true', args: unknown[] = []): Promise<Account[]> {
  const role = (k: string) => `${k}.name AS ${k}_person, ${GONE(k)} AS ${k}_gone, ${LEAVING(k)} AS ${k}_leaving`;
  const rows = (await db.query(`SELECT a.*, c.name AS client_name, b.name AS branch_name, v.name AS verifier, ${role('owner')}, ${role('billing')}, ${role('secondary')}
    FROM public.access_accounts a LEFT JOIN public.clients c ON c.id = a.client_id LEFT JOIN public.client_branches b ON b.id = a.branch_id LEFT JOIN public.users v ON v.id = a.verified_by
    LEFT JOIN public.users owner ON owner.id = a.owner_user_id LEFT JOIN public.users billing ON billing.id = a.billing_user_id LEFT JOIN public.users secondary ON secondary.id = a.secondary_user_id
    WHERE a.demo_group IS NOT DISTINCT FROM $1::text AND ${where} ORDER BY c.name NULLS FIRST, a.platform, a.label LIMIT 2000`, [demoGroup ?? null, ...args])).rows;
  const grants = rows.length ? (await db.query(`SELECT g.id, g.account_id, g.user_id, COALESCE(u.name, g.person_name) AS name, g.level, g.granted_at, (u.id IS NOT NULL AND ${GONE('u')}) AS gone, (u.id IS NOT NULL AND ${LEAVING('u')}) AS leaving
    FROM public.access_grants g LEFT JOIN public.users u ON u.id = g.user_id WHERE g.removed_at IS NULL AND g.account_id = ANY($1) ORDER BY g.level, 4`, [rows.map(r => r.id)])).rows : [];
  return rows.map(r => {
    const a = {
      id: r.id, clientId: r.client_id, clientName: r.client_name, branchId: r.branch_id, branchName: r.branch_name, platform: r.platform, label: r.label, identifier: r.identifier, status: r.status, version: r.version,
      owner: person(r, 'owner', r.owner_party), billing: person(r, 'billing', r.billing_party), secondary: person(r, 'secondary', null), lastVerifiedOn: r.last_verified_on, verifiedBy: r.verifier, nextReviewOn: r.next_review_on, evidence: r.evidence, vaultReference: r.vault_reference, note: r.note,
      grants: grants.filter(g => g.account_id === r.id).map(g => ({ id: g.id, userId: g.user_id, name: g.name, level: g.level, gone: g.gone, leaving: g.leaving, grantedAt: g.granted_at })),
    };
    return { ...a, risks: risksOf(a) };
  });
}
/** Everything one person still holds on accounts that are not closed: their own access and the roles recorded in their name. */
export const heldBy = (accounts: Account[], userId: string) => accounts.filter(a => a.status !== 'closed').flatMap(a => [
  ...a.grants.filter(g => g.userId === userId).map(g => ({ account: a, kind: 'grant' as const, grantId: g.id, level: g.level })),
  ...(['owner', 'billing', 'secondary'] as const).filter(k => a[k]?.userId === userId).map(k => ({ account: a, kind: k, grantId: null, level: null })),
]);
export const heldWhere = (i: number) => `(a.owner_user_id = $${i} OR a.billing_user_id = $${i} OR a.secondary_user_id = $${i} OR EXISTS (SELECT 1 FROM public.access_grants g WHERE g.account_id = a.id AND g.user_id = $${i} AND g.removed_at IS NULL))`;
