-- M7B: confirmed daily reports and the knowledge base. Additive only.

-- ---- daily reports ----
-- What happened is read from the records themselves. Only what an employee confirmed is stored: one row for each confirmation, never changed afterwards.
CREATE TABLE IF NOT EXISTS public.daily_report_settings (
  only_row BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
  starts_on DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,  -- earlier days are never called missing
  reminders BOOLEAN NOT NULL DEFAULT true,
  remind_at TIME,                                                            -- empty = the end of the working day approved in the HR rules
  updated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.daily_report_settings DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.daily_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  facts JSONB NOT NULL,          -- the records as they stood when the person confirmed
  digest TEXT NOT NULL,          -- of the finished events only, to notice what changed afterwards
  note TEXT,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, day, version)
);
CREATE INDEX IF NOT EXISTS idx_daily_reports_day ON public.daily_reports(day, user_id);
CREATE OR REPLACE FUNCTION public.daily_reports_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'a confirmed daily report cannot be changed; confirm a new version'; END $$;
DROP TRIGGER IF EXISTS daily_reports_no_update ON public.daily_reports;
CREATE TRIGGER daily_reports_no_update BEFORE UPDATE ON public.daily_reports FOR EACH ROW EXECUTE FUNCTION public.daily_reports_fixed();
CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON public.audit_log(actor_id, created_at);

-- ---- knowledge base: one document, many versions, at most one published and one in preparation ----
CREATE TABLE IF NOT EXISTS public.knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY,
  demo_group TEXT,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('sop', 'template', 'policy', 'training', 'client', 'guide')),
  department TEXT,                                                           -- empty = every department
  client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
  audience TEXT NOT NULL DEFAULT 'everyone' CHECK (audience IN ('leadership', 'managers', 'everyone')),
  owner_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  review_on DATE,
  archived_at TIMESTAMPTZ,
  archived_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  archive_reason TEXT,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT client_document_names_a_client CHECK ((category = 'client') = (client_id IS NOT NULL)),
  CONSTRAINT archived_says_why CHECK (archived_at IS NULL OR archive_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_knowledge_title ON public.knowledge_documents(COALESCE(demo_group, ''), lower(title), COALESCE(client_id::text, '')) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS public.knowledge_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  rev INTEGER NOT NULL DEFAULT 1,                                            -- grows with every saved change of a draft
  body TEXT NOT NULL,
  change_note TEXT,
  source_url TEXT CHECK (source_url ~* '^https?://'),
  effective_on DATE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'published', 'superseded', 'dropped')),
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ,
  UNIQUE (document_id, version),
  CONSTRAINT published_has_a_date CHECK (status NOT IN ('published', 'superseded') OR (published_at IS NOT NULL AND effective_on IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_knowledge_published ON public.knowledge_versions(document_id) WHERE status = 'published';
CREATE UNIQUE INDEX IF NOT EXISTS uq_knowledge_open ON public.knowledge_versions(document_id) WHERE status IN ('draft', 'review');
CREATE OR REPLACE FUNCTION public.knowledge_published_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('published', 'superseded') AND (NEW.body <> OLD.body OR NEW.version <> OLD.version OR NEW.source_url IS DISTINCT FROM OLD.source_url OR NEW.effective_on IS DISTINCT FROM OLD.effective_on OR NEW.published_at <> OLD.published_at
     OR NEW.status NOT IN ('published', 'superseded') OR (OLD.status = 'superseded' AND NEW.status <> 'superseded')) THEN
    RAISE EXCEPTION 'a published version cannot be changed; publish a new one';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS knowledge_versions_fixed ON public.knowledge_versions;
CREATE TRIGGER knowledge_versions_fixed BEFORE UPDATE ON public.knowledge_versions FOR EACH ROW EXECUTE FUNCTION public.knowledge_published_fixed();

-- documents use the same history and the same evidence table as decisions and commitments
ALTER TABLE public.record_events ADD COLUMN IF NOT EXISTS document_id UUID REFERENCES public.knowledge_documents(id) ON DELETE CASCADE;
ALTER TABLE public.record_events DROP CONSTRAINT IF EXISTS event_of_one_record;
ALTER TABLE public.record_events ADD CONSTRAINT event_of_one_record CHECK (num_nonnulls(decision_id, commitment_id, document_id) = 1);
CREATE INDEX IF NOT EXISTS idx_events_document ON public.record_events(document_id, created_at) WHERE document_id IS NOT NULL;
ALTER TABLE public.record_evidence ADD COLUMN IF NOT EXISTS document_id UUID REFERENCES public.knowledge_documents(id) ON DELETE CASCADE;
ALTER TABLE public.record_evidence DROP CONSTRAINT IF EXISTS evidence_of_one_record;
ALTER TABLE public.record_evidence ADD CONSTRAINT evidence_of_one_record CHECK (num_nonnulls(decision_id, commitment_id, document_id) = 1);
CREATE INDEX IF NOT EXISTS idx_evidence_document ON public.record_evidence(document_id) WHERE document_id IS NOT NULL;

INSERT INTO public.approval_rules (kind, remind_after_hours, escalate_after_hours, escalate_to) VALUES ('document', 24, 48, '{leadership}') ON CONFLICT (kind) DO NOTHING;
