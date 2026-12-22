CREATE TABLE public.app_access (
  email text PRIMARY KEY CHECK (email = lower(btrim(email)) AND email <> ''),
  is_admin boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  revoked_at timestamptz,
  revoked_by uuid,
  CONSTRAINT app_access_admin_is_active CHECK (NOT is_admin OR active)
);
CREATE UNIQUE INDEX app_access_single_admin ON public.app_access ((true)) WHERE is_admin;

CREATE TABLE public.clinic_projects (
  id uuid PRIMARY KEY,
  bundle jsonb NOT NULL,
  version integer NOT NULL CHECK (version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT clinic_projects_bundle_matches_row CHECK (
    jsonb_typeof(bundle) = 'object'
    AND bundle #>> '{project,id}' = id::text
    AND (bundle ->> 'version')::integer = version
  )
);

GRANT SELECT ON public.app_access TO authenticated;
GRANT ALL ON public.app_access TO service_role;
GRANT SELECT ON public.clinic_projects TO authenticated;
GRANT ALL ON public.clinic_projects TO service_role;

ALTER TABLE public.app_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_projects ENABLE ROW LEVEL SECURITY;

-- The caller's verified email, read from the auth record on every call (never from the client).
CREATE OR REPLACE FUNCTION public.current_verified_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lower(btrim(u.email))
  FROM auth.users u
  WHERE u.id = auth.uid()
    AND u.email IS NOT NULL
    AND u.email_confirmed_at IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.is_authorized()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_access a
    WHERE a.email = public.current_verified_email() AND a.active
  )
$$;

CREATE OR REPLACE FUNCTION public.is_access_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_access a
    WHERE a.email = public.current_verified_email() AND a.active AND a.is_admin
  )
$$;

CREATE POLICY "Admin reads the access list, others only their own entry"
  ON public.app_access FOR SELECT TO authenticated
  USING ((SELECT public.is_access_admin()) OR email = (SELECT public.current_verified_email()));

CREATE POLICY "Authorized accounts read all projects"
  ON public.clinic_projects FOR SELECT TO authenticated
  USING ((SELECT public.is_authorized()));

-- No INSERT / UPDATE / DELETE grant or policy exists on either table: every write goes through
-- the functions below, which check the caller's permission and the version atomically.

CREATE OR REPLACE FUNCTION public.my_access()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'authorized', public.is_authorized(),
    'isAdmin', public.is_access_admin()
  )
$$;

CREATE OR REPLACE FUNCTION public.commit_project(p_id uuid, p_bundle jsonb, p_base_version integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version integer;
BEGIN
  IF NOT public.is_authorized() THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_base_version IS NULL OR p_base_version < 0
     OR p_bundle IS NULL OR jsonb_typeof(p_bundle) <> 'object'
     OR p_bundle #>> '{project,id}' IS DISTINCT FROM p_id::text THEN
    RAISE EXCEPTION 'invalid_bundle' USING ERRCODE = '22023';
  END IF;

  IF p_base_version = 0 THEN
    INSERT INTO public.clinic_projects (id, bundle, version, updated_by)
    VALUES (p_id, p_bundle || jsonb_build_object('version', 1), 1, auth.uid())
    ON CONFLICT (id) DO NOTHING
    RETURNING version INTO v_version;
    IF FOUND THEN
      RETURN jsonb_build_object('status', 'success', 'version', v_version);
    END IF;
  END IF;

  UPDATE public.clinic_projects
  SET bundle = p_bundle || jsonb_build_object('version', p_base_version + 1),
      version = p_base_version + 1,
      updated_at = now(),
      updated_by = auth.uid()
  WHERE id = p_id AND version = p_base_version
  RETURNING version INTO v_version;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'success', 'version', v_version);
  END IF;

  SELECT version INTO v_version FROM public.clinic_projects WHERE id = p_id;
  RETURN jsonb_build_object('status', 'stale', 'currentVersion', v_version);
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_project(p_id uuid, p_base_version integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version integer;
BEGIN
  IF NOT public.is_authorized() THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_base_version IS NULL THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.clinic_projects WHERE id = p_id AND version = p_base_version;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'deleted');
  END IF;

  SELECT version INTO v_version FROM public.clinic_projects WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'absent');
  END IF;
  RETURN jsonb_build_object('status', 'stale', 'currentVersion', v_version);
END;
$$;

-- One-time import of projects that only exist in a browser: admin only, keeps the original id
-- and version, and never touches a project that already exists in the cloud.
CREATE OR REPLACE FUNCTION public.import_project(p_id uuid, p_bundle jsonb, p_version integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version integer;
BEGIN
  IF NOT public.is_access_admin() THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_version IS NULL OR p_version < 0
     OR p_bundle IS NULL OR jsonb_typeof(p_bundle) <> 'object'
     OR p_bundle #>> '{project,id}' IS DISTINCT FROM p_id::text THEN
    RAISE EXCEPTION 'invalid_bundle' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.clinic_projects (id, bundle, version, updated_by)
  VALUES (p_id, p_bundle || jsonb_build_object('version', p_version), p_version, auth.uid())
  ON CONFLICT (id) DO NOTHING
  RETURNING version INTO v_version;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'imported', 'version', v_version);
  END IF;

  SELECT version INTO v_version FROM public.clinic_projects WHERE id = p_id;
  RETURN jsonb_build_object('status', 'exists', 'currentVersion', v_version);
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_access(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF NOT public.is_access_admin() THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' OR length(v_email) > 254 THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.app_access (email, created_by)
  VALUES (v_email, auth.uid())
  ON CONFLICT (email) DO UPDATE
    SET active = true, revoked_at = NULL, revoked_by = NULL
    WHERE NOT public.app_access.active;
  RETURN jsonb_build_object('status', 'granted', 'email', v_email);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_access(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_is_admin boolean;
BEGIN
  IF NOT public.is_access_admin() THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  SELECT is_admin INTO v_is_admin FROM public.app_access WHERE email = v_email FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'absent');
  END IF;
  IF v_is_admin THEN
    RETURN jsonb_build_object('status', 'admin_protected');
  END IF;

  UPDATE public.app_access
  SET active = false, revoked_at = now(), revoked_by = auth.uid()
  WHERE email = v_email AND active;
  RETURN jsonb_build_object('status', 'revoked', 'email', v_email);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.current_verified_email() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.is_authorized() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.is_access_admin() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.my_access() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.commit_project(uuid, jsonb, integer) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.delete_project(uuid, integer) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.import_project(uuid, jsonb, integer) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.grant_access(text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.revoke_access(text) FROM public, anon;

GRANT EXECUTE ON FUNCTION public.current_verified_email() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_authorized() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_access_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_access() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.commit_project(uuid, jsonb, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_project(uuid, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.import_project(uuid, jsonb, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.grant_access(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_access(text) TO authenticated, service_role;