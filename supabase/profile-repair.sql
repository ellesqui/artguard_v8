-- Run this once if profiles is empty or new signups cannot create a profile.
-- It is safe to re-run.
alter table public.profiles enable row level security;

drop policy if exists "users can insert their own profile" on public.profiles;
create policy "users can insert their own profile"
on public.profiles for insert
to authenticated
with check (id = auth.uid() and role in ('artist', 'client'));

create or replace function public.guard_profile_self_insert()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_new_profile jsonb := to_jsonb(new);
begin
  if current_user in ('anon', 'authenticated') then
    if current_user <> 'authenticated'
      or auth.uid() is null
      or new.id is distinct from auth.uid() then
      raise exception using errcode = '42501', message = 'You may only create your own profile';
    end if;

    if coalesce(v_new_profile ->> 'role', '') not in ('artist', 'client') then
      raise exception using errcode = '22023', message = 'Profile role must be Artist or Client';
    end if;

    if coalesce((v_new_profile ->> 'is_admin')::boolean, false) then
      raise exception using errcode = '42501', message = 'Administrative access cannot be set during profile creation';
    end if;
  end if;

  return new;
end;
$$;

alter function public.guard_profile_self_insert() owner to postgres;
revoke all on function public.guard_profile_self_insert() from public, anon, authenticated, service_role;
drop trigger if exists profiles_guard_self_insert on public.profiles;
create trigger profiles_guard_self_insert
before insert on public.profiles
for each row execute function public.guard_profile_self_insert();

insert into public.profiles (id, name, role, onboarded)
select
  u.id,
  coalesce(u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)),
  case
    when u.raw_user_meta_data->>'role' in ('artist', 'client')
      then u.raw_user_meta_data->>'role'
    else 'client'
  end,
  coalesce((u.raw_user_meta_data->>'onboarded')::boolean, false)
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null;
