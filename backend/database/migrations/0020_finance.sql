-- M9: finance. Zoho is the accounting ledger. IGT OS keeps a read-only copy of invoices with where it comes from and when it was checked, prepares invoices for a person to create in Zoho,
-- and lets Finance match money that arrived. Nothing here issues an invoice, posts an entry, pays anybody or changes Zoho. Additive only.

CREATE TABLE IF NOT EXISTS public.finance_settings (
  one BOOLEAN PRIMARY KEY DEFAULT true CHECK (one),
  stale_days INTEGER NOT NULL DEFAULT 3 CHECK (stale_days BETWEEN 1 AND 60),            -- a copy older than this is not used in totals
  accountants TEXT NOT NULL DEFAULT 'finance' CHECK (accountants IN ('finance', 'leadership')), -- who confirms payments and tax: Finance only, or Finance and leadership
  confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ
);
INSERT INTO public.finance_settings (one) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.billing_profiles (
  client_id UUID PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  legal_name TEXT NOT NULL,
  gstin TEXT CHECK (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  ledger_customer_id TEXT UNIQUE,                                                        -- the customer in Zoho; invoices of an unknown customer are listed, never guessed
  cycle TEXT NOT NULL CHECK (cycle IN ('monthly', 'project')),
  fee NUMERIC(14,2) CHECK (fee > 0),                                                    -- our fee before tax
  scope TEXT,
  ad_costs TEXT NOT NULL CHECK (ad_costs IN ('client_pays', 'billed_apart', 'none')),   -- advertising money is never part of our fee
  bill_day INTEGER CHECK (bill_day BETWEEN 1 AND 28),
  terms_days INTEGER NOT NULL DEFAULT 15 CHECK (terms_days BETWEEN 0 AND 120),
  version INTEGER NOT NULL DEFAULT 1,
  updated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT monthly_has_a_day CHECK (cycle <> 'monthly' OR bill_day IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.invoice_preparations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  month DATE NOT NULL CHECK (extract(day FROM month) = 1),
  title TEXT NOT NULL,                                                                   -- 'Monthly fee' or the project the invoice is for
  legal_name TEXT NOT NULL,                                                              -- as it stood when it was prepared
  fee NUMERIC(14,2) NOT NULL CHECK (fee >= 0),
  ad_costs NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (ad_costs >= 0),
  advance NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (advance >= 0),                          -- money received before or credit notes that come off
  note TEXT,
  checks JSONB NOT NULL DEFAULT '{}'::jsonb,                                             -- key -> {by, name, at}
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'returned', 'approved', 'issued', 'cancelled')),
  prepared_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT preparation_has_an_amount CHECK (fee + ad_costs > 0),
  CONSTRAINT nobody_approves_their_own_invoice CHECK (decided_by IS NULL OR prepared_by IS NULL OR decided_by <> prepared_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_preparation ON public.invoice_preparations(client_id, month, lower(title)) WHERE status <> 'cancelled';

-- the read-only copy. amount_inr stays the rounded total that older screens and older code read
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'unchecked' CHECK (source IN ('unchecked', 'manual', 'zoho', 'demo'));
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS total NUMERIC(14,2) CHECK (total >= 0);
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS paid NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (paid >= 0);
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS credited NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (credited >= 0);
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS checked_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS preparation_id UUID UNIQUE REFERENCES public.invoice_preparations(id) ON DELETE SET NULL;
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS checked_has_a_time;
ALTER TABLE public.invoices ADD CONSTRAINT checked_has_a_time CHECK (source = 'unchecked' OR (checked_at IS NOT NULL AND total IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_external ON public.invoices(source, external_id) WHERE external_id IS NOT NULL;

-- one line for each attempt to read an outside system; used by every integration
CREATE TABLE IF NOT EXISTS public.integration_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'demo')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  ok BOOLEAN,
  seen INTEGER NOT NULL DEFAULT 0,
  changed INTEGER NOT NULL DEFAULT 0,
  problems JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT,
  started_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_runs ON public.integration_runs(provider, started_at DESC);

-- money somebody saw arriving. It says nothing about an invoice until Finance confirms a match, and Zoho alone says that an invoice is paid
CREATE TABLE IF NOT EXISTS public.payment_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  received_on DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payer TEXT NOT NULL,
  reference TEXT NOT NULL,
  reference_key TEXT NOT NULL,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  note TEXT,
  closed_as TEXT CHECK (closed_as IN ('advance', 'not_income', 'duplicate')),            -- settled without an invoice
  close_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  demo_group TEXT,
  recorded_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT closed_has_a_note CHECK (closed_as IS NULL OR close_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipt_reference ON public.payment_receipts(reference_key, COALESCE(demo_group, ''));

CREATE TABLE IF NOT EXISTS public.payment_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id UUID NOT NULL REFERENCES public.payment_receipts(id) ON DELETE CASCADE,
  invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  confirmed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  undone_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  undone_at TIMESTAMPTZ,
  undo_reason TEXT,
  CONSTRAINT undone_has_a_reason CHECK (undone_at IS NULL OR undo_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_match ON public.payment_matches(receipt_id, invoice_id) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_match_invoice ON public.payment_matches(invoice_id) WHERE undone_at IS NULL;

-- bills of suppliers: asked for, approved by leadership, and written down once Finance paid them somewhere else
CREATE TABLE IF NOT EXISTS public.vendor_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  request_key UUID UNIQUE,
  vendor TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  purpose TEXT NOT NULL,
  bill_number TEXT,
  due_on DATE,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'returned', 'approved', 'rejected', 'paid', 'cancelled')),
  requested_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  paid_on DATE,
  payment_ref TEXT,
  paid_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  demo_group TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT nobody_approves_their_own_bill CHECK (decided_by IS NULL OR requested_by IS NULL OR decided_by <> requested_by),
  CONSTRAINT paid_bill_has_a_reference CHECK (status <> 'paid' OR (paid_on IS NOT NULL AND payment_ref IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vendor_bill ON public.vendor_payments(lower(vendor), lower(bill_number), COALESCE(demo_group, '')) WHERE bill_number IS NOT NULL AND status NOT IN ('rejected', 'cancelled');

-- the same history and evidence tables as every other record
ALTER TABLE public.record_events ADD COLUMN IF NOT EXISTS preparation_id UUID REFERENCES public.invoice_preparations(id) ON DELETE CASCADE;
ALTER TABLE public.record_events ADD COLUMN IF NOT EXISTS receipt_id UUID REFERENCES public.payment_receipts(id) ON DELETE CASCADE;
ALTER TABLE public.record_events ADD COLUMN IF NOT EXISTS vendor_payment_id UUID REFERENCES public.vendor_payments(id) ON DELETE CASCADE;
ALTER TABLE public.record_events DROP CONSTRAINT IF EXISTS event_of_one_record;
ALTER TABLE public.record_events ADD CONSTRAINT event_of_one_record CHECK (num_nonnulls(decision_id, commitment_id, document_id, recharge_id, prospect_id, preparation_id, receipt_id, vendor_payment_id) = 1);
CREATE INDEX IF NOT EXISTS idx_events_preparation ON public.record_events(preparation_id, created_at) WHERE preparation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_receipt ON public.record_events(receipt_id, created_at) WHERE receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_vendor ON public.record_events(vendor_payment_id, created_at) WHERE vendor_payment_id IS NOT NULL;
ALTER TABLE public.record_evidence ADD COLUMN IF NOT EXISTS vendor_payment_id UUID REFERENCES public.vendor_payments(id) ON DELETE CASCADE;
ALTER TABLE public.record_evidence DROP CONSTRAINT IF EXISTS evidence_of_one_record;
ALTER TABLE public.record_evidence ADD CONSTRAINT evidence_of_one_record CHECK (num_nonnulls(decision_id, commitment_id, document_id, recharge_id, vendor_payment_id) = 1);

INSERT INTO public.approval_rules (kind, remind_after_hours, escalate_after_hours, escalate_to) VALUES ('invoice', 24, 48, '{leadership}'), ('vendor_payment', 24, 48, '{leadership}') ON CONFLICT (kind) DO NOTHING;
