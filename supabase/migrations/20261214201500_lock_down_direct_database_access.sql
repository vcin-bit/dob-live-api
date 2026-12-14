-- Security lock-down: the app reaches the database only through the API (service role).
--
-- Before this, the public (anon) and signed-in (authenticated) database roles held
-- full privileges on every table, and several policies named "service_role_*" in fact
-- applied to everyone. With the project's public key that allowed reading or changing
-- equipment costs and charges, Site Assignment Instructions and controlled documents
-- without a login, and let a signed-in officer read charge rates and other officers' pay.

-- 1. Policies that were meant for the server only but applied to everyone.
DROP POLICY IF EXISTS site_products_company ON public.site_products;
CREATE POLICY site_products_service ON public.site_products FOR ALL TO service_role USING (true) WITH CHECK (true);

ALTER POLICY service_role_cd_ack                ON public.controlled_document_acknowledgements TO service_role;
ALTER POLICY service_role_cd_audit              ON public.controlled_document_audit            TO service_role;
ALTER POLICY service_role_controlled_documents  ON public.controlled_documents                 TO service_role;
ALTER POLICY service_role_declarations          ON public.site_ai_declarations                 TO service_role;
ALTER POLICY service_role_revisions             ON public.site_ai_revisions                    TO service_role;
ALTER POLICY service_role_sai                   ON public.site_assignment_instructions         TO service_role;

-- 2. Views that ran with their owner's rights, skipping row security.
ALTER VIEW public.acs_compliance_status     SET (security_invoker = true);
ALTER VIEW public.active_id_cards           SET (security_invoker = true);
ALTER VIEW public.id_card_compliance_status SET (security_invoker = true);

-- 3. Remove direct table and view access for the public and signed-in roles.
--    New tables created by migrations get no such access either.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;

-- 4. Employee numbers are allocated by the API only.
REVOKE EXECUTE ON FUNCTION public.allocate_employee_number(uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.allocate_employee_number(uuid) TO service_role;
