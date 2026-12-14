-- The date a company's holiday scheme starts counting. Hours worked and leave before this
-- date are ignored, and officers cannot see or book holiday until it arrives. NULL = no start limit.
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS leave_start_date date;
