-- 0021: meeting inbox (additive). Notes of a meeting are brought in by a person or, later, by an approved connection. Nothing in them becomes a task,
-- a decision or a commitment by itself: the reader writes proposals, a person confirms each one, and the record is made by the route that owns it.
ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'analysis' CHECK (source IN ('analysis', 'manual', 'fathom', 'gemini', 'wispr', 'plaud', 'calendar')),
  ADD COLUMN IF NOT EXISTS source_ref TEXT,                  -- the number of the meeting in the other tool
  ADD COLUMN IF NOT EXISTS source_url TEXT,
  ADD COLUMN IF NOT EXISTS held_on DATE,
  ADD COLUMN IF NOT EXISTS body TEXT,                        -- the notes after contact details, secrets and patient details were taken out
  ADD COLUMN IF NOT EXISTS body_hash TEXT,
  ADD COLUMN IF NOT EXISTS removed JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS review TEXT NOT NULL DEFAULT 'done' CHECK (review IN ('open', 'done', 'dismissed')),
  ADD COLUMN IF NOT EXISTS deliveries INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS demo_group TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS meetings_once_per_source ON public.meetings (source, source_ref, COALESCE(demo_group, '')) WHERE source_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS meetings_once_per_text ON public.meetings (body_hash, COALESCE(demo_group, '')) WHERE body_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.meeting_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  action_key TEXT NOT NULL,                                  -- the same sentence of the same meeting always has the same key
  kind TEXT NOT NULL CHECK (kind IN ('task', 'decision', 'commitment')),
  title TEXT NOT NULL,
  quote TEXT,
  said_at TEXT,                                              -- time in the recording, when the notes have one
  found_by TEXT NOT NULL DEFAULT 'reader' CHECK (found_by IN ('reader', 'person', 'ai')),
  owner_said TEXT,
  owners JSONB NOT NULL DEFAULT '[]',                        -- candidates, never an assignment
  due_said TEXT,
  due_on DATE,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  flags TEXT[] NOT NULL DEFAULT '{}',
  position INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'creating', 'accepted', 'rejected', 'merged', 'dismissed')),
  claimed_at TIMESTAMPTZ,
  record_kind TEXT CHECK (record_kind IN ('task', 'decision', 'commitment')),
  record_id UUID,
  note TEXT,
  last_error TEXT,
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, action_key),
  CHECK (status NOT IN ('accepted', 'merged') OR record_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS meeting_proposals_open ON public.meeting_proposals (meeting_id) WHERE status IN ('open', 'creating');

-- One proposal can become one record, even when the answer got lost and somebody presses again.
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS proposal_id UUID REFERENCES public.meeting_proposals(id) ON DELETE SET NULL;
ALTER TABLE public.decisions ADD COLUMN IF NOT EXISTS proposal_id UUID REFERENCES public.meeting_proposals(id) ON DELETE SET NULL;
ALTER TABLE public.client_commitments ADD COLUMN IF NOT EXISTS proposal_id UUID REFERENCES public.meeting_proposals(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tasks_one_per_proposal ON public.tasks (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS decisions_one_per_proposal ON public.decisions (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS commitments_one_per_proposal ON public.client_commitments (proposal_id) WHERE proposal_id IS NOT NULL;
