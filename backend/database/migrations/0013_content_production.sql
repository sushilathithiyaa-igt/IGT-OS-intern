-- M5: social content becomes the full production workflow. Additive: every 0009 stage, column and rule keeps its meaning.
--   One content item = ONE creative asset = ONE monthly deliverable, however many platforms it is published on.
--   stage = where the item is overall; step = the exact position inside "planned", "in production" and "awaiting approval":
--     idea, brief | script, design (or shooting), editing | internal_review, client_approval

ALTER TABLE public.content_items DROP CONSTRAINT IF EXISTS content_items_stage_check;
ALTER TABLE public.content_items ADD CONSTRAINT content_items_stage_check CHECK (stage IN
  ('planned', 'in_production', 'awaiting_approval', 'changes_requested', 'rejected', 'approved', 'scheduled', 'published', 'cancelled'));
ALTER TABLE public.content_items DROP CONSTRAINT IF EXISTS content_items_content_type_check;
ALTER TABLE public.content_items ADD CONSTRAINT content_items_content_type_check CHECK (content_type IN
  ('reel', 'poster', 'carousel', 'video', 'story', 'short', 'gbp_post', 'facebook_post', 'linkedin_post', 'blog', 'ad_creative', 'other'));

ALTER TABLE public.content_items
  ADD COLUMN IF NOT EXISTS step TEXT,
  ADD COLUMN IF NOT EXISTS stage_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS branch_id UUID,
  ADD COLUMN IF NOT EXISTS due_date DATE,                 -- the day the finished creative is needed (planned_date = the day it goes live)
  ADD COLUMN IF NOT EXISTS deliverable_month DATE,        -- the month it counts towards; moving the publishing day does not move the commitment
  ADD COLUMN IF NOT EXISTS script TEXT,
  ADD COLUMN IF NOT EXISTS caption TEXT,
  ADD COLUMN IF NOT EXISTS hashtags TEXT,
  ADD COLUMN IF NOT EXISTS writer_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,   -- script or copy
  ADD COLUMN IF NOT EXISTS shooter_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,  -- shooting (video formats only)
  ADD COLUMN IF NOT EXISTS needs_client_approval BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS client_approved_by TEXT,       -- the person at the client who approved
  ADD COLUMN IF NOT EXISTS blocked_reason TEXT,
  ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ;
UPDATE public.content_items SET deliverable_month = date_trunc('month', planned_date)::date WHERE deliverable_month IS NULL;
UPDATE public.content_items SET step = CASE stage
    WHEN 'planned' THEN CASE WHEN brief IS NULL THEN 'idea' ELSE 'brief' END
    WHEN 'awaiting_approval' THEN 'internal_review'
    ELSE CASE WHEN content_type IN ('reel', 'video') THEN 'editing' ELSE 'design' END END
  WHERE step IS NULL AND stage IN ('planned', 'in_production', 'changes_requested', 'awaiting_approval');
UPDATE public.content_items SET stage_since = updated_at WHERE stage_since IS NULL;

ALTER TABLE public.content_items ADD CONSTRAINT content_step_matches_stage CHECK (step IS NULL OR
  CASE stage WHEN 'planned' THEN step IN ('idea', 'brief')
             WHEN 'awaiting_approval' THEN step IN ('internal_review', 'client_approval')
             WHEN 'in_production' THEN step IN ('script', 'design', 'editing')
             WHEN 'changes_requested' THEN step IN ('script', 'design', 'editing')
             WHEN 'rejected' THEN step IN ('script', 'design', 'editing')
             ELSE true END); -- once approved the step no longer matters
ALTER TABLE public.content_items ADD CONSTRAINT content_month_is_first_day CHECK (deliverable_month IS NULL OR extract(day FROM deliverable_month) = 1);
ALTER TABLE public.content_items ADD CONSTRAINT content_branch_same_client FOREIGN KEY (branch_id, client_id) REFERENCES public.client_branches(id, client_id);
CREATE INDEX IF NOT EXISTS idx_content_month ON public.content_items(deliverable_month, client_id) WHERE archived_at IS NULL;

-- History keeps the earlier wording, so an edit never loses a previous brief, script or caption.
ALTER TABLE public.content_events ADD COLUMN IF NOT EXISTS changes JSONB;
ALTER TABLE public.content_events DROP CONSTRAINT IF EXISTS content_events_kind_check;
ALTER TABLE public.content_events ADD CONSTRAINT content_events_kind_check CHECK (kind IN
  ('created', 'edited', 'stage_changed', 'revision_requested', 'approved', 'scheduled', 'published_confirmed', 'asset_added', 'asset_removed',
   'submitted', 'internally_approved', 'rejected', 'blocked', 'unblocked', 'cancelled', 'reopened'));
ALTER TABLE public.content_assets ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;  -- which round of the work it belongs to

-- One row per platform the asset goes to. An asset counts once as a deliverable; each platform is confirmed separately, with proof.
CREATE TABLE IF NOT EXISTS public.content_publications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id UUID NOT NULL REFERENCES public.content_items(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'facebook', 'linkedin', 'youtube', 'x', 'google_business', 'whatsapp', 'other')),
  published_at TIMESTAMPTZ,
  url TEXT,
  url_key TEXT,                                          -- the link without protocol and tracking parts: one live post is recorded once
  confirmation TEXT,
  confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (content_id, platform),
  CONSTRAINT publication_has_proof CHECK (published_at IS NULL OR url IS NOT NULL OR confirmation IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_publication_link ON public.content_publications(platform, url_key) WHERE url_key IS NOT NULL;
INSERT INTO public.content_publications (content_id, platform, published_at, url, url_key, confirmation, confirmed_by)
  SELECT id, platform, published_at, published_url,
         CASE WHEN row_number() OVER (PARTITION BY platform, published_url ORDER BY published_at) = 1 THEN rtrim(regexp_replace(published_url, '^https?://(www\.)?', '', 'i'), '/') END,
         published_confirmation, published_confirmed_by
    FROM public.content_items
  ON CONFLICT DO NOTHING;

-- Production work is an ordinary task, so it is in My Day. One task per item and step; the two move together on the server.
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS content_id UUID REFERENCES public.content_items(id) ON DELETE SET NULL;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS content_step TEXT CHECK (content_step IN ('script', 'design', 'editing'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_content_step ON public.tasks(content_id, content_step) WHERE content_id IS NOT NULL;

-- Monthly targets extend the agreed quantities each client already has. content_type NULL = a service that is not counted from content.
--   repeats: applies from starts_month until a later row replaces it. Not repeating: that month only, and it wins over a repeating row.
ALTER TABLE public.client_deliverables
  ADD COLUMN IF NOT EXISTS branch_id UUID,
  ADD COLUMN IF NOT EXISTS content_type TEXT CHECK (content_type IN
    ('any_video', 'reel', 'poster', 'carousel', 'video', 'story', 'short', 'gbp_post', 'facebook_post', 'linkedin_post', 'blog', 'ad_creative', 'other')),
  ADD COLUMN IF NOT EXISTS starts_month DATE,
  ADD COLUMN IF NOT EXISTS repeats BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
ALTER TABLE public.client_deliverables ADD CONSTRAINT deliverable_branch_same_client FOREIGN KEY (branch_id, client_id) REFERENCES public.client_branches(id, client_id);
ALTER TABLE public.client_deliverables ADD CONSTRAINT deliverable_target_complete CHECK (content_type IS NULL OR
  (starts_month IS NOT NULL AND extract(day FROM starts_month) = 1 AND quantity_per_month BETWEEN 0 AND 500));
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_deliverable_target ON public.client_deliverables
  (client_id, COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), content_type, starts_month, repeats) WHERE content_type IS NOT NULL;
