import type { ChipTone } from '@/components/ui/StatusChip';
import type { Evidence, RecordEvent } from '@/lib/approvals';
import { plural } from '@/lib/format';

// Shapes and words for advertising accounts and recharges. Every figure was written down by somebody; the server decides what can be calculated from it.
export interface Check { id: string; amount: number; seenAt: string; source: string; note: string | null; by: string | null }
export interface Spend { id: string; from: string; to: string; amount: number; source: string; by: string | null }
export interface Budget { id?: string; month?: string; amount: number; approvedBy: string; approvedOn: string; note: string | null; by: string | null }
export interface Estimate { level: 'critical' | 'low' | 'ok' | 'unknown'; left: number | null; days: number | null; perDay: number | null; why: string | null; stale: boolean; verified: boolean }
export interface RechargeRights { edit: boolean; submit: boolean; takeBack: boolean; decide: boolean; cancel: boolean; pay: boolean; fail: boolean; confirm: boolean; evidence: boolean }
export interface Context { balance: { amount: number; seenAt: string; source: string } | null; billingMode: string | null; left: number | null; days: number | null; perDay: number | null; why: string | null; budget: number | null; spent: number | null }
export interface Recharge {
  id: string; number: number; accountId: string; amount: number; currency: string; reason: string; neededBy: string | null; status: string; context: Context | null; version: number; requestedById: string | null; requestedBy: string | null; submittedAt: string | null;
  decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; paidAmount: number | null; paidOn: string | null; paymentRef: string | null; paidBy: string | null; paidAt: string | null; failureNote: string | null; failedAt: string | null;
  confirmedBy: string | null; confirmedAt: string | null; createdAt: string; evidence: number; rights: RechargeRights; account?: AdAccount; history?: RecordEvent[]; files?: Evidence[];
}
export interface AdAccount {
  id: string; clientId: string; clientName: string; branchId: string | null; branchName: string | null; platform: string; label: string; billingMode: 'prepaid' | 'postpaid' | null; payer: 'client' | 'agency' | null; currency: string; creditLimit: number | null; accessAccountId: string | null; closedAt: string | null; version: number;
  check: Check | null; estimate: Estimate; month: string; budget: Budget | null; spent: { amount: number; until: string } | null; spend: Spend[]; open: Recharge | null; rights: { run: boolean; manage: boolean }; checks?: Check[]; budgets?: Budget[]; recharges?: Recharge[];
}
export interface AdSettings { lowDays: number; criticalDays: number; staleDays: number; approvers: 'leadership' | 'operations'; confirmedAt: string | null; confirmedBy: string | null }
export interface AdFunds { today: string; settings: AdSettings; accounts: AdAccount[]; recharges: Recharge[]; rights: { run: boolean; manage: boolean; settings: boolean; approve: boolean; pay: boolean } }

export const PLATFORM: Record<string, string> = { google_ads: 'Google Ads', meta_ads: 'Meta Ads', other: 'Other platform' };
export const SOURCE: Record<string, string> = { platform: 'Seen on the platform', invoice: 'From an invoice', client: 'Told by the client', imported: 'Older list, not checked', api: 'Read from the platform', demo_api: 'Demo reading, made up' };
export const BILLING: Record<string, string> = { prepaid: 'Paid in advance', postpaid: 'Paid afterwards' };
export const PAYER: Record<string, string> = { client: 'The client pays the platform', agency: 'We pay the platform' };
export const STATUS: Record<string, [string, ChipTone]> = {
  draft: ['Draft', 'neutral'], submitted: ['Waiting for approval', 'warning'], returned: ['Sent back', 'warning'], approved: ['Approved, not paid', 'warning'], rejected: ['Rejected', 'danger'],
  paid: ['Paid, not confirmed', 'warning'], failed: ['Payment failed', 'danger'], completed: ['Completed', 'success'], cancelled: ['Cancelled', 'neutral'],
};
export const isOpen = (r: Recharge) => ['draft', 'submitted', 'returned', 'approved', 'paid', 'failed'].includes(r.status);
export const money = (n: number, currency = 'INR') => (currency === 'INR' ? `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : `${currency} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
/** How the account stands, in one word. An unknown balance is never shown as fine. */
export const standing = (a: AdAccount): [string, ChipTone] => {
  const e = a.estimate;
  if (a.closedAt) return ['Closed', 'neutral'];
  if (e.level === 'critical') return [e.left !== null && e.left <= 0 ? 'Used up' : 'Almost empty', 'danger'];
  if (e.level === 'low') return ['Low', 'warning'];
  if (e.level === 'ok') return ['Enough', 'success'];
  return [!a.check ? 'No balance' : !e.verified ? 'Not checked' : e.stale ? 'Too old' : 'Not known', 'neutral'];
};
export const lasts = (e: Estimate) => (e.left !== null && e.left <= 0 ? 'Nothing left' : e.days === 0 ? 'Less than a day' : e.days !== null ? `About ${plural(e.days, 'day')}` : 'Not known');
