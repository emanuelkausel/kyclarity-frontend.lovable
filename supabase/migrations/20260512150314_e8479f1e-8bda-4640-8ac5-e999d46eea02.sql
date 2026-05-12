
-- 1. Add user_id to extract_jobs and scope policies to owner
ALTER TABLE public.extract_jobs
  ADD COLUMN IF NOT EXISTS user_id uuid;

CREATE INDEX IF NOT EXISTS extract_jobs_user_id_idx ON public.extract_jobs(user_id);

-- Replace deny-all SELECT/UPDATE with owner-scoped policies
DROP POLICY IF EXISTS "No direct public read access to extract jobs" ON public.extract_jobs;
DROP POLICY IF EXISTS "No direct public update access to extract jobs" ON public.extract_jobs;

CREATE POLICY "Users view own extract jobs"
  ON public.extract_jobs
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- INSERT/UPDATE/DELETE remain blocked from clients; service role bypasses RLS.

-- 2. Remove hardcoded admin email from handle_new_user trigger
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (id, email, full_name, company)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'company'
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'user')
  on conflict do nothing;

  return new;
end;
$function$;

-- 3. Lock down SECURITY DEFINER helpers so they cannot be invoked from the
--    public PostgREST API by anon / authenticated roles.
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_extract_job_timestamp() FROM PUBLIC, anon, authenticated;
