-- 0008: Secure Admin foundation. Additive; nothing is dropped.
--  * employee lifecycle (invited / active / disabled), reporting manager, secondary functions, admin note
--  * token_version: bumping it invalidates every access token of that user immediately (checked on every request)
--  * user_invitations: expiring, single-use, HASH-ONLY setup/reset links (the raw token is never stored)
--  * client archive/restore, client_assignments (who works on which client, per function), is_test_fixture
--  * demo_group: separates the actual-team demo accounts from the automated-test fixture accounts
ALTER TYPE user_department ADD VALUE IF NOT EXISTS 'social_media';

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('invited', 'active', 'disabled')),
  ADD COLUMN IF NOT EXISTS reporting_manager_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deactivated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deactivation_reason TEXT,
  ADD COLUMN IF NOT EXISTS secondary_functions TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS admin_note TEXT,
  ADD COLUMN IF NOT EXISTS demo_group TEXT CHECK (demo_group IN ('team', 'fixture'));
UPDATE public.users SET account_status = 'disabled' WHERE is_active = false AND account_status = 'active';
UPDATE public.users SET demo_group = 'fixture' WHERE is_demo = true AND demo_group IS NULL;

CREATE TABLE IF NOT EXISTS public.user_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('invite', 'reset')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_user_invitations_user ON public.user_invitations(user_id);

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archive_reason TEXT,
  ADD COLUMN IF NOT EXISTS is_test_fixture BOOLEAN NOT NULL DEFAULT false;
UPDATE public.clients SET is_test_fixture = true WHERE notes LIKE '[DEMO]%' AND is_test_fixture = false;

CREATE TABLE IF NOT EXISTS public.client_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  function TEXT NOT NULL CHECK (function IN ('account_owner', 'performance_marketing', 'social_media', 'creative', 'editing', 'development', 'operations')),
  note TEXT,
  assigned_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  ended_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_assignments_active ON public.client_assignments(client_id, user_id, function) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_client_assignments_user ON public.client_assignments(user_id) WHERE ended_at IS NULL;
