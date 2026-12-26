import type { ChipTone } from '@/components/ui/StatusChip';

// Shapes and words for client owners, leave cover, the access register and offboarding. The server works out every gap and risk; nothing is judged here.
export interface Holder { id: string; name: string; since: string; able: boolean }
export interface OwnedClient { id: string; name: string; required: boolean; primary: Holder | null; backup: Holder | null; gaps: ('owner' | 'backup')[]; nextReviewOn?: string | null }
export interface CoverNeed {
  clientId: string; clientName: string; leaveId: number; ownerId: string; ownerName: string; backupId: string | null; backupName: string | null; backupAway: boolean; from: string; to: string; daysUntil: number; settled: boolean;
  cover: { id: string; userId: string; name: string; able: boolean; status: string; note: string | null; steps: { text: string; done: boolean }[]; answerNote: string | null } | null; work?: { id: string; title: string; due: string }[]; mine?: boolean;
}
export interface Plan { frequency: string | null; channel: string | null; note: string | null; lastContactOn: string | null; nextReviewOn: string | null; version: number; updatedBy: string | null }
export interface ClientOwnership extends OwnedClient {
  today: string; plan: Plan | null; suggested: { id: string; name: string }[]; cover: CoverNeed[]; rights: { setOwners: boolean; editPlan: boolean; arrangeCover: boolean };
  history: { id: string; function: string; name: string; from: string; to: string | null; endReason: string | null; setBy: string | null }[]; pastCover: { id: string; ownerName: string; coverName: string; from: string; to: string; status: string; endedReason: string | null }[];
}
export const FREQUENCY: Record<string, string> = { weekly: 'Every week', fortnightly: 'Every two weeks', monthly: 'Every month', quarterly: 'Every three months' };
export const CHANNEL: Record<string, string> = { call: 'Phone call', video: 'Video call', meeting: 'Meeting in person', email: 'Email', chat: 'Chat' };

export interface Role { userId: string | null; name: string | null; party: string | null; gone: boolean; leaving: boolean }
export interface Risk { key: string; level: 'high' | 'medium'; text: string }
export interface Account {
  id: string; clientId: string | null; clientName: string | null; branchId: string | null; branchName: string | null; platform: string; label: string; identifier: string | null; status: string; version: number; owner: Role | null; billing: Role | null; secondary: Role | null;
  lastVerifiedOn: string | null; verifiedBy: string | null; nextReviewOn: string | null; evidence: string | null; vaultReference: string | null; note: string | null; grants: { id: string; userId: string | null; name: string; level: string; gone: boolean; leaving: boolean }[]; risks: Risk[];
}
export const PLATFORM: Record<string, string> = { google_ads: 'Google Ads', meta_ads: 'Meta Ads', website: 'Website', domain: 'Domain', hosting: 'Hosting', crm: 'CRM', drive: 'Google Drive', analytics: 'Analytics', social: 'Social account', other: 'Other' };
export const PARTY: Record<string, string> = { client: 'Client', agency: 'Our agency', vendor: 'Outside vendor' };
export const LEVEL: Record<string, string> = { admin: 'Administrator', editor: 'Can edit', viewer: 'Can view' };
export const ACCOUNT_STATUS: Record<string, [string, ChipTone]> = { active: ['In use', 'success'], transfer_pending: ['Being transferred', 'warning'], closed: ['Closed', 'neutral'] };
export const riskTone = (r: Risk[]): ChipTone => (r.some(x => x.level === 'high') ? 'danger' : r.length ? 'warning' : 'success');
