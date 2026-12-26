-- 0011: Recurring tasks (additive, idempotent). A template describes the repeating work; each due occurrence is an ordinary
-- row in public.tasks linked by recurrence_id, so timers, comments, review and history work like any other task.
-- Removing a template never removes the tasks it already generated.

CREATE TABLE IF NOT EXISTS public.loop_task_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  category task_category NOT NULL,
  priority task_priority NOT NULL DEFAULT 'medium',
  assigned_to VARCHAR(20)[] NOT NULL DEFAULT '{}',
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'every_15_days', 'monthly')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_generated_date DATE,                       -- business calendar day (Asia/Kolkata) of the newest occurrence
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS recurrence_id UUID REFERENCES public.loop_task_templates(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_recurrence_id ON public.tasks(recurrence_id);
