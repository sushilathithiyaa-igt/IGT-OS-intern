-- M7A: approvals inbox settings, access requests, the decisions register and the client commitments register. Additive only.
-- The inbox itself stores no approvals: tasks, posts, leave, offboarding and expenses keep their own records and rules.

-- ---- reminders: when somebody is reminded of a waiting approval and when leadership is told. Empty = off. ----
CREATE TABLE IF NOT EXISTS public.approval_rules (
  kind TEXT PRIMARY KEY,
  remind_after_hours INTEGER CHECK (remind_after_hours BETWEEN 1 AND 720),
  escalate_after_hours INTEGER CHECK (escalate_after_hours BETWEEN 1 AND 1440),
  escalate_to TEXT[] NOT NULL DEFAULT '{leadership}' CHECK (escalate_to <@ ARRAY['primary', 'backup', 'operations', 'leadership'] AND cardinality(escalate_to) > 0),
  soon_days INTEGER CHECK (soon_days BETWEEN 1 AND 60),           -- commitments only: how early one counts as coming up
  updated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT escalation_after_reminder CHECK (remind_after_hours IS NULL OR escalate_after_hours IS NULL OR escalate_after_hours >= remind_after_hours)
);
INSERT INTO public.approval_rules (kind, remind_after_hours, escalate_after_hours, escalate_to, soon_days) VALUES
  ('task', 24, 48, '{leadership}', NULL), ('creative', 24, 48, '{leadership}', NULL), ('client', 24, 48, '{leadership}', NULL), ('time', 24, 48, '{leadership}', NULL), ('leave', 24, 48, '{leadership}', NULL),
  ('access', 24, 48, '{leadership}', NULL), ('offboarding', 24, 48, '{leadership}', NULL), ('decision', 24, 48, '{leadership}', NULL), ('expense', 24, 48, '{leadership}', NULL),
  ('commitment', 24, 48, '{primary,backup,operations}', 7) ON CONFLICT (kind) DO NOTHING;
-- One row per person, item, waiting period and step: the key is what makes a second alert impossible.
CREATE TABLE IF NOT EXISTS public.approval_reminders (
  item TEXT NOT NULL,
  since TIMESTAMPTZ NOT NULL,
  step TEXT NOT NULL CHECK (step IN ('reminder', 'escalation')),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (item, since, step, user_id)
);

-- ---- access requests: asking for access to an outside account. The access register stays the record of who has it. ----
CREATE TABLE IF NOT EXISTS public.access_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_group TEXT,
  requested_by VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,  -- empty = the company's own account
  platform TEXT NOT NULL CHECK (platform IN ('google_ads', 'meta_ads', 'website', 'domain', 'hosting', 'crm', 'drive', 'analytics', 'social', 'other')),
  account_label TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('admin', 'editor', 'viewer')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'returned', 'approved', 'rejected', 'withdrawn', 'given')),
  version INTEGER NOT NULL DEFAULT 1,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  account_id UUID REFERENCES public.access_accounts(id) ON DELETE SET NULL,
  given_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  given_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT nobody_decides_their_own_access CHECK (decided_by IS NULL OR decided_by <> requested_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_access_request_open ON public.access_requests(requested_by, COALESCE(client_id::text, ''), platform, lower(account_label)) WHERE status IN ('pending', 'returned', 'approved');
CREATE INDEX IF NOT EXISTS idx_access_requests_status ON public.access_requests(status, submitted_at);

-- ---- decisions ----
CREATE TABLE IF NOT EXISTS public.decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY,
  demo_group TEXT,
  title TEXT NOT NULL,
  decision TEXT NOT NULL,
  rationale TEXT,
  scope TEXT NOT NULL DEFAULT 'company' CHECK (scope IN ('company', 'department', 'client')),
  department TEXT,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  meeting_id UUID REFERENCES public.meetings(id) ON DELETE SET NULL,
  audience TEXT NOT NULL DEFAULT 'managers' CHECK (audience IN ('leadership', 'managers', 'everyone')),
  decided_on DATE NOT NULL,
  effective_on DATE NOT NULL,
  maker_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,      -- who made the decision
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'superseded', 'void')),
  submitted_at TIMESTAMPTZ,                                                  -- a draft waiting for approval
  supersedes_id UUID REFERENCES public.decisions(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,    -- who approved this record of it
  approved_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  end_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT decision_scope_named CHECK (scope <> 'department' OR department IS NOT NULL),
  CONSTRAINT decision_not_its_own_successor CHECK (supersedes_id IS NULL OR supersedes_id <> id),
  CONSTRAINT approved_has_a_date CHECK (status NOT IN ('approved', 'superseded') OR approved_at IS NOT NULL)
);
-- only one approved decision can take the place of an earlier one
CREATE UNIQUE INDEX IF NOT EXISTS uq_decision_successor ON public.decisions(supersedes_id) WHERE status IN ('approved', 'superseded') AND supersedes_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_decision_draft ON public.decisions(created_by, lower(title)) WHERE status = 'draft';
CREATE INDEX IF NOT EXISTS idx_decisions_status ON public.decisions(status, effective_on DESC);

-- ---- commitments made to clients ----
CREATE TABLE IF NOT EXISTS public.client_commitments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  branch_id UUID,
  title TEXT NOT NULL,
  details TEXT,
  owner_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,       -- the accountable employee
  due_on DATE,
  confirmed_at TIMESTAMPTZ,                                                  -- owner and date are only a suggestion until somebody responsible confirms them
  confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  meeting_id UUID REFERENCES public.meetings(id) ON DELETE SET NULL,
  waiting_on TEXT CHECK (waiting_on IN ('client', 'agency', 'vendor')),
  blocker TEXT,
  blocked_at TIMESTAMPTZ,
  escalated_at TIMESTAMPTZ,
  escalated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  escalation_note TEXT,
  closed_at TIMESTAMPTZ,
  closed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  close_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT commitment_branch_same_client FOREIGN KEY (branch_id, client_id) REFERENCES public.client_branches(id, client_id),
  CONSTRAINT commitment_blocker_names_a_party CHECK ((blocker IS NULL) = (waiting_on IS NULL)),
  CONSTRAINT closed_commitment_says_why CHECK (status NOT IN ('done', 'cancelled') OR (closed_at IS NOT NULL AND close_note IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_commitment_open ON public.client_commitments(client_id, lower(title)) WHERE status IN ('open', 'in_progress');
CREATE INDEX IF NOT EXISTS idx_commitments_client ON public.client_commitments(client_id, status);
CREATE INDEX IF NOT EXISTS idx_commitments_owner ON public.client_commitments(owner_id) WHERE status IN ('open', 'in_progress');

-- ---- shared by both registers: evidence, and a history that can only grow ----
CREATE TABLE IF NOT EXISTS public.record_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id UUID REFERENCES public.decisions(id) ON DELETE CASCADE,
  commitment_id UUID REFERENCES public.client_commitments(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT CHECK (url ~* '^https?://'),
  file_name TEXT,
  mime_type TEXT,
  file_data BYTEA,
  added_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT evidence_of_one_record CHECK ((decision_id IS NULL) <> (commitment_id IS NULL)),
  CONSTRAINT evidence_link_or_file CHECK ((url IS NULL) <> (file_data IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_evidence_decision ON public.record_evidence(decision_id) WHERE decision_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_evidence_commitment ON public.record_evidence(commitment_id) WHERE commitment_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.record_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id UUID REFERENCES public.decisions(id) ON DELETE CASCADE,
  commitment_id UUID REFERENCES public.client_commitments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  note TEXT,
  changes JSONB,
  version INTEGER NOT NULL,
  actor_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT event_of_one_record CHECK ((decision_id IS NULL) <> (commitment_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_events_decision ON public.record_events(decision_id, created_at) WHERE decision_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_commitment ON public.record_events(commitment_id, created_at) WHERE commitment_id IS NOT NULL;
CREATE OR REPLACE FUNCTION public.record_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.note IS DISTINCT FROM OLD.note OR NEW.kind <> OLD.kind OR NEW.changes IS DISTINCT FROM OLD.changes OR NEW.version <> OLD.version OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'the history of a decision or commitment cannot be changed';
  END IF;
  RETURN NEW; -- only the reference to a deleted employee may be cleared
END $$;
DROP TRIGGER IF EXISTS record_events_no_update ON public.record_events;
CREATE TRIGGER record_events_no_update BEFORE UPDATE ON public.record_events FOR EACH ROW EXECUTE FUNCTION public.record_events_append_only();

-- the inbox reads the review steps of a task from the audit log
CREATE INDEX IF NOT EXISTS idx_audit_task_steps ON public.audit_log(entity_id, created_at) WHERE action = 'task_status_change';
