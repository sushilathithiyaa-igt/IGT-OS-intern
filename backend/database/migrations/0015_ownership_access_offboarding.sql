-- M6A: accountable client owners and backups, leave cover, the access register and employee offboarding. Additive only.
-- Existing "account_owner" assignments stay exactly as they are. They are offered as suggestions and count only once leadership confirms them.

-- ---- client owners: the existing assignments table, plus who confirmed the person and from which day ----
ALTER TABLE public.client_assignments DROP CONSTRAINT IF EXISTS client_assignments_function_check;
ALTER TABLE public.client_assignments ADD CONSTRAINT client_assignments_function_check
  CHECK (function IN ('account_owner', 'backup_owner', 'performance_marketing', 'social_media', 'creative', 'editing', 'development', 'operations'));
ALTER TABLE public.client_assignments
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS effective_from DATE,
  ADD COLUMN IF NOT EXISTS effective_to DATE,
  ADD COLUMN IF NOT EXISTS end_reason TEXT;
-- one confirmed owner and one confirmed backup per client at a time
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_accountable ON public.client_assignments(client_id, function)
  WHERE ended_at IS NULL AND confirmed_at IS NOT NULL AND function IN ('account_owner', 'backup_owner');

CREATE TABLE IF NOT EXISTS public.client_contact_plans (
  client_id UUID PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  frequency TEXT CHECK (frequency IN ('weekly', 'fortnightly', 'monthly', 'quarterly')),
  channel TEXT CHECK (channel IN ('call', 'video', 'meeting', 'email', 'chat')),
  note TEXT,
  last_contact_on DATE,
  next_review_on DATE,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Who looks after a client while its owner is on approved leave. Tasks keep their assignees; nothing is moved.
CREATE TABLE IF NOT EXISTS public.client_cover (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  leave_id INTEGER NOT NULL REFERENCES public.leave_requests(id) ON DELETE CASCADE,
  owner_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  cover_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'accepted', 'declined', 'cancelled')),
  note TEXT,
  steps JSONB NOT NULL DEFAULT '[]',
  asked_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at TIMESTAMPTZ,
  answer_note TEXT,
  ended_reason TEXT,
  CONSTRAINT cover_is_another_person CHECK (cover_id <> owner_id),
  CONSTRAINT cover_dates_in_order CHECK (to_date >= from_date)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_cover_live ON public.client_cover(client_id, leave_id) WHERE status IN ('asked', 'accepted');
CREATE INDEX IF NOT EXISTS idx_client_cover_person ON public.client_cover(cover_id, status);

-- ---- access register: who can open which outside account. Never a password, key or code. ----
CREATE TABLE IF NOT EXISTS public.access_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  demo_group TEXT,                                    -- demo and real records never mix
  client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE, -- empty = the company's own account
  branch_id UUID,
  platform TEXT NOT NULL CHECK (platform IN ('google_ads', 'meta_ads', 'website', 'domain', 'hosting', 'crm', 'drive', 'analytics', 'social', 'other')),
  label TEXT NOT NULL,
  identifier TEXT,
  owner_party TEXT CHECK (owner_party IN ('client', 'agency', 'vendor')),
  owner_name TEXT,
  owner_user_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  billing_party TEXT CHECK (billing_party IN ('client', 'agency', 'vendor')),
  billing_name TEXT,
  billing_user_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  secondary_name TEXT,
  secondary_user_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'transfer_pending', 'closed')),
  last_verified_on DATE,
  verified_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  next_review_on DATE,
  evidence TEXT,
  vault_reference TEXT,
  note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT access_branch_same_client FOREIGN KEY (branch_id, client_id) REFERENCES public.client_branches(id, client_id),
  CONSTRAINT access_branch_needs_client CHECK (branch_id IS NULL OR client_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_access_accounts_client ON public.access_accounts(client_id);
CREATE TABLE IF NOT EXISTS public.access_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.access_accounts(id) ON DELETE CASCADE,
  user_id VARCHAR(20) REFERENCES public.users(id) ON DELETE CASCADE,
  person_name TEXT,                                   -- somebody without an IGT OS account, for example at the client
  level TEXT NOT NULL CHECK (level IN ('admin', 'editor', 'viewer')),
  granted_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at TIMESTAMPTZ,
  removed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  removal_evidence TEXT,
  CONSTRAINT grant_names_one_person CHECK ((user_id IS NULL) <> (person_name IS NULL)),
  CONSTRAINT removal_has_evidence CHECK (removed_at IS NULL OR removal_evidence IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_access_grant_person ON public.access_grants(account_id, user_id) WHERE removed_at IS NULL AND user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_access_grants_user ON public.access_grants(user_id) WHERE removed_at IS NULL;

-- ---- offboarding: what is still open is always read from the records themselves; these tables keep the decisions ----
ALTER TABLE public.employee_checklist ADD COLUMN IF NOT EXISTS critical BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.offboardings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  last_day DATE NOT NULL,
  previous_status TEXT,                               -- employment status to go back to when the person stays after all
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  started_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  verify_note TEXT,
  closed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  close_note TEXT,
  CONSTRAINT closed_after_two_people CHECK (status <> 'closed' OR (verified_at IS NOT NULL AND closed_at IS NOT NULL AND verified_by IS DISTINCT FROM closed_by))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_offboarding_open ON public.offboardings(user_id) WHERE status = 'open';
CREATE TABLE IF NOT EXISTS public.offboarding_handovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offboarding_id UUID NOT NULL REFERENCES public.offboardings(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  function TEXT NOT NULL CHECK (function IN ('account_owner', 'backup_owner')),
  successor_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'asked', 'accepted')),
  asked_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  answered_at TIMESTAMPTZ,
  answer_note TEXT,
  UNIQUE (offboarding_id, client_id, function)
);
CREATE INDEX IF NOT EXISTS idx_offboarding_handover_successor ON public.offboarding_handovers(successor_id) WHERE status = 'asked';
