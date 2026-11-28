-- Install only the canonical Admin predicate required by report moderation.
-- Do not replace an existing helper; inspect the schema if it already exists.

begin;

do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'Admin helper requires public.profiles';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'is_admin'
      and data_type = 'boolean'
  ) then
    raise exception 'Admin helper requires public.profiles.is_admin boolean';
  end if;

  if to_regprocedure('auth.uid()') is null then
    raise exception 'Admin helper requires auth.uid()';
  end if;

  if to_regprocedure('public.is_current_user_admin()') is not null then
    raise exception 'Admin helper already exists; inspect it instead of replacing it';
  end if;
end;
$$;

create function public.is_current_user_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles as p
    where p.id = auth.uid()
      and p.is_admin is true
  )
$$;

alter function public.is_current_user_admin() owner to postgres;

revoke all on function public.is_current_user_admin()
  from public, anon, authenticated, service_role;
grant execute on function public.is_current_user_admin()
  to authenticated;

notify pgrst, 'reload schema';
commit;