-- 0010: Refresh-token rotation chain (additive, idempotent). When a refresh token is rotated the old row points at its
-- successor, so a second tab that presents the just-rotated cookie moments later is not logged out.
-- Rows revoked by logout / disable / password change have no live successor and stay invalid at once.

ALTER TABLE public.refresh_tokens
  ADD COLUMN IF NOT EXISTS replaced_by UUID REFERENCES public.refresh_tokens(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_replaced_by ON public.refresh_tokens(replaced_by);
