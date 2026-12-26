-- 0007: user-confirmed client engagement status + preserved service list (client master, 2026-10-20). Additive.
-- engagement_status is the authority for "is this client in active workload". contract_status stays as a legacy mirror
-- (Active* -> active, On Hold -> paused, Completed / Historical -> churned) so older code paths keep working.
-- NULL engagement_status = not in the client master (unclassified / demo): never inferred.
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS engagement_status TEXT CHECK (engagement_status IN ('Active Retainer', 'Active Project', 'On Hold', 'Completed / Historical')),
  ADD COLUMN IF NOT EXISTS services TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS service_scope_review_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS assignment_review_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS engagement_note TEXT,
  ADD COLUMN IF NOT EXISTS source_reference TEXT,
  ADD COLUMN IF NOT EXISTS data_source TEXT,
  ADD COLUMN IF NOT EXISTS engagement_confirmed_on DATE;
CREATE INDEX IF NOT EXISTS idx_clients_engagement ON public.clients(engagement_status);
