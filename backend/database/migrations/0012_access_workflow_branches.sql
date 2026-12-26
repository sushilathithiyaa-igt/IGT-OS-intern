-- M4: least-privilege departments, stored approvals, drift-free recurrence, client branches, project stages. Additive only.

-- Finance and HR are departments (not roles): access follows the department on the account.
ALTER TYPE public.user_department ADD VALUE IF NOT EXISTS 'finance';
ALTER TYPE public.user_department ADD VALUE IF NOT EXISTS 'hr';

-- "Corrections requested" was a status in the app that the database could not store; it reverted on refresh.
ALTER TYPE public.task_status ADD VALUE IF NOT EXISTS 'rework';

-- Recurring tasks: every occurrence is computed from this fixed start day, so a monthly task that starts on the 31st
-- runs on the last day of shorter months and returns to the 31st afterwards (no drift).
ALTER TABLE public.loop_task_templates ADD COLUMN IF NOT EXISTS starts_on DATE;
UPDATE public.loop_task_templates SET starts_on = (created_at AT TIME ZONE 'Asia/Kolkata')::date WHERE starts_on IS NULL;
ALTER TABLE public.loop_task_templates ALTER COLUMN starts_on SET NOT NULL;
ALTER TABLE public.loop_task_templates ALTER COLUMN starts_on SET DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date);

-- The most recent occurrence day on or before `today` (NULL before the first one). Month lengths are handled by adding whole months to the start day.
CREATE OR REPLACE FUNCTION public.loop_latest_occurrence(starts_on date, frequency text, today date) RETURNS date
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN today < starts_on THEN NULL
    WHEN frequency = 'daily' THEN today
    WHEN frequency = 'every_15_days' THEN starts_on + ((today - starts_on) / 15) * 15
    ELSE (SELECT max((starts_on + make_interval(months => g))::date)
            FROM generate_series(0, ((extract(year FROM today) - extract(year FROM starts_on)) * 12 + extract(month FROM today) - extract(month FROM starts_on))::int) g
           WHERE (starts_on + make_interval(months => g))::date <= today)
  END
$$;

-- Approvals that used to live only in the browser (self-assignment, manual time).
CREATE TABLE IF NOT EXISTS public.task_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  approval_type TEXT NOT NULL CHECK (approval_type IN ('self_assignment', 'time_log')),
  requested_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  approver_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  message TEXT,
  minutes INTEGER CHECK (minutes IS NULL OR minutes BETWEEN 1 AND 1440),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_approvals_task ON public.task_approvals(task_id);
CREATE INDEX IF NOT EXISTS idx_task_approvals_pending ON public.task_approvals(approver_id) WHERE status = 'pending';

-- Branches belong to one client record: work can name its branch without a second client database.
CREATE TABLE IF NOT EXISTS public.client_branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  city TEXT,
  address TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, client_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_branches_name ON public.client_branches(client_id, lower(name));

-- The pair (branch, client) is a foreign key, so the database itself refuses a branch of another client.
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS branch_id UUID;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS branch_id UUID;
ALTER TABLE public.projects ADD CONSTRAINT projects_branch_same_client FOREIGN KEY (branch_id, client_id) REFERENCES public.client_branches(id, client_id);
ALTER TABLE public.tasks ADD CONSTRAINT tasks_branch_same_client FOREIGN KEY (branch_id, client_id) REFERENCES public.client_branches(id, client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_branch ON public.tasks(branch_id) WHERE branch_id IS NOT NULL;

-- Delivery workflow: one ordered list of stages per project covers milestones, reviews, QA, client approval and release.
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS workflow TEXT CHECK (workflow IN ('website', 'design', 'video', 'campaign', 'general'));
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS archived_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.project_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('work', 'review', 'client_approval', 'release')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'blocked', 'done')),
  owner_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  due_date DATE,
  blocked_reason TEXT,
  revisions INTEGER NOT NULL DEFAULT 0,
  approved_by_client TEXT,
  completed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, position),
  CONSTRAINT stage_blocked_has_reason CHECK (status <> 'blocked' OR blocked_reason IS NOT NULL),
  CONSTRAINT stage_done_has_time CHECK ((status = 'done') = (completed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_project_stages_open ON public.project_stages(kind, status) WHERE status <> 'done';

ALTER TABLE public.project_events DROP CONSTRAINT IF EXISTS project_events_event_type_check;
ALTER TABLE public.project_events ADD CONSTRAINT project_events_event_type_check
  CHECK (event_type IN ('created', 'status_changed', 'note', 'meeting', 'recording', 'stage', 'archived'));
