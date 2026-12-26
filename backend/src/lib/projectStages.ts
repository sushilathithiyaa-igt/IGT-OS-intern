import type { Pool } from 'pg';

// The delivery workflows. Every one is the same simple thing: an ordered list of stages, one active at a time.
//   work             someone does it and marks it finished
//   review           the project lead or operations checks it (internal review, QA)
//   client_approval  the client's answer is recorded with the name of the person who gave it
//   release          the final hand-over; reachable only after everything before it is done
export type StageKind = 'work' | 'review' | 'client_approval' | 'release';
export const STAGE_KINDS: StageKind[] = ['work', 'review', 'client_approval', 'release'];
export const WORKFLOWS: Record<string, [string, StageKind][]> = {
  website: [['Requirements', 'work'], ['Design', 'work'], ['Client approval of design', 'client_approval'], ['Development', 'work'], ['QA', 'review'], ['Client UAT', 'client_approval'], ['Approved launch', 'release']],
  design: [['Brief', 'work'], ['Design', 'work'], ['Internal review', 'review'], ['Client approval', 'client_approval'], ['Delivery', 'release']],
  video: [['Script', 'work'], ['Shoot', 'work'], ['Editing', 'work'], ['Internal review', 'review'], ['Client approval', 'client_approval'], ['Final delivery', 'release']],
  campaign: [['Campaign request', 'work'], ['Internal review', 'review'], ['Approved setup', 'work'], ['Monitoring', 'work'], ['Reporting', 'release']],
  general: [],
};
export const WORKFLOW_NAMES = Object.keys(WORKFLOWS);

/** Creates the stages of a workflow. The project lead owns them until someone else is chosen; only the last stage takes the project's target date. */
export async function createStages(db: { query: Pool['query'] }, projectId: string, workflow: string, leadId: string | null, targetDate: string | null) {
  const stages = WORKFLOWS[workflow] || [];
  for (let i = 0; i < stages.length; i++) {
    await db.query(
      `INSERT INTO public.project_stages (project_id, position, name, kind, status, owner_id, due_date) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [projectId, i + 1, stages[i][0], stages[i][1], i === 0 ? 'active' : 'pending', leadId, i === stages.length - 1 ? targetDate : null]);
  }
}
