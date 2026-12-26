import type { ChipTone } from '@/components/ui/StatusChip';
import type { Evidence, RecordEvent } from '@/lib/approvals';

export interface Version { id: string; version: number; rev: number; status: 'draft' | 'review' | 'published' | 'superseded' | 'dropped'; body: string; changeNote: string | null; sourceUrl: string | null; effectiveOn: string | null; publishedAt: string | null; submittedAt: string | null; by: string | null; decidedBy: string | null }
export interface Doc {
  id: string; number: number; title: string; category: string; department: string | null; clientId: string | null; clientName: string | null; audience: string; ownerId: string | null; ownerName: string | null; reviewOn: string | null; reviewLate: boolean; archivedAt: string | null; archiveReason: string | null;
  publishedVersion: number | null; effectiveOn: string | null; publishedAt: string | null; publishedBy: string | null; canRead: boolean; openStatus: 'draft' | 'review' | null; openVersion: number | null; writerId: string | null; writer: string | null; snippet?: string | null;
  rights: { edit: boolean; submit: boolean; decide: boolean; drop: boolean; revise: boolean; details: boolean; reviewed: boolean; archive: boolean; restore: boolean; evidence: boolean }; versions?: Version[]; files?: Evidence[]; history?: RecordEvent[];
}
export interface DocList { today: string; documents: Doc[] }
export const CATEGORY: Record<string, string> = { sop: 'Working method', template: 'Template', policy: 'Company policy', training: 'Training', client: 'Client instructions', guide: 'Guide' };
/** One word for where a document stands. A draft is never shown as valid. */
export const docState = (d: Doc): [string, ChipTone] => d.archivedAt ? ['Archived', 'neutral'] : d.reviewLate ? ['Review due', 'warning'] : d.publishedVersion ? ['Published', 'success'] : d.openStatus === 'review' ? ['Being reviewed', 'warning'] : ['Draft, not valid yet', 'neutral'];
export const versionWord: Record<Version['status'], string> = { draft: 'Draft', review: 'Being reviewed', published: 'Published', superseded: 'Replaced', dropped: 'Dropped' };
