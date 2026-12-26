import { isLeadershipRole, isStaffRole } from './access';
import { involvedClientSql } from './clientAccess';
import type { Db } from './hrPolicy';

// The knowledge base. Employees read only the published version. A draft is a proposal: it is shown to the people who write, own or approve it, always marked as a draft.
export const CATEGORIES = ['sop', 'template', 'policy', 'training', 'client', 'guide'];
export interface DocLike { category: string; department: string | null; createdById?: string | null }
export const isManager = (u: any) => u.role !== 'viewer' && (isStaffRole(u.role) || !!u.isHead);
/** Company policy is published by leadership only; everything else by operations, leadership or the head of the department it belongs to. */
export const mayPublish = (u: any, d: DocLike) => (d.category === 'policy' ? isLeadershipRole(u.role) : isStaffRole(u.role) || (!!u.isHead && u.role !== 'viewer' && !!d.department && d.department === u.department));

/** Binds, in this order: my id, leadership, staff or head, my department, my demo group, staff, head. */
export const reader = (u: any) => [u.id, isLeadershipRole(u.role), isManager(u), u.department || '', u.demoGroup ?? null, isStaffRole(u.role), !!u.isHead && u.role !== 'viewer'];
const client = `(d.client_id IS NULL OR $6::boolean OR EXISTS (SELECT 1 FROM public.clients c WHERE c.id = d.client_id AND c.archived_at IS NULL AND ${involvedClientSql('c', 1)}))`;
const audience = `(d.audience = 'everyone' OR (d.audience = 'managers' AND $3::boolean) OR $2::boolean)`;
const mine = `(d.created_by = $1 OR d.owner_id = $1)`;
/** Reading the published text. */
export const READ_SQL = `(d.demo_group IS NOT DISTINCT FROM $5::text AND ($2::boolean OR ${mine} OR (${audience} AND (d.department IS NULL OR $6::boolean OR d.department = $4) AND ${client})))`;
/** Reading what is not published yet: writers, the owner, and those who may publish it and may read it. */
export const DRAFT_SQL = `(d.demo_group IS NOT DISTINCT FROM $5::text AND ($2::boolean OR ${mine} OR EXISTS (SELECT 1 FROM public.knowledge_versions w WHERE w.document_id = d.id AND w.status IN ('draft', 'review') AND w.created_by = $1)
  OR (d.category <> 'policy' AND ${audience} AND ($6::boolean OR ($7::boolean AND d.department = $4)))))`;

/** Published documents that contain every word, for one reader. Also what Cortex may quote later: it never sees more than the person asking. */
export async function searchPublished(db: Db, u: any, text: string, limit = 200): Promise<{ id: string; title: string; version: number; body: string }[]> {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8).map(w => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  return (await db.query(`SELECT d.id, d.title, v.version, v.body FROM public.knowledge_documents d JOIN public.knowledge_versions v ON v.document_id = d.id AND v.status = 'published'
    WHERE d.archived_at IS NULL AND ${READ_SQL} AND NOT EXISTS (SELECT 1 FROM unnest($7::text[]) w WHERE lower(d.title || ' ' || v.body) NOT LIKE w) ORDER BY d.title LIMIT $8`, [...reader(u).slice(0, 6), words, limit])).rows;
}
/** The line in which the first word is found. */
export const snippet = (body: string, text: string) => {
  const w = text.toLowerCase().split(/\s+/).filter(Boolean)[0] ?? '', line = body.split('\n').find(l => w && l.toLowerCase().includes(w)) ?? body.split('\n').find(l => l.trim() && !l.startsWith('#')) ?? '';
  const at = Math.max(0, line.toLowerCase().indexOf(w) - 60), cut = line.slice(at, at + 180).replace(/^[#\-*\s\d.]+/, '').trim();
  return `${at ? '…' : ''}${cut}${line.length > at + 180 ? '…' : ''}`;
};
