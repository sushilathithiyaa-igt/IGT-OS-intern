import { useMemo } from 'react';
import { useApi } from '@/lib/useApi';
import { daysBetween, localDay } from '@/lib/taskDates';

export interface Invoice { id: string; invoice_number: string; client_id: string; client_name: string; amount_inr: number; status: string; issue_date: string | null; due_date: string | null; late: boolean; balance?: number; trust?: 'checked' | 'old' | 'none' }

/** Every invoice in one request (GET /api/analytics/agency/invoices: CEO, administrators and Finance only). */
export function useCollections(enabled: boolean, clientIds?: Set<string>) {
  const { data, error } = useApi<Invoice[]>(enabled ? '/api/analytics/agency/invoices' : null);
  const invoices = useMemo(() => (data && clientIds ? data.filter(i => clientIds.has(i.client_id)) : data), [data, clientIds]);
  const failed = !!error;

  const today = localDay();
  const summary = useMemo(() => {
    if (!invoices) return null;
    const issued = invoices.filter(i => i.status !== 'draft' && i.status !== 'cancelled' && (i.trust ?? 'checked') === 'checked'), owed = (i: Invoice) => i.balance ?? (i.status === 'paid' ? 0 : i.amount_inr);
    const unpaid = issued.filter(i => owed(i) > 0), notCounted = invoices.filter(i => (i.trust ?? 'checked') !== 'checked' && !['paid', 'draft', 'cancelled'].includes(i.status)).length;
    const byClient = new Map<string, { id: string; name: string; amount: number; oldest: number }>();
    for (const i of unpaid) {
      const e = byClient.get(i.client_id) ?? { id: i.client_id, name: i.client_name, amount: 0, oldest: 0 };
      e.amount += owed(i);
      if (i.due_date) e.oldest = Math.max(e.oldest, daysBetween(i.due_date.slice(0, 10), today));
      byClient.set(i.client_id, e);
    }
    const months = [2, 1, 0].map(back => {
      const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back, 1), k = localDay(d).slice(0, 7);
      const rows = issued.filter(i => i.issue_date?.startsWith(k));
      const sum = (x: Invoice[]) => x.reduce((n, i) => n + i.amount_inr, 0);
      return { label: d.toLocaleDateString('en-GB', { month: 'short' }), invoiced: sum(rows), collected: rows.reduce((n, i) => n + i.amount_inr - owed(i), 0) };
    });
    return {
      total: unpaid.reduce((n, i) => n + owed(i), 0), notCounted, count: unpaid.length, recorded: issued.length, months,
      clients: [...byClient.values()].sort((a, b) => b.oldest - a.oldest || b.amount - a.amount),
    };
  }, [invoices, today]);
  return { summary, invoices, failed };
}
