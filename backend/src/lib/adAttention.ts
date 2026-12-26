import type { Pool } from 'pg';
import type { AttentionItem } from '../routes/commandCenter';
import { AdAccount, AdUser, loadAccounts, loadAdSettings } from './adFunds';
import { hoursSince } from './approvals';

const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
/** Advertising accounts that need somebody: one line for each kind of problem. Amounts stay on the ad funds page. */
export async function adAttention(pool: Pool, me: AdUser): Promise<AttentionItem[]> {
  const s = await loadAdSettings(pool), all = (await loadAccounts(pool, me, s)).filter(a => !a.closedAt), out: AttentionItem[] = [];
  const line = (id: string, kind: AttentionItem['kind'], tier: AttentionItem['tier'], list: AdAccount[], what: string, detail: (a: AdAccount) => string, link: string, more: Partial<AttentionItem> = {}) => {
    if (list.length) out.push({ id: `ads:${id}`, kind, tier, what: `Ad funds: ${what}`, why: `${list.slice(0, 4).map(a => `${a.clientName}, ${a.label}${detail(a)}`).join('; ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}`, owners: [], client: list.length === 1 ? list[0].clientName : null, deadline: null, route: 'operations', ceoAction: null, link, ...more });
  };
  const days = (a: AdAccount) => (a.estimate.left! <= 0 ? ': used up' : `: about ${n(a.estimate.days!, 'day', 'days')}`), asked = (a: AdAccount) => !!a.open, is = (st: string) => all.filter(a => a.open?.status === st);
  const critical = all.filter(a => a.estimate.level === 'critical' && !asked(a)), low = all.filter(a => a.estimate.level === 'low' && !asked(a));
  line('critical', 'ad_low', 'critical', critical, `${n(critical.length, 'account is', 'accounts are')} almost empty and nobody has asked for a recharge`, days, '/ad-budget?show=critical');
  line('low', 'ad_low', 'action_today', low, `${n(low.length, 'account is', 'accounts are')} running low`, days, '/ad-budget?show=low');
  const failed = is('failed'), paid = is('paid').filter(a => hoursSince(new Date(a.open!.paidAt!)) >= 24), waiting = is('submitted'), pay = is('approved');
  line('failed', 'ad_failed', 'critical', failed, `${n(failed.length, 'payment', 'payments')} failed`, a => `: ${a.open!.failureNote}`, '/ad-budget?tab=requests', { owners: ['Finance'] });
  line('paid', 'ad_unconfirmed', 'action_today', paid, `${n(paid.length, 'payment is', 'payments are')} not confirmed on the platform`, a => `: paid on ${a.open!.paidOn}`, '/ad-budget?tab=requests');
  // the approval itself stands in the inbox; here it counts because the money runs out in the meantime
  const urgent = waiting.filter(a => ['critical', 'low'].includes(a.estimate.level));
  line('waiting', 'ad_waiting', urgent.length ? 'action_today' : 'watch', waiting, `${n(waiting.length, 'recharge waits', 'recharges wait')} for approval`, a => (a.estimate.days === null ? '' : days(a)), '/people/approvals', s.approvers === 'leadership' ? { route: 'ceo', ceoAction: 'Approve, ask for changes or reject' } : {});
  line('pay', 'ad_waiting', 'action_today', pay, `${n(pay.length, 'approved recharge is', 'approved recharges are')} not paid yet`, () => '', '/ad-budget?tab=requests', { owners: ['Finance'] });
  const old = all.filter(a => a.estimate.level === 'unknown' && !asked(a));
  line('unchecked', 'ad_unchecked', 'watch', old, `for ${n(old.length, 'account', 'accounts')} nobody can say how long the money lasts`, a => `: ${a.estimate.why!.replace(/^./, c => c.toLowerCase()).replace(/\.$/, '').replace('. ', ', ')}`, '/ad-budget?show=unknown');
  return out;
}
