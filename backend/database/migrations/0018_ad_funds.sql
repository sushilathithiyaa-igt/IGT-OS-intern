-- M8A: advertising accounts, what is left on them, and recharge requests. Additive only.
-- This is the clients' advertising money, never an agency fee or a retainer. IGT OS pays nothing: a payment is only recorded after a person made it somewhere else.

CREATE TABLE IF NOT EXISTS public.ad_fund_settings (
  one BOOLEAN PRIMARY KEY DEFAULT true CHECK (one),
  low_days INTEGER NOT NULL DEFAULT 5 CHECK (low_days BETWEEN 1 AND 60),
  critical_days INTEGER NOT NULL DEFAULT 2 CHECK (critical_days BETWEEN 0 AND 30),
  stale_days INTEGER NOT NULL DEFAULT 3 CHECK (stale_days BETWEEN 1 AND 30),   -- after this many days a balance is too old to calculate with
  approvers TEXT NOT NULL DEFAULT 'leadership' CHECK (approvers IN ('leadership', 'operations')), -- 'operations' = operations as well as leadership
  confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,                                                     -- empty: proposed values, not yet confirmed by leadership
  CONSTRAINT critical_below_low CHECK (critical_days < low_days)
);
INSERT INTO public.ad_fund_settings (one) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ad_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.client_branches(id) ON DELETE SET NULL,
  platform TEXT NOT NULL CHECK (platform IN ('google_ads', 'meta_ads', 'other')),
  label TEXT NOT NULL,
  billing_mode TEXT CHECK (billing_mode IN ('prepaid', 'postpaid')),            -- empty = nobody has said yet, so nothing is calculated
  payer TEXT CHECK (payer IN ('client', 'agency')),
  currency CHAR(3) NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  credit_limit NUMERIC(14,2) CHECK (credit_limit > 0),                          -- postpaid only: where the platform stops or charges
  access_account_id UUID REFERENCES public.access_accounts(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT limit_is_postpaid CHECK (credit_limit IS NULL OR billing_mode = 'postpaid')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ad_account ON public.ad_accounts(client_id, platform, lower(label)) WHERE closed_at IS NULL;

-- what somebody saw on the platform; for postpaid accounts the amount that is owed
CREATE TABLE IF NOT EXISTS public.ad_balance_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.ad_accounts(id) ON DELETE CASCADE,
  amount NUMERIC(14,2) NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('platform', 'invoice', 'client', 'imported')), -- 'imported' = older figure without a source, never used to calculate
  note TEXT,
  recorded_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_ad_balance ON public.ad_balance_checks(account_id, seen_at DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ad_spend (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.ad_accounts(id) ON DELETE CASCADE,
  from_day DATE NOT NULL,
  to_day DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  source TEXT NOT NULL CHECK (source IN ('platform', 'invoice', 'client')),
  recorded_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  voided_at TIMESTAMPTZ,
  voided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  void_reason TEXT,
  CONSTRAINT spend_days CHECK (to_day >= from_day AND date_trunc('month', from_day::timestamp) = date_trunc('month', to_day::timestamp)),
  CONSTRAINT void_has_reason CHECK (voided_at IS NULL OR void_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_ad_spend ON public.ad_spend(account_id, to_day) WHERE voided_at IS NULL;

CREATE TABLE IF NOT EXISTS public.ad_budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.ad_accounts(id) ON DELETE CASCADE,
  month DATE NOT NULL CHECK (extract(day FROM month) = 1),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  approved_by TEXT NOT NULL,                                                    -- the person at the client or in the company who agreed
  approved_on DATE NOT NULL,
  note TEXT,
  recorded_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()                     -- the newest row of a month counts, older ones stay
);
CREATE INDEX IF NOT EXISTS idx_ad_budget ON public.ad_budgets(account_id, month, created_at DESC);

CREATE OR REPLACE FUNCTION public.ad_records_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- a removed employee may be cleared from the record; the figures never change
  IF (to_jsonb(NEW) - 'recorded_by') IS DISTINCT FROM (to_jsonb(OLD) - 'recorded_by') OR NEW.recorded_by IS NOT NULL AND NEW.recorded_by IS DISTINCT FROM OLD.recorded_by THEN
    RAISE EXCEPTION 'recorded figures are never changed; record a new one';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ad_balance_fixed ON public.ad_balance_checks;
CREATE TRIGGER ad_balance_fixed BEFORE UPDATE ON public.ad_balance_checks FOR EACH ROW EXECUTE FUNCTION public.ad_records_append_only();
DROP TRIGGER IF EXISTS ad_budget_fixed ON public.ad_budgets;
CREATE TRIGGER ad_budget_fixed BEFORE UPDATE ON public.ad_budgets FOR EACH ROW EXECUTE FUNCTION public.ad_records_append_only();

CREATE TABLE IF NOT EXISTS public.ad_recharges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  account_id UUID NOT NULL REFERENCES public.ad_accounts(id) ON DELETE CASCADE,
  request_key UUID UNIQUE,                                                      -- the same form sent twice stays one request
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL,
  reason TEXT NOT NULL,
  needed_by DATE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'returned', 'approved', 'rejected', 'paid', 'failed', 'completed', 'cancelled')),
  context JSONB,                                                                -- what was known about the balance when it was sent for approval
  version INTEGER NOT NULL DEFAULT 1,
  requested_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  paid_amount NUMERIC(14,2) CHECK (paid_amount > 0),                            -- the latest payment; earlier attempts stay in the history
  paid_on DATE,
  payment_ref TEXT,
  paid_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ,
  failure_note TEXT,
  failed_at TIMESTAMPTZ,
  confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  balance_check_id UUID REFERENCES public.ad_balance_checks(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT nobody_approves_their_own CHECK (decided_by IS NULL OR requested_by IS NULL OR decided_by <> requested_by),
  CONSTRAINT paid_has_a_reference CHECK (status NOT IN ('paid', 'completed') OR (paid_amount IS NOT NULL AND paid_on IS NOT NULL AND payment_ref IS NOT NULL)),
  CONSTRAINT completed_has_a_balance CHECK (status <> 'completed' OR (balance_check_id IS NOT NULL AND confirmed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ad_recharge_open ON public.ad_recharges(account_id) WHERE status IN ('submitted', 'returned', 'approved', 'paid', 'failed');
CREATE INDEX IF NOT EXISTS idx_ad_recharge_account ON public.ad_recharges(account_id, created_at DESC);

-- recharges use the same history and the same evidence table as decisions, commitments and documents
ALTER TABLE public.record_events ADD COLUMN IF NOT EXISTS recharge_id UUID REFERENCES public.ad_recharges(id) ON DELETE CASCADE;
ALTER TABLE public.record_events DROP CONSTRAINT IF EXISTS event_of_one_record;
ALTER TABLE public.record_events ADD CONSTRAINT event_of_one_record CHECK (num_nonnulls(decision_id, commitment_id, document_id, recharge_id) = 1);
CREATE INDEX IF NOT EXISTS idx_events_recharge ON public.record_events(recharge_id, created_at) WHERE recharge_id IS NOT NULL;
ALTER TABLE public.record_evidence ADD COLUMN IF NOT EXISTS recharge_id UUID REFERENCES public.ad_recharges(id) ON DELETE CASCADE;
ALTER TABLE public.record_evidence DROP CONSTRAINT IF EXISTS evidence_of_one_record;
ALTER TABLE public.record_evidence ADD CONSTRAINT evidence_of_one_record CHECK (num_nonnulls(decision_id, commitment_id, document_id, recharge_id) = 1);
CREATE INDEX IF NOT EXISTS idx_evidence_recharge ON public.record_evidence(recharge_id) WHERE recharge_id IS NOT NULL;

INSERT INTO public.approval_rules (kind, remind_after_hours, escalate_after_hours, escalate_to) VALUES ('recharge', 24, 48, '{leadership}') ON CONFLICT (kind) DO NOTHING;

-- Older balances had no currency, source or way of billing. They are kept as unverified figures; the old table stays as it was.
WITH old AS (
  SELECT b.*, CASE WHEN b.platform ILIKE '%google%' THEN 'google_ads' WHEN b.platform ~* 'meta|facebook|instagram' THEN 'meta_ads' ELSE 'other' END AS p,
    row_number() OVER (PARTITION BY b."clientId", b.platform ORDER BY b.updated_at DESC NULLS LAST, b.id) AS n
  FROM public.ad_account_balances b JOIN public.clients c ON c.id = b."clientId"
), made AS (
  INSERT INTO public.ad_accounts (id, client_id, platform, label) SELECT id, "clientId", p, COALESCE(NULLIF(trim(platform), ''), 'Ad account') || CASE WHEN n > 1 THEN ' ' || n ELSE '' END FROM old
  ON CONFLICT DO NOTHING RETURNING id
)
INSERT INTO public.ad_balance_checks (account_id, amount, seen_at, source, note) SELECT old.id, old.balance, COALESCE(old.updated_at, now()), 'imported', 'Taken over from the older list. Please check it on the platform.' FROM old JOIN made USING (id) WHERE old.balance IS NOT NULL;
