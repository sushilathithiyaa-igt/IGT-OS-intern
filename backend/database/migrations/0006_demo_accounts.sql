-- 0006: marks accounts created by the controlled LOCAL demo seed (src/demo-seed.ts). Additive.
-- Only rows with is_demo = true can ever be selected by POST /api/demo/login, and that route is itself
-- disabled unless the server proves it is a local demo environment (src/lib/demoMode.ts).
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;
