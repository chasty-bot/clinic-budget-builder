REVOKE ALL ON public.app_access FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.clinic_projects FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_access TO authenticated;
GRANT SELECT ON public.clinic_projects TO authenticated;