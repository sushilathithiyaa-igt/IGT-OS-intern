-- M11: connections to outside services. Additive only. No password, key or token is ever stored in these tables: those are settings of the server.

-- which account over there belongs to which record here. A link is ended, never deleted, so old figures keep their explanation
CREATE TABLE IF NOT EXISTS public.connection_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('google_ads', 'meta_ads', 'pulseos', 'discord')),
  external_id TEXT NOT NULL CHECK (length(external_id) BETWEEN 1 AND 80),
  ad_account_id UUID REFERENCES public.ad_accounts(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
  user_id VARCHAR(20) REFERENCES public.users(id) ON DELETE CASCADE,
  linked_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ended_at TIMESTAMPTZ,
  CONSTRAINT link_has_its_target CHECK (CASE provider WHEN 'pulseos' THEN client_id IS NOT NULL AND ad_account_id IS NULL AND user_id IS NULL WHEN 'discord' THEN user_id IS NOT NULL AND ad_account_id IS NULL AND client_id IS NULL ELSE ad_account_id IS NOT NULL AND client_id IS NULL AND user_id IS NULL END)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_link_there ON public.connection_links(provider, external_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_link_here ON public.connection_links(provider, COALESCE(ad_account_id::text, client_id::text, user_id)) WHERE ended_at IS NULL;

-- a person proves that a Discord account is theirs with a code that works once, for ten minutes. Only its fingerprint is kept
CREATE TABLE IF NOT EXISTS public.discord_codes (
  user_id VARCHAR(20) PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL
);

-- weekly totals from PulseOS: three numbers for each client. There is no column that could hold a patient
CREATE TABLE IF NOT EXISTS public.outcome_totals (
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  week DATE NOT NULL CHECK (extract(isodow FROM week) = 1),
  leads INTEGER NOT NULL CHECK (leads >= 0),
  appointments INTEGER NOT NULL CHECK (appointments >= 0),
  attended INTEGER NOT NULL CHECK (attended >= 0),
  source TEXT NOT NULL CHECK (source IN ('pulseos', 'demo')),
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, week, source)
);

-- figures that a connection read, next to the ones people wrote down
ALTER TABLE public.ad_balance_checks DROP CONSTRAINT IF EXISTS ad_balance_checks_source_check;
ALTER TABLE public.ad_balance_checks ADD CONSTRAINT ad_balance_checks_source_check CHECK (source IN ('platform', 'invoice', 'client', 'imported', 'api', 'demo_api'));
ALTER TABLE public.ad_spend DROP CONSTRAINT IF EXISTS ad_spend_source_check;
ALTER TABLE public.ad_spend ADD CONSTRAINT ad_spend_source_check CHECK (source IN ('platform', 'invoice', 'client', 'api', 'demo_api'));
