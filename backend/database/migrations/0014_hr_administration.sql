-- M6: HR records, attendance corrections, leave balances, timesheets, expenses and recruitment. Additive only.
-- No existing leave request or attendance record is reinterpreted: old requests keep NULL in the new columns ("paid or unpaid not decided").

-- Company policy. value = in force. proposed = waiting for leadership. A rule with neither is simply not decided, and nothing is calculated from it.
CREATE TABLE IF NOT EXISTS public.hr_policies (
  key TEXT PRIMARY KEY,
  value JSONB,
  proposed JSONB,
  proposed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  proposed_at TIMESTAMPTZ,
  proposed_note TEXT,
  approved_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  source TEXT
);
-- The three rules the application already applied before this release. They stay in force, marked as never confirmed.
INSERT INTO public.hr_policies (key, value, source) VALUES
  ('work_start', '"10:00"', 'Carried over: the application already marked a clock-in from 10:00 as late'),
  ('grace_minutes', '0', 'Carried over: no grace period was applied'),
  ('work_end', '"18:00"', 'Carried over: the application already warned about a clock-out before 18:00')
ON CONFLICT (key) DO NOTHING;

-- HR facts about an existing user. Never a second identity, never pay.
CREATE TABLE IF NOT EXISTS public.employee_records (
  user_id VARCHAR(20) PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  employment_status TEXT CHECK (employment_status IN ('probation', 'confirmed', 'notice', 'exited')),
  employment_type TEXT CHECK (employment_type IN ('full_time', 'part_time', 'intern', 'contract')),
  joining_date DATE,
  exit_date DATE,
  exit_reason TEXT,
  shift_id TEXT,
  hr_note TEXT,
  updated_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT employment_dates_in_order CHECK (exit_date IS NULL OR joining_date IS NULL OR exit_date >= joining_date)
);
CREATE TABLE IF NOT EXISTS public.employee_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('identity', 'contract', 'education', 'policy', 'exit', 'other')),
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  file_data BYTEA NOT NULL,
  shared_with_employee BOOLEAN NOT NULL DEFAULT false,
  uploaded_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at TIMESTAMPTZ,
  removed_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_employee_documents_user ON public.employee_documents(user_id) WHERE removed_at IS NULL;
CREATE TABLE IF NOT EXISTS public.employee_checklist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('onboarding', 'offboarding')),
  title TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  due_date DATE,
  done_at TIMESTAMPTZ,
  done_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, title)
);

-- Attendance. The minutes are fixed when the punch is made, so a later rule never rewrites an earlier day.
ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS late_minutes INTEGER,
  ADD COLUMN IF NOT EXISTS early_minutes INTEGER,
  ADD COLUMN IF NOT EXISTS corrected_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_attendance_logs_user_date ON public.attendance_logs(user_id, date);
CREATE TABLE IF NOT EXISTS public.attendance_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  attendance_id UUID REFERENCES public.attendance_logs(id) ON DELETE SET NULL,
  clock_in TIMESTAMPTZ NOT NULL,
  clock_out TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL,
  original_in TIMESTAMPTZ,
  original_out TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  requested_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT correction_times_in_order CHECK (clock_out > clock_in AND clock_out <= clock_in + interval '16 hours')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_correction_open ON public.attendance_corrections(user_id, date) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS public.attendance_months (
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  month DATE NOT NULL CHECK (extract(day FROM month) = 1),
  totals JSONB NOT NULL,
  approved_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note TEXT,
  PRIMARY KEY (user_id, month)
);

-- Leave. days / paid_days / unpaid_days stay NULL until the approved policy decides them.
ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS day_part TEXT NOT NULL DEFAULT 'full' CHECK (day_part IN ('full', 'first_half', 'second_half')),
  ADD COLUMN IF NOT EXISTS days NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS paid_days NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS unpaid_days NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS decision_note TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE public.leave_requests ADD CONSTRAINT leave_status_known CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')) NOT VALID;
ALTER TABLE public.leave_requests ADD CONSTRAINT leave_dates_in_order CHECK (to_date >= from_date) NOT VALID;
CREATE INDEX IF NOT EXISTS idx_leave_requests_user ON public.leave_requests(user_id, from_date);
-- One row per counted day of a request: what each day was treated as. NULL kind = not decided.
CREATE TABLE IF NOT EXISTS public.leave_days (
  request_id INTEGER NOT NULL REFERENCES public.leave_requests(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  portion NUMERIC(2,1) NOT NULL CHECK (portion IN (0.5, 1)),
  paid NUMERIC(2,1),
  PRIMARY KEY (request_id, date),
  CONSTRAINT paid_within_portion CHECK (paid IS NULL OR (paid >= 0 AND paid <= portion))
);
CREATE INDEX IF NOT EXISTS idx_leave_days_date ON public.leave_days(date);
-- The ledger is append-only: the balance is the sum of its rows, and a mistake is put right by another row with its own reason.
CREATE TABLE IF NOT EXISTS public.leave_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL,
  entry TEXT NOT NULL CHECK (entry IN ('opening', 'accrual', 'expiry', 'leave', 'restored', 'adjustment')),
  days NUMERIC(6,2) NOT NULL,
  unpaid_days NUMERIC(5,1) NOT NULL DEFAULT 0,
  effective_date DATE NOT NULL,
  period TEXT,
  request_id INTEGER REFERENCES public.leave_requests(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) > 0),
  actor_id VARCHAR(20),
  actor_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leave_ledger_user ON public.leave_ledger(user_id, leave_type, effective_date);
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_ledger_period ON public.leave_ledger(user_id, leave_type, entry, period) WHERE entry IN ('opening', 'accrual');
CREATE OR REPLACE FUNCTION public.leave_ledger_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'leave_ledger is append-only: add a correcting row instead'; END $$;
CREATE TRIGGER leave_ledger_no_update BEFORE UPDATE ON public.leave_ledger FOR EACH ROW EXECUTE FUNCTION public.leave_ledger_is_append_only();

-- Timesheets are read from the task timers. Only what the timers cannot know is stored here.
CREATE TABLE IF NOT EXISTS public.timesheets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  week_start DATE NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  status TEXT NOT NULL CHECK (status IN ('submitted', 'approved', 'returned')),
  minutes INTEGER NOT NULL,
  note TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  UNIQUE (user_id, week_start)
);
CREATE TABLE IF NOT EXISTS public.work_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_work_entries_user ON public.work_entries(user_id, date);
-- A corrected timer keeps what it recorded. The correction reaches duration_minutes only when the week is approved.
ALTER TABLE public.time_logs
  ADD COLUMN IF NOT EXISTS corrected_minutes INTEGER CHECK (corrected_minutes BETWEEN 0 AND 1440),
  ADD COLUMN IF NOT EXISTS correction_reason TEXT,
  ADD COLUMN IF NOT EXISTS recorded_minutes INTEGER;
CREATE INDEX IF NOT EXISTS idx_time_logs_user_start ON public.time_logs(user_id, started_at);

CREATE TABLE IF NOT EXISTS public.expense_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(20) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  amount_inr NUMERIC(12,2) NOT NULL CHECK (amount_inr > 0),
  category TEXT NOT NULL CHECK (category IN ('travel', 'meals', 'office', 'software', 'client', 'training', 'other')),
  spent_on DATE NOT NULL,
  purpose TEXT NOT NULL,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  receipt_ref TEXT,
  receipt_name TEXT,
  receipt_mime TEXT,
  receipt_data BYTEA,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'reimbursed')),
  decided_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  reimbursed_at TIMESTAMPTZ,
  reimbursement_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_expense_claims_user ON public.expense_claims(user_id, spent_on);

CREATE TABLE IF NOT EXISTS public.job_openings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  department public.user_department,
  positions INTEGER NOT NULL DEFAULT 1 CHECK (positions BETWEEN 1 AND 100),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'on_hold', 'filled', 'closed')),
  description TEXT,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opening_id UUID NOT NULL REFERENCES public.job_openings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  source TEXT,
  stage TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied', 'screening', 'interview', 'offer', 'hired', 'rejected', 'withdrawn')),
  interview_at TIMESTAMPTZ,
  created_by VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_candidates_opening ON public.candidates(opening_id);
CREATE TABLE IF NOT EXISTS public.candidate_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  note TEXT,
  actor_id VARCHAR(20) REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
