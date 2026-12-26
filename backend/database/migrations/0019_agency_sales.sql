-- M8B: the agency's own sales. Additive only.
-- Companies that may become clients of the agency. Never patients or leads of a client: those stay with the client's own systems.

CREATE TABLE IF NOT EXISTS public.sales_settings (
  one BOOLEAN PRIMARY KEY DEFAULT true CHECK (one),
  stalled_days INTEGER NOT NULL DEFAULT 7 CHECK (stalled_days BETWEEN 1 AND 90),   -- no contact for this long, or a next step this late, is told to leadership
  owner_sees_value BOOLEAN NOT NULL DEFAULT false,                                  -- true = the owner of a prospect sees and writes its amounts; leadership always does
  confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ                                                          -- empty: proposed values, not yet confirmed by leadership
);
INSERT INTO public.sales_settings (one) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.prospects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  request_key UUID UNIQUE,                                                          -- the same form sent twice stays one prospect
  organisation TEXT NOT NULL,
  contact_name TEXT,
  contact_phone TEXT,
  contact_email TEXT,
  city TEXT,
  source TEXT NOT NULL CHECK (source IN ('referral', 'website', 'existing_client', 'event', 'social', 'outreach', 'other')),
  services TEXT[] NOT NULL CHECK (cardinality(services) > 0 AND services <@ ARRAY['website', 'performance_marketing', 'social_media', 'seo', 'design', 'video', 'other']),
  need TEXT,
  stage TEXT NOT NULL DEFAULT 'prospect' CHECK (stage IN ('prospect', 'contacted', 'discovery', 'proposal', 'follow_up', 'won', 'lost')),
  stage_since TIMESTAMPTZ NOT NULL DEFAULT now(),
  owner_id VARCHAR(20) REFERENCES public.users(id) ON DELETE RESTRICT,
  next_step TEXT,
  next_on DATE,
  one_time NUMERIC(14,2) CHECK (one_time >= 0),                                     -- a project fee; empty = not known, never zero
  monthly NUMERIC(14,2) CHECK (monthly >= 0),                                       -- a retainer each month
  closed_on DATE,
  lost_kind TEXT CHECK (lost_kind IN ('price', 'timing', 'competitor', 'no_answer', 'not_a_fit', 'duplicate', 'other')),
  close_note TEXT,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,                  -- set once, when a person confirms the client after a win
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  set_up_at TIMESTAMPTZ,
  demo_group TEXT,                                                                  -- demo accounts and real staff never see each other's prospects
  version INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT open_prospect_has_owner_and_next_step CHECK (stage IN ('won', 'lost') OR (owner_id IS NOT NULL AND next_step IS NOT NULL AND next_on IS NOT NULL)),
  CONSTRAINT closed_has_a_day CHECK ((stage IN ('won', 'lost')) = (closed_on IS NOT NULL)),
  CONSTRAINT lost_has_a_reason CHECK ((stage = 'lost') = (lost_kind IS NOT NULL)),
  CONSTRAINT only_a_win_is_set_up CHECK (set_up_at IS NULL OR stage = 'won')
);
CREATE INDEX IF NOT EXISTS idx_prospects_owner ON public.prospects(owner_id) WHERE stage NOT IN ('won', 'lost');

-- what happened with a prospect: calls, meetings, messages. Entries are never changed.
CREATE TABLE IF NOT EXISTS public.prospect_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prospect_id UUID NOT NULL REFERENCES public.prospects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('call', 'meeting', 'message', 'note')),
  happened_on DATE NOT NULL,
  people TEXT,
  summary TEXT NOT NULL,
  recorded_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_prospect_activities ON public.prospect_activities(prospect_id, happened_on DESC);
DROP TRIGGER IF EXISTS prospect_activity_fixed ON public.prospect_activities;
CREATE TRIGGER prospect_activity_fixed BEFORE UPDATE ON public.prospect_activities FOR EACH ROW EXECUTE FUNCTION public.ad_records_append_only();

CREATE TABLE IF NOT EXISTS public.proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  prospect_id UUID NOT NULL REFERENCES public.prospects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  link TEXT,
  one_time NUMERIC(14,2) CHECK (one_time >= 0),
  monthly NUMERIC(14,2) CHECK (monthly >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'declined', 'withdrawn')),
  sent_on DATE,
  valid_until DATE,
  answered_on DATE,
  answer_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sent_has_a_day CHECK (status IN ('draft', 'withdrawn') OR sent_on IS NOT NULL),
  CONSTRAINT answer_has_a_day CHECK ((status IN ('accepted', 'declined')) = (answered_on IS NOT NULL)),
  CONSTRAINT valid_after_sent CHECK (valid_until IS NULL OR sent_on IS NULL OR valid_until >= sent_on)
);
CREATE INDEX IF NOT EXISTS idx_proposals_prospect ON public.proposals(prospect_id, created_at DESC);

-- monthly targets; the newest entry of a month counts, older ones stay
CREATE TABLE IF NOT EXISTS public.sales_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  month DATE NOT NULL CHECK (extract(day FROM month) = 1),
  one_time NUMERIC(14,2) CHECK (one_time >= 0),
  monthly NUMERIC(14,2) CHECK (monthly >= 0),
  wins INTEGER CHECK (wins BETWEEN 0 AND 1000),
  demo_group TEXT,
  recorded_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_sales_targets ON public.sales_targets(month, created_at DESC);
DROP TRIGGER IF EXISTS sales_target_fixed ON public.sales_targets;
CREATE TRIGGER sales_target_fixed BEFORE UPDATE ON public.sales_targets FOR EACH ROW EXECUTE FUNCTION public.ad_records_append_only();

-- the same history as decisions, commitments, documents and recharges
ALTER TABLE public.record_events ADD COLUMN IF NOT EXISTS prospect_id UUID REFERENCES public.prospects(id) ON DELETE CASCADE;
ALTER TABLE public.record_events DROP CONSTRAINT IF EXISTS event_of_one_record;
ALTER TABLE public.record_events ADD CONSTRAINT event_of_one_record CHECK (num_nonnulls(decision_id, commitment_id, document_id, recharge_id, prospect_id) = 1);
CREATE INDEX IF NOT EXISTS idx_events_prospect ON public.record_events(prospect_id, created_at) WHERE prospect_id IS NOT NULL;
