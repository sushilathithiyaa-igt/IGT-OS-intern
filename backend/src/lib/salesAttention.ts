import type { Pool } from 'pg';
import type { AttentionItem } from '../routes/commandCenter';
import { isLeadershipRole } from './access';
import { loadProspects, loadSalesSettings, Prospect, SalesUser } from './sales';

const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
/** Prospects that need somebody, for leadership only: operations does not see sales. One line for each kind of problem, without amounts. */
export async function salesAttention(pool: Pool, me: SalesUser): Promise<AttentionItem[]> {
  if (!isLeadershipRole(me.role)) return [];
  const s = await loadSalesSettings(pool), all = await loadProspects(pool, me, s), out: AttentionItem[] = [];
  const line = (id: string, kind: AttentionItem['kind'], tier: AttentionItem['tier'], list: Prospect[], what: string, detail: (p: Prospect) => string, link: string, more: Partial<AttentionItem> = {}) => {
    if (list.length) out.push({ id: `sales:${id}`, kind, tier, what: `Sales: ${what}`, why: `${list.slice(0, 4).map(p => `${p.organisation}${detail(p)}`).join('; ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}`, owners: [...new Set(list.map(p => p.ownerName).filter((x): x is string => !!x))].slice(0, 3), client: null, deadline: null, route: 'operations', ceoAction: null, link, ...more });
  };
  const won = all.filter(p => p.rights.setUp), late = all.filter(p => p.state === 'late'), stuck = late.filter(p => p.daysLate >= s.stalledDays), none = all.filter(p => p.state === 'no_owner');
  line('won', 'sale_won', 'action_today', won, `${n(won.length, 'won client is', 'won clients are')} not set up yet`, p => ` (since ${p.closedOn})`, '/sales?show=won', { route: 'ceo', ceoAction: 'Confirm the client and the first project' });
  line('owner', 'sale_unowned', 'action_today', none, `${n(none.length, 'prospect needs', 'prospects need')} a new owner`, () => '', '/sales?show=no_owner', { route: 'ceo', ceoAction: 'Choose who looks after it', owners: [] });
  line('late', 'sale_late', stuck.length ? 'action_today' : 'watch', late, `${n(late.length, 'next step has', 'next steps have')} passed`, p => `: ${n(p.daysLate, 'day', 'days')} late`, '/sales?show=late');
  return out;
}
