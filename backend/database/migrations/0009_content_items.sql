-- 0009: Social Media content plan (additive, idempotent). One row per planned post per client, with a strict stage flow:
--   planned -> in_production -> awaiting_approval -> (changes_requested -> in_production | approved) -> scheduled -> published
-- "scheduled" means a time was set; "published" is only ever a MANUAL confirmation (who / when / link or note) -
-- nothing here talks to a social platform. Every stage change, revision request and approval is an append-only event.

CREATE TABLE IF NOT EXISTS public.content_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'facebook', 'linkedin', 'youtube', 'x', 'google_business', 'whatsapp', 'other')),
  content_type TEXT NOT NULL CHECK (content_type IN ('reel', 'poster', 'carousel', 'video', 'story', 'blog', 'ad_creative', 'other')),
  stage TEXT NOT NULL DEFAULT 'planned' CHECK (stage IN ('planned', 'in_production', 'awaiting_approval', 'changes_requested', 'approved', 'scheduled', 'published')),
  planned_date DATE NOT NULL,                     -- the day it should go live (business calendar day, Asia/Kolkata)
  scheduled_at TIMESTAMPTZ,                       -- set when stage = scheduled
  published_at TIMESTAMPTZ,                       -- set ONLY when someone confirms it is live
  published_url TEXT,
  published_confirmation TEXT,                    -- how it was confirmed when there is no link
  published_confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  brief TEXT,
  creator_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,    -- makes the creative
  approver_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,   -- signs it off
  publisher_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,  -- posts it
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'fixture')),
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- a published post must carry its confirmation; nothing else may claim to be published
  CONSTRAINT content_published_consistent CHECK (
    (stage = 'published' AND published_at IS NOT NULL AND published_confirmed_by IS NOT NULL AND (published_url IS NOT NULL OR published_confirmation IS NOT NULL))
    OR (stage <> 'published' AND published_at IS NULL)
  ),
  CONSTRAINT content_scheduled_has_time CHECK (stage <> 'scheduled' OR scheduled_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_content_client_date ON public.content_items(client_id, planned_date);
CREATE INDEX IF NOT EXISTS idx_content_date ON public.content_items(planned_date) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_content_stage ON public.content_items(stage) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS public.content_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id UUID NOT NULL REFERENCES public.content_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('created', 'edited', 'stage_changed', 'revision_requested', 'approved', 'scheduled', 'published_confirmed', 'asset_added', 'asset_removed')),
  from_stage TEXT,
  to_stage TEXT,
  note TEXT,
  actor_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_content_events_item ON public.content_events(content_id, created_at);

CREATE TABLE IF NOT EXISTS public.content_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id UUID NOT NULL REFERENCES public.content_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('document', 'creative', 'reference')),
  label TEXT NOT NULL,
  url TEXT NOT NULL CHECK (url ~* '^https?://'),
  added_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_content_assets_item ON public.content_assets(content_id);
