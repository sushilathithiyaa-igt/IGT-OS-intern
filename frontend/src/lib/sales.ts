import type { ChipTone } from '@/components/ui/StatusChip';
import type { RecordEvent } from '@/lib/approvals';
import { plural } from '@/lib/format';

// Shapes and words for the agency's own sales. The server decides who sees which prospect, and leaves amounts out for people who may not see them.
export interface Money { oneTime: number | null; monthly: number | null; without: number }
export interface Activity { id: string; kind: string; happenedOn: string; people: string | null; summary: string; by: string | null; at: string }
export interface Proposal { id: string; number: number; title: string; link: string | null; oneTime?: number | null; monthly?: number | null; status: string; sentOn: string | null; validUntil: string | null; expired: boolean; answeredOn: string | null; answerNote: string | null; version: number; by: string | null }
export interface Prospect {
  id: string; number: number; organisation: string; contactName: string | null; contactPhone: string | null; contactEmail: string | null; city: string | null; source: string; services: string[]; need: string | null; stage: string; stageSince: string;
  ownerId: string | null; ownerName: string | null; nextStep: string | null; nextOn: string | null; closedOn: string | null; lostKind: string | null; closeNote: string | null; clientId: string | null; clientName: string | null; projectId: string | null; setUpAt: string | null; version: number;
  createdBy: string | null; createdAt: string; lastContact: string | null; daysLate: number; quietDays: number; state: string; valueVisible: boolean; oneTime?: number | null; monthly?: number | null; proposal: { status: string; expired: boolean } | null;
  rights: { work: boolean; assign: boolean; reopen: boolean; setUp: boolean }; activities?: Activity[]; proposals?: Proposal[]; history?: RecordEvent[];
}
export interface MonthFigures { month: string; added: number; won: number; lost: number; value?: Money; target?: { oneTime: number | null; monthly: number | null; wins: number | null } | null }
interface Share { key: string; open: number; won: number; decided: number }
export interface SalesReport { months: MonthFigures[]; stages: { stage: string; count: number; value?: Money }[]; total: { won: number; decided: number }; bySource: Share[]; byService: Share[]; lostBy: { key: string; count: number }[]; daysToWin: number | null }
export interface Sales { today: string; settings: { stalledDays: number; ownerSeesValue: boolean; confirmedAt: string | null }; prospects: Prospect[]; people: { id: string; name: string; department: string | null }[]; report: SalesReport; rights: { add: boolean; assign: boolean; value: boolean; settings: boolean } }

export const STAGE: Record<string, string> = { prospect: 'New', contacted: 'Contacted', discovery: 'Discovery', proposal: 'Proposal', follow_up: 'Follow-up', won: 'Won', lost: 'Lost' };
export const OPEN_STAGES = ['prospect', 'contacted', 'discovery', 'proposal', 'follow_up'];
export const SERVICE: Record<string, string> = { website: 'Website', performance_marketing: 'Ads', social_media: 'Social media', seo: 'SEO', design: 'Design', video: 'Video', other: 'Other' };
export const SOURCE: Record<string, string> = { referral: 'Recommended to us', website: 'Our website', existing_client: 'Existing client', event: 'Event', social: 'Social media', outreach: 'We contacted them', other: 'Other' };
export const LOST: Record<string, string> = { price: 'Price', timing: 'Wrong time', competitor: 'Chose somebody else', no_answer: 'No answer', not_a_fit: 'Not a fit', duplicate: 'Entered twice', other: 'Other' };
export const ACTIVITY: Record<string, string> = { call: 'Call', meeting: 'Meeting', message: 'Message', note: 'Note' };
export const PROPOSAL: Record<string, [string, ChipTone]> = { draft: ['Draft', 'neutral'], sent: ['Sent, no answer yet', 'info'], accepted: ['Accepted', 'success'], declined: ['Declined', 'danger'], withdrawn: ['Withdrawn', 'neutral'] };
export const WORKFLOW: Record<string, string> = { website: 'Website', campaign: 'Campaign', design: 'Design', video: 'Video', general: 'Without fixed steps' };
export const isOpen = (p: Prospect) => OPEN_STAGES.includes(p.stage);
export const standing = (p: Prospect): [string, ChipTone] => ({
  won: p.setUpAt ? ['Won', 'success'] : ['Won, not set up', 'warning'], lost: ['Lost', 'neutral'], no_owner: ['Needs an owner', 'danger'], late: [`${plural(p.daysLate, 'day')} late`, 'danger'], today: ['Today', 'warning'], quiet: [`Quiet for ${plural(p.quietDays, 'day')}`, 'warning'], planned: ['Planned', 'neutral'],
} as Record<string, [string, ChipTone]>)[p.state] ?? [p.state, 'neutral'];
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
/** Project fee and monthly fee are different things and are never added together. */
export const worth = (v: { oneTime?: number | null; monthly?: number | null }) => [v.oneTime != null && rupees(v.oneTime), v.monthly != null && `${rupees(v.monthly)} a month`].filter(Boolean).join(' and ') || null;
export const services = (p: Pick<Prospect, 'services'>) => p.services.map(s => SERVICE[s] ?? s).join(', ');
/** "3 of 5", with the share only when there are enough decisions for one to mean something. */
export const share = (won: number, decided: number) => (!decided ? 'None decided' : `${won} of ${decided}${decided >= 5 ? ` (${Math.round((won / decided) * 100)}%)` : ''}`);
