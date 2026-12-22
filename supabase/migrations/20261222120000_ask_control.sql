-- Ask Control: officers ask the AI control room a question from the officer app and get an
-- answer taken from the site's Assignment Instructions and the company's own Q&A list.
-- Row security is on with no policies: only the API's service role can reach these tables.

-- Switched on site by site.
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS ask_control_enabled boolean NOT NULL DEFAULT false;

-- Questions and answers written by managers. site_id null means it applies to every site.
CREATE TABLE IF NOT EXISTS public.control_qa (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  site_id     uuid REFERENCES public.sites(id) ON DELETE CASCADE,
  question    text NOT NULL,
  answer      text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_control_qa_company ON public.control_qa(company_id);
ALTER TABLE public.control_qa ENABLE ROW LEVEL SECURITY;

-- Every question an officer asks, the answer given and what happened to it.
CREATE TABLE IF NOT EXISTS public.control_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  site_id     uuid REFERENCES public.sites(id) ON DELETE SET NULL,
  shift_id    uuid REFERENCES public.shifts(id) ON DELETE SET NULL,
  officer_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  question    text NOT NULL,
  answer      text,
  source      text,
  outcome     text NOT NULL CHECK (outcome IN ('answered','followup','office','urgent','failed')),
  reminders   jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_control_messages_company ON public.control_messages(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_control_messages_officer ON public.control_messages(officer_id, created_at DESC);
ALTER TABLE public.control_messages ENABLE ROW LEVEL SECURITY;
