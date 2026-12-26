import type { ChipTone } from '@/components/ui/StatusChip';

// Shapes and words for the approvals inbox, decisions and client commitments. The server decides who may do what; nothing is judged here.
export type Act = 'approve' | 'reject' | 'corrections' | 'give';
export interface Person { id: string; name: string | null; department?: string | null }
export interface InboxItem {
  key: string; kind: string; id: string; title: string; detail: string | null; clientId: string | null; clientName: string | null; requester: Person | null; since: string; hours: number; late: 'late' | 'escalated' | null;
  version: string; round: number; stage: string; facts: [string, string][]; link: string; taskId: string | null; returned: string | null; waitsFor: string | null; waitingOn: (string | null)[]; asked: boolean; decidable: boolean; mine: boolean; actions: Act[]; why: string | null; forMe: boolean;
}
export interface HistoryItem { kind: string; id: string; title: string; clientId: string | null; clientName: string | null; requesterName: string | null; department: string | null; deciderName: string | null; byMe: boolean; outcome: string; at: string; note: string | null; version: string | number | null; taskId: string | null; link: string | null }
export interface Summary { forMe: number; late: number; escalated: number; oldestHours: number | null; byKind: { kind: string; count: number }[]; canDecide: number; sent: number; returned: number; top: { key: string; kind: string; title: string; clientName: string | null; requester: string | null; hours: number; late: string | null }[] }
export interface Rule { kind: string; remindAfter: number | null; escalateAfter: number | null; escalateTo: string[]; soonDays: number | null; updatedBy: string | null; updatedAt: string | null }

export const KIND: Record<string, string> = { task: 'Finished work', creative: 'Creative review', client: 'Client approval', time: 'Manual time', leave: 'Leave', access: 'Access', offboarding: 'Leaving', decision: 'Decision', document: 'Document', expense: 'Expense', recharge: 'Ad recharge', invoice: 'Invoice', vendor_payment: 'Supplier bill' };
export const OUTCOME: Record<string, [string, ChipTone]> = { approved: ['Approved', 'success'], verified: ['Checked', 'success'], corrections: ['Sent back', 'warning'], rejected: ['Rejected', 'danger'] };
export const ACT: Record<Act, string> = { approve: 'Approve', corrections: 'Ask for changes', reject: 'Reject', give: 'Record as given' };
export const waited = (h: number) => (h < 1 ? 'less than an hour' : h < 48 ? `${h} ${h === 1 ? 'hour' : 'hours'}` : `${Math.floor(h / 24)} days`);

export interface Evidence { id: string; label: string; url: string | null; fileName: string | null; by: string | null; at: string }
export interface RecordEvent { id: string; kind: string; note: string | null; changes: Record<string, unknown> | null; version: number; by: string | null; at: string }
export interface Decision {
  id: string; number: number; title: string; decision: string; rationale: string | null; scope: 'company' | 'department' | 'client'; department: string | null; clientId: string | null; clientName: string | null; projectId: string | null; projectName: string | null; meetingId: string | null; meetingTitle: string | null; audience: string;
  decidedOn: string; effectiveOn: string; makerId: string; makerName: string | null; status: 'draft' | 'approved' | 'superseded' | 'void'; submittedAt: string | null; version: number; createdById: string; createdBy: string | null; createdAt: string; approvedBy: string | null; approvedAt: string | null; endedAt: string | null; endReason: string | null;
  supersedesId: string | null; supersedesNumber: number | null; supersedesTitle: string | null; supersededById: string | null; supersededByNumber: number | null; evidence: number;
  rights: { edit: boolean; submit: boolean; decide: boolean; void: boolean; evidence: boolean; replace: boolean }; history?: RecordEvent[]; files?: Evidence[];
}
export const AUDIENCE: Record<string, string> = { everyone: 'Everyone', managers: 'Operations, leadership and department heads', leadership: 'Leadership only' };
export const decisionState = (d: Pick<Decision, 'status' | 'submittedAt'>): [string, ChipTone] => d.status === 'draft' ? (d.submittedAt ? ['Waiting for approval', 'warning'] : ['Draft, not a decision yet', 'neutral']) : d.status === 'approved' ? ['In force', 'success'] : d.status === 'superseded' ? ['Replaced', 'neutral'] : ['Void', 'danger'];

export interface Commitment {
  id: string; number: number; clientId: string; clientName: string; branchId: string | null; branchName: string | null; title: string; details: string | null; owner: { id: string; name: string; able: boolean } | null; clientOwner: Person | null; backup: Person | null; dueOn: string | null; confirmed: boolean; status: string; state: string; daysLate: number; unassigned: boolean;
  task: { id: string; title: string; status: string } | null; project: { id: string; name: string } | null; meeting: { id: string; title: string } | null; waitingOn: string | null; blocker: string | null; escalatedAt: string | null; escalatedBy: string | null; escalationNote: string | null; closedAt: string | null; closedBy: string | null; closeNote: string | null;
  evidence: number; version: number; createdBy: string | null; createdById: string | null; createdAt: string; rights: { manage: boolean; work: boolean }; history?: RecordEvent[]; files?: Evidence[];
}
export interface CommitmentList { today: string; soonDays: number; commitments: Commitment[] }
export const PARTY: Record<string, string> = { client: 'the client', agency: 'our team', vendor: 'a vendor' };
export const commitmentState = (c: Commitment): [string, ChipTone] => ({
  done: ['Kept', 'success'], cancelled: ['Cancelled', 'neutral'], unconfirmed: ['To confirm', 'warning'], late: [`${c.daysLate} ${c.daysLate === 1 ? 'day' : 'days'} late`, 'danger'], today: ['Due today', 'warning'], soon: ['Due soon', 'warning'], planned: ['Planned', 'neutral'],
} as Record<string, [string, ChipTone]>)[c.state] ?? [c.state, 'neutral'];
const EVENT: Record<string, string> = { drafted: 'Drafted', edited: 'Changed', submitted: 'Sent for approval', returned: 'Sent back', approved: 'Approved', rejected: 'Rejected', superseded: 'Replaced', voided: 'Voided', document_added: 'Document added', added: 'Written down', confirmed: 'Confirmed', started: 'Started', blocked: 'Blocked', unblocked: 'Unblocked', escalated: 'Help asked for', completed: 'Kept', cancelled: 'Cancelled', reopened: 'Opened again', evidence_added: 'Evidence added', published: 'Published', taken_back: 'Taken back', dropped: 'Dropped', reviewed: 'Checked, still correct', archived: 'Archived', restored: 'Restored', paid: 'Payment recorded', payment_failed: 'Payment failed', balance_confirmed: 'Balance confirmed', contacted: 'Contact written down', moved: 'Stage or next step changed', reassigned: 'New owner', won: 'Won', lost: 'Lost', set_up: 'Client set up', proposal_drafted: 'Proposal written', proposal_changed: 'Proposal changed', proposal_sent: 'Proposal sent', proposal_accepted: 'Proposal accepted', proposal_declined: 'Proposal declined', proposal_withdrawn: 'Proposal withdrawn', checked: 'Check done', unchecked: 'Check taken back', issued: 'Written down as in Zoho', recorded: 'Written down', matched: 'Matched', unmatched: 'Match undone', settled: 'Settled without an invoice' };
export const eventWord = (k: string) => EVENT[k] ?? k;
