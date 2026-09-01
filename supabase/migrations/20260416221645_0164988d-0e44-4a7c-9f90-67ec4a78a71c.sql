
-- Replace handle_new_user to create the profile and default user role
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, company)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'company'
  )
  on conflict (id) do nothing;

  -- Default user role
  insert into public.user_roles (user_id, role)
  values (new.id, 'user')
  on conflict do nothing;

  -- (Superseded: admin auto-grant by hardcoded email was removed for security)

  return new;
end;
$$;
