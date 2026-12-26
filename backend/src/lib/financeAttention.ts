import type { Pool } from 'pg';
import type { AttentionItem } from '../routes/commandCenter';
import { canSeeFinance } from './access';
import type { Me } from './approvals';
import { addDays, businessDay } from './businessDate';
import { loadBills, loadFinSettings, loadInvoices, loadPreparations, loadProfiles, loadReceipts, owed, toBill } from './finance';
import { ledgerConnection } from './ledger';

const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
/** Finance work that stands still. Only for people who see company money, and without amounts. Late invoices are already a line of their own. */
export async function financeAttention(pool: Pool, me: Me): Promise<AttentionItem[]> {
  if (!canSeeFinance(me)) return [];
  const s = await loadFinSettings(pool), fixtures = me.demoGroup === 'fixture', today = businessDay(), invoices = await loadInvoices(pool, s, fixtures), preps = await loadPreparations(pool, me, s), out: AttentionItem[] = [];
  const line = (id: string, kind: AttentionItem['kind'], tier: AttentionItem['tier'], list: string[], what: string, link: string, why?: string) => { if (list.length) out.push({ id: `finance:${id}`, kind, tier, what: `Finance: ${what}`, why: why ?? `${list.slice(0, 4).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}`, owners: ['Finance'], client: null, deadline: null, route: 'operations', ceoAction: null, link }); };
  const bill = toBill(await loadProfiles(pool, fixtures), preps, invoices).filter(b => b.waits), ready = preps.filter(p => p.status === 'approved'), free = (await loadReceipts(pool, me, [])).filter(r => ['open', 'partly'].includes(r.state) && r.receivedOn <= addDays(today, -3)), late = (await loadBills(pool, me, s)).filter(b => b.late), old = invoices.filter(i => owed(i) && i.trust !== 'checked'), z = await ledgerConnection(pool, s.staleDays);
  line('bill', 'fin_unbilled', 'action_today', bill.map(b => b.clientName), `${n(bill.length, 'monthly invoice is', 'monthly invoices are')} not prepared`, '/finance?tab=billing');
  line('issue', 'fin_unbilled', 'action_today', ready.map(p => p.clientName), `${n(ready.length, 'approved invoice is', 'approved invoices are')} not in Zoho yet`, '/finance?tab=billing');
  line('match', 'fin_unmatched', 'action_today', free.map(r => r.payer), `${n(free.length, 'payment has', 'payments have')} no invoice for three days or more`, '/finance?tab=payments');
  line('vendor', 'fin_vendor', 'action_today', late.map(b => b.vendor), `${n(late.length, 'approved supplier bill is', 'approved supplier bills are')} past the due date`, '/people/expenses?tab=bills');
  if (['error', 'needs_authorization', 'stale'].includes(z.status)) line('ledger', 'fin_ledger', 'action_today', ['x'], 'Zoho could not be read', '/finance', z.lastRun?.error ?? 'The last successful reading is too old');
  line('old', 'fin_ledger', 'watch', old.map(i => i.number), `${n(old.length, 'open invoice was', 'open invoices were')} not checked in Zoho lately`, '/finance?tab=invoices');
  return out;
}
