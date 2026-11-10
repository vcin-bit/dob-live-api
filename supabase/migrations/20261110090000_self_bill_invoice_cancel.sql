-- Add cancellation fields to self_bill_invoices.
-- status defaults to 'issued' so all existing rows are unaffected.
-- Never delete invoices — cancelled rows are kept for audit.

ALTER TABLE public.self_bill_invoices
  ADD COLUMN status text NOT NULL DEFAULT 'issued'
    CONSTRAINT self_bill_invoices_status_check CHECK (status IN ('issued', 'cancelled')),
  ADD COLUMN cancelled_at     timestamptz NULL,
  ADD COLUMN cancelled_reason text        NULL,
  ADD COLUMN replaced_by      uuid        NULL REFERENCES public.self_bill_invoices(id);
