-- Authoritative platform staff membership and Founder-only staff management.
-- Apply after the recorded Admin helper and Report migrations.

begin;

do $$
declare
  v_founder_count integer;
  v_founder_id uuid;
  v_confirmed_at timestamptz;
  v_profile_role text;
  v_profile_is_admin boolean;
  v_missing_column text;
begin
  if to_regclass('public.profiles') is null
    or to_regclass('auth.users') is null
    or to_regclass('public.notifications') is null
    or to_regclass('storage.objects') is null
    or to_regprocedure('auth.uid()') is null
    or to_regprocedure('storage.foldername(text)') is null
    or to_regprocedure('public.is_current_user_admin()') is null then
    raise exception 'Platform staff migration requires profiles, Auth, notifications, Storage, auth.uid(), and the existing admin helper';
  end if;

  if to_regclass('public.platform_staff_memberships') is not null
    or to_regclass('public.platform_staff_audit') is not null then
    raise exception 'Platform staff tables already exist; inspect them instead of replacing them';
  end if;

  for v_missing_column in
    select required.column_name
    from (values
      ('id'),
      ('name'),
      ('username'),
      ('role'),
      ('bio'),
      ('interests'),
      ('is_admin'),
      ('artist_verification_status'),
      ('artist_verification_submitted_at'),
      ('artist_verification_reviewed_at'),
      ('artist_verification_reviewed_by'),
      ('artist_verification_rejection_reason'),
      ('artist_verification_artwork_id'),
      ('avatar_data_url'),
      ('onboarded'),
      ('last_seen_at'),
      ('cover_image_path')
    ) as required(column_name)
    where not exists (
      select 1 from information_schema.columns as actual
      where actual.table_schema = 'public'
        and actual.table_name = 'profiles'
        and actual.column_name = required.column_name
    )
  loop
    raise exception 'Platform staff migration requires public.profiles.% column', v_missing_column;
  end loop;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and column_name = 'is_admin' and data_type = 'boolean'
  ) then
    raise exception 'Platform staff migration requires public.profiles.is_admin boolean';
  end if;

  if exists (
    select required.column_name
    from (values
      ('id'),
      ('owner_id'),
      ('title'),
      ('original_filename'),
      ('status'),
      ('protected_storage_path'),
      ('created_at')
    ) as required(column_name)
    where not exists (
      select 1 from information_schema.columns as actual
      where actual.table_schema = 'public'
        and actual.table_name = 'artworks'
        and actual.column_name = required.column_name
    )
  ) then
    raise exception 'Platform staff migration requires the expected public.artworks columns';
  end if;

  if exists (
    select required.column_name
    from (values
      ('recipient_id'),
      ('notification_type'),
      ('title'),
      ('message'),
      ('related_id'),
      ('related_route')
    ) as required(column_name)
    where not exists (
      select 1 from information_schema.columns as actual
      where actual.table_schema = 'public'
        and actual.table_name = 'notifications'
        and actual.column_name = required.column_name
    )
  ) then
    raise exception 'Platform staff migration requires the expected public.notifications columns';
  end if;

  if not exists (select 1 from pg_roles where rolname = 'postgres')
    or not exists (select 1 from pg_roles where rolname = 'anon')
    or not exists (select 1 from pg_roles where rolname = 'authenticated')
    or not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'Platform staff migration requires postgres, anon, authenticated, and service_role roles';
  end if;

  if current_user <> 'postgres'
    and not exists (select 1 from pg_roles where rolname = current_user and rolsuper)
    and not pg_has_role(current_user, 'postgres', 'SET') then
    raise exception 'Platform staff migration role cannot assign ownership to postgres';
  end if;

  select count(*)
    into v_founder_count
  from auth.users as auth_user
  where lower(auth_user.email) = lower('jewelherrera0217@gmail.com');

  if v_founder_count <> 1 then
    raise exception 'Founder bootstrap requires exactly one Auth user for jewelherrera0217@gmail.com; found %', v_founder_count;
  end if;

  select auth_user.id, auth_user.email_confirmed_at
    into v_founder_id, v_confirmed_at
  from auth.users as auth_user
  where lower(auth_user.email) = lower('jewelherrera0217@gmail.com');

  if v_confirmed_at is null then
    raise exception 'Founder Auth account jewelherrera0217@gmail.com must be confirmed';
  end if;

  select profile.role, profile.is_admin
    into v_profile_role, v_profile_is_admin
  from public.profiles as profile
  where profile.id = v_founder_id;

  if not found then
    raise exception 'Founder Auth account must have a matching public.profiles row';
  end if;
  if v_profile_role is distinct from 'artist' then
    raise exception 'Founder profile must retain marketplace role artist; found %', v_profile_role;
  end if;
  if v_profile_is_admin is distinct from true then
    raise exception 'Founder profile must already have is_admin set to true before staff bootstrap';
  end if;
end;
$$;

create table public.platform_staff_memberships (
  user_id uuid primary key references auth.users(id) on delete restrict,
  role text not null check (role in ('owner', 'admin', 'moderator')),
  status text not null check (status in ('active', 'revoked')),
  appointed_by uuid not null references auth.users(id) on delete restrict,
  appointed_at timestamptz not null default clock_timestamp(),
  revoked_by uuid references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  revocation_reason text,
  constraint platform_staff_membership_revocation_state_check check (
    (status = 'active' and revoked_by is null and revoked_at is null and revocation_reason is null)
    or
    (status = 'revoked' and revoked_by is not null and revoked_at is not null
      and nullif(btrim(revocation_reason), '') is not null)
  ),
  constraint platform_staff_membership_revocation_reason_length_check
    check (revocation_reason is null or char_length(revocation_reason) <= 2000)
);

create unique index platform_staff_one_active_owner_idx
  on public.platform_staff_memberships(role)
  where role = 'owner' and status = 'active';

create table public.platform_staff_audit (
  event_id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete restrict,
  target_user_id uuid not null references auth.users(id) on delete restrict,
  action text not null check (action in ('appointed', 'revoked')),
  staff_role text not null check (staff_role in ('owner', 'admin', 'moderator')),
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);

create index platform_staff_audit_target_created_idx
  on public.platform_staff_audit(target_user_id, created_at desc, event_id);

alter table public.platform_staff_memberships owner to postgres;
alter table public.platform_staff_audit owner to postgres;
alter table public.platform_staff_memberships enable row level security;
alter table public.platform_staff_audit enable row level security;
revoke all on table public.platform_staff_memberships from public, anon, authenticated, service_role;
revoke all on table public.platform_staff_audit from public, anon, authenticated, service_role;

do $$
declare
  v_founder_id uuid;
begin
  select auth_user.id
    into v_founder_id
  from auth.users as auth_user
  where lower(auth_user.email) = lower('jewelherrera0217@gmail.com')
    and auth_user.email_confirmed_at is not null;

  insert into public.platform_staff_memberships (
    user_id, role, status, appointed_by, appointed_at
  ) values (
    v_founder_id, 'owner', 'active', v_founder_id, clock_timestamp()
  );

  insert into public.platform_staff_audit (
    actor_id, target_user_id, action, staff_role, reason
  ) values (
    v_founder_id, v_founder_id, 'appointed', 'owner', 'Founder membership bootstrap.'
  );
end;
$$;

do $$
declare
  v_legacy_admin_count integer;
  v_legacy_admin_profiles text;
begin
  select count(*)::integer,
         string_agg(
           format('%s (%s)', profile.id, coalesce(nullif(profile.username, ''), 'no username')),
           ', ' order by profile.id
         )
    into v_legacy_admin_count, v_legacy_admin_profiles
  from public.profiles as profile
  where profile.is_admin is true
    and not exists (
      select 1
      from public.platform_staff_memberships as membership
      where membership.user_id = profile.id
        and membership.status = 'active'
    );

  if v_legacy_admin_count > 0 then
    raise exception
      'Platform staff migration stopped: % legacy Admin profile(s) need review before migration (%). No profile flags were changed.',
      v_legacy_admin_count,
      v_legacy_admin_profiles;
  end if;
end;
$$;

create function public.guard_platform_owner_membership()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'INSERT' and new.role = 'owner' then
    raise exception using errcode = '42501', message = 'The Founder owner membership cannot be replaced';
  end if;

  if tg_op = 'UPDATE' then
    if old.role = 'owner' then
      raise exception using errcode = '42501', message = 'The Founder owner membership cannot be changed';
    end if;
    if new.role = 'owner' then
      raise exception using errcode = '42501', message = 'Only the Founder bootstrap may create an owner membership';
    end if;
  end if;

  if tg_op = 'DELETE' and old.role = 'owner' then
    raise exception using errcode = '42501', message = 'The Founder owner membership cannot be removed';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger platform_staff_owner_membership_guard
before insert or update or delete on public.platform_staff_memberships
for each row execute function public.guard_platform_owner_membership();

create function public.reject_platform_staff_audit_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception using errcode = '42501', message = 'Platform staff audit history is append-only';
end;
$$;

create trigger platform_staff_audit_append_only
before update or delete on public.platform_staff_audit
for each row execute function public.reject_platform_staff_audit_mutation();

alter function public.guard_platform_owner_membership() owner to postgres;
alter function public.reject_platform_staff_audit_mutation() owner to postgres;
revoke all on function public.guard_platform_owner_membership() from public, anon, authenticated, service_role;
revoke all on function public.reject_platform_staff_audit_mutation() from public, anon, authenticated, service_role;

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

alter table public.profiles enable row level security;
drop policy if exists "authenticated profile inserts are non-administrative" on public.profiles;
create policy "authenticated profile inserts are non-administrative"
on public.profiles as restrictive
for insert to authenticated
with check (
  id = auth.uid()
  and role in ('artist', 'client')
  and coalesce(is_admin, false) = false
);

update public.profiles as profile
set is_admin = exists (
  select 1
  from public.platform_staff_memberships as membership
  where membership.user_id = profile.id
    and membership.status = 'active'
)
where profile.is_admin is distinct from exists (
  select 1
  from public.platform_staff_memberships as membership
  where membership.user_id = profile.id
    and membership.status = 'active'
);

revoke update on table public.profiles from public, anon, authenticated;
revoke update (is_admin) on table public.profiles from public, anon, authenticated;
grant update (
  name,
  username,
  bio,
  interests,
  avatar_data_url,
  onboarded,
  last_seen_at,
  cover_image_path
) on table public.profiles to authenticated;

create or replace function public.is_current_user_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.platform_staff_memberships as membership
    where membership.user_id = auth.uid()
      and membership.status = 'active'
      and membership.role in ('owner', 'admin', 'moderator')
  )
$$;

alter function public.is_current_user_admin() owner to postgres;
revoke all on function public.is_current_user_admin() from public, anon, authenticated, service_role;
grant execute on function public.is_current_user_admin() to authenticated;

create function public.is_current_user_platform_owner()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.platform_staff_memberships as membership
    where membership.user_id = auth.uid()
      and membership.role = 'owner'
      and membership.status = 'active'
  )
$$;

create function public.get_my_platform_staff_role()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
  select membership.role
  from public.platform_staff_memberships as membership
  where membership.user_id = auth.uid()
    and membership.status = 'active'
$$;

create function public.list_platform_staff()
returns table (
  staff_user_id uuid,
  email text,
  username text,
  display_name text,
  staff_role text,
  status text,
  appointed_at timestamptz,
  appointed_by uuid,
  appointed_by_email text,
  appointed_by_username text,
  revoked_at timestamptz,
  revoked_by uuid,
  revoked_by_email text,
  revoked_by_username text,
  revocation_reason text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;

  return query
  select membership.user_id,
         target_user.email,
         target_profile.username,
         target_profile.name,
         membership.role,
         membership.status,
         membership.appointed_at,
         membership.appointed_by,
         appointing_user.email,
         appointing_profile.username,
         membership.revoked_at,
         membership.revoked_by,
         revoking_user.email,
         revoking_profile.username,
         membership.revocation_reason
  from public.platform_staff_memberships as membership
  join auth.users as target_user on target_user.id = membership.user_id
  left join public.profiles as target_profile on target_profile.id = membership.user_id
  join auth.users as appointing_user on appointing_user.id = membership.appointed_by
  left join public.profiles as appointing_profile on appointing_profile.id = membership.appointed_by
  left join auth.users as revoking_user on revoking_user.id = membership.revoked_by
  left join public.profiles as revoking_profile on revoking_profile.id = membership.revoked_by
  order by case membership.role when 'owner' then 0 when 'admin' then 1 else 2 end,
           membership.appointed_at,
           target_user.email;
end;
$$;

create function public.list_platform_staff_audit(p_target_user_id uuid default null)
returns table (
  event_id uuid,
  actor_id uuid,
  actor_email text,
  actor_username text,
  target_user_id uuid,
  target_email text,
  target_username text,
  action text,
  staff_role text,
  reason text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;

  return query
  select audit.event_id,
         audit.actor_id,
         actor_user.email,
         actor_profile.username,
         audit.target_user_id,
         target_user.email,
         target_profile.username,
         audit.action,
         audit.staff_role,
         audit.reason,
         audit.created_at
  from public.platform_staff_audit as audit
  join auth.users as actor_user on actor_user.id = audit.actor_id
  left join public.profiles as actor_profile on actor_profile.id = audit.actor_id
  join auth.users as target_user on target_user.id = audit.target_user_id
  left join public.profiles as target_profile on target_profile.id = audit.target_user_id
  where p_target_user_id is null or audit.target_user_id = p_target_user_id
  order by audit.created_at desc, audit.event_id desc;
end;
$$;

create function public.appoint_platform_staff(
  p_email text,
  p_role text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor_id uuid := auth.uid();
  v_target_id uuid;
  v_email_count integer;
  v_confirmed_count integer;
  v_profile_role text;
  v_reason text := nullif(btrim(p_reason), '');
  v_now timestamptz := clock_timestamp();
  v_existing_role text;
  v_existing_status text;
begin
  if v_actor_id is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;
  if p_role is null or p_role not in ('admin', 'moderator') then
    raise exception using errcode = '22023', message = 'Choose Admin or Moderator; Owner cannot be appointed';
  end if;
  if p_email is null or nullif(btrim(p_email), '') is null then
    raise exception using errcode = '22023', message = 'Enter a registered email address';
  end if;
  if v_reason is null then
    raise exception using errcode = '22023', message = 'An appointment reason is required';
  end if;
  if char_length(v_reason) > 2000 then
    raise exception using errcode = '22023', message = 'The appointment reason must be 2000 characters or fewer';
  end if;

  select count(*)::integer,
         count(*) filter (where auth_user.email_confirmed_at is not null)::integer
    into v_email_count, v_confirmed_count
  from auth.users as auth_user
  where lower(auth_user.email) = lower(btrim(p_email));

  if v_email_count = 0 then
    raise exception using errcode = '22023', message = 'No registered account matches that email address';
  end if;
  if v_email_count <> 1 then
    raise exception using errcode = '22023', message = 'That email address matches multiple Auth accounts; contact support';
  end if;
  if v_confirmed_count <> 1 then
    raise exception using errcode = '22023', message = 'The account email must be confirmed before staff appointment';
  end if;

  select auth_user.id
    into v_target_id
  from auth.users as auth_user
  where lower(auth_user.email) = lower(btrim(p_email))
    and auth_user.email_confirmed_at is not null
  for update;

  select profile.role
    into v_profile_role
  from public.profiles as profile
  where profile.id = v_target_id;
  if not found then
    raise exception using errcode = '22023', message = 'The confirmed account must have a matching profile';
  end if;
  if v_target_id = v_actor_id then
    raise exception using errcode = '42501', message = 'The Founder cannot appoint themselves to another staff role';
  end if;

  select membership.role, membership.status
    into v_existing_role, v_existing_status
  from public.platform_staff_memberships as membership
  where membership.user_id = v_target_id
  for update;

  if found and v_existing_role = 'owner' then
    raise exception using errcode = '42501', message = 'The Founder owner membership cannot be changed';
  end if;
  if found and v_existing_status = 'active' then
    raise exception using errcode = '22023', message = 'This account is already active platform staff';
  end if;

  if found then
    update public.platform_staff_memberships
    set role = p_role,
        status = 'active',
        appointed_by = v_actor_id,
        appointed_at = v_now,
        revoked_by = null,
        revoked_at = null,
        revocation_reason = null
    where user_id = v_target_id;
  else
    insert into public.platform_staff_memberships (
      user_id, role, status, appointed_by, appointed_at
    ) values (
      v_target_id, p_role, 'active', v_actor_id, v_now
    );
  end if;

  update public.profiles
  set is_admin = true
  where id = v_target_id;

  insert into public.platform_staff_audit (
    actor_id, target_user_id, action, staff_role, reason, created_at
  ) values (
    v_actor_id, v_target_id, 'appointed', p_role, v_reason, v_now
  );

  return jsonb_build_object('user_id', v_target_id, 'role', p_role, 'status', 'active');
end;
$$;

create function public.revoke_platform_staff(
  p_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor_id uuid := auth.uid();
  v_target_role text;
  v_target_status text;
  v_reason text := nullif(btrim(p_reason), '');
  v_now timestamptz := clock_timestamp();
begin
  if v_actor_id is null or not public.is_current_user_platform_owner() then
    raise exception using errcode = '42501', message = 'Founder access required';
  end if;
  if v_reason is null then
    raise exception using errcode = '22023', message = 'A revocation reason is required';
  end if;
  if char_length(v_reason) > 2000 then
    raise exception using errcode = '22023', message = 'The revocation reason must be 2000 characters or fewer';
  end if;
  if p_user_id is null then
    raise exception using errcode = '22023', message = 'Choose a staff member to revoke';
  end if;

  select membership.role, membership.status
    into v_target_role, v_target_status
  from public.platform_staff_memberships as membership
  where membership.user_id = p_user_id
  for update;
  if not found then
    raise exception using errcode = '22023', message = 'Platform staff member was not found';
  end if;
  if v_target_role = 'owner' then
    raise exception using errcode = '42501', message = 'The Founder owner membership cannot be revoked or demoted';
  end if;
  if v_target_status <> 'active' then
    raise exception using errcode = '22023', message = 'This staff membership is already revoked';
  end if;

  update public.platform_staff_memberships
  set status = 'revoked',
      revoked_by = v_actor_id,
      revoked_at = v_now,
      revocation_reason = v_reason
  where user_id = p_user_id;

  update public.profiles
  set is_admin = false
  where id = p_user_id;

  insert into public.platform_staff_audit (
    actor_id, target_user_id, action, staff_role, reason, created_at
  ) values (
    v_actor_id, p_user_id, 'revoked', v_target_role, v_reason, v_now
  );

  return jsonb_build_object('user_id', p_user_id, 'role', v_target_role, 'status', 'revoked');
end;
$$;

alter function public.is_current_user_platform_owner() owner to postgres;
alter function public.get_my_platform_staff_role() owner to postgres;
alter function public.list_platform_staff() owner to postgres;
alter function public.list_platform_staff_audit(uuid) owner to postgres;
alter function public.appoint_platform_staff(text, text, text) owner to postgres;
alter function public.revoke_platform_staff(uuid, text) owner to postgres;

revoke all on function public.is_current_user_platform_owner() from public, anon, authenticated, service_role;
revoke all on function public.get_my_platform_staff_role() from public, anon, authenticated, service_role;
revoke all on function public.list_platform_staff() from public, anon, authenticated, service_role;
revoke all on function public.list_platform_staff_audit(uuid) from public, anon, authenticated, service_role;
revoke all on function public.appoint_platform_staff(text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.revoke_platform_staff(uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.is_current_user_platform_owner() to authenticated;
grant execute on function public.get_my_platform_staff_role() to authenticated;
grant execute on function public.list_platform_staff() to authenticated;
grant execute on function public.list_platform_staff_audit(uuid) to authenticated;
grant execute on function public.appoint_platform_staff(text, text, text) to authenticated;
grant execute on function public.revoke_platform_staff(uuid, text) to authenticated;

create or replace function public.list_pending_artist_verifications()
returns table (
  artist_id uuid,
  artist_name text,
  username text,
  bio text,
  interests text[],
  artist_verification_status text,
  artist_verification_submitted_at timestamptz,
  artist_verification_artwork_id uuid,
  artwork_references jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_current_user_admin() then
    raise exception using errcode = '42501', message = 'Admin access required';
  end if;

  return query
  select profile.id,
         profile.name,
         profile.username,
         profile.bio,
         profile.interests,
         profile.artist_verification_status,
         profile.artist_verification_submitted_at,
         profile.artist_verification_artwork_id,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'id', artwork.id,
             'title', artwork.title,
             'original_filename', artwork.original_filename,
             'status', artwork.status,
             'protected_storage_path', artwork.protected_storage_path,
             'created_at', artwork.created_at
           ) order by artwork.created_at desc)
           from public.artworks as artwork
           where artwork.owner_id = profile.id
         ), '[]'::jsonb)
  from public.profiles as profile
  where profile.role = 'artist'
    and profile.artist_verification_status = 'pending'
  order by profile.artist_verification_submitted_at asc nulls last;
end;
$$;

create or replace function public.approve_artist_verification(p_artist_id uuid)
returns public.profiles
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_profile public.profiles;
begin
  if auth.uid() is null or not public.is_current_user_admin() then
    raise exception using errcode = '42501', message = 'Admin access required';
  end if;

  update public.profiles
  set artist_verification_status = 'verified',
      artist_verification_reviewed_at = clock_timestamp(),
      artist_verification_reviewed_by = auth.uid(),
      artist_verification_rejection_reason = null
  where id = p_artist_id
    and role = 'artist'
    and artist_verification_status = 'pending'
  returning * into v_profile;

  if v_profile.id is null then
    raise exception using errcode = '22023', message = 'Only pending artist applications can be approved';
  end if;

  insert into public.notifications (
    recipient_id, notification_type, title, message, related_id, related_route
  ) values (
    v_profile.id, 'verification', 'Artist Verification Approved',
    'Your ArtGuard Hub artist account has been verified.',
    v_profile.id, '/profile/settings/verification'
  );

  return v_profile;
end;
$$;

create or replace function public.reject_artist_verification(
  p_artist_id uuid,
  p_rejection_reason text
)
returns public.profiles
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_profile public.profiles;
  v_reason text := nullif(btrim(p_rejection_reason), '');
begin
  if auth.uid() is null or not public.is_current_user_admin() then
    raise exception using errcode = '42501', message = 'Admin access required';
  end if;
  if v_reason is null then
    raise exception using errcode = '22023', message = 'A rejection reason is required';
  end if;
  if char_length(v_reason) > 2000 then
    raise exception using errcode = '22023', message = 'Rejection reason must be 2000 characters or fewer';
  end if;

  update public.profiles
  set artist_verification_status = 'rejected',
      artist_verification_reviewed_at = clock_timestamp(),
      artist_verification_reviewed_by = auth.uid(),
      artist_verification_rejection_reason = v_reason
  where id = p_artist_id
    and role = 'artist'
    and artist_verification_status = 'pending'
  returning * into v_profile;

  if v_profile.id is null then
    raise exception using errcode = '22023', message = 'Only pending artist applications can be rejected';
  end if;

  insert into public.notifications (
    recipient_id, notification_type, title, message, related_id, related_route
  ) values (
    v_profile.id, 'verification', 'Artist Verification Rejected',
    'Your artist verification needs revision. Reason: ' || v_reason,
    v_profile.id, '/profile/settings/verification'
  );

  return v_profile;
end;
$$;

alter function public.list_pending_artist_verifications() owner to postgres;
alter function public.approve_artist_verification(uuid) owner to postgres;
alter function public.reject_artist_verification(uuid, text) owner to postgres;
revoke all on function public.list_pending_artist_verifications() from public, anon, authenticated, service_role;
revoke all on function public.approve_artist_verification(uuid) from public, anon, authenticated, service_role;
revoke all on function public.reject_artist_verification(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.list_pending_artist_verifications() to authenticated;
grant execute on function public.approve_artist_verification(uuid) to authenticated;
grant execute on function public.reject_artist_verification(uuid, text) to authenticated;

drop policy if exists "admins can read protected verification previews" on storage.objects;
create policy "admins can read protected verification previews"
on storage.objects for select
to authenticated
using (
  bucket_id = 'artworks'
  and (storage.foldername(name))[2] = 'protected'
  and public.is_current_user_admin()
);

do $$
begin
  if has_table_privilege('anon', 'public.platform_staff_memberships', 'SELECT')
    or has_table_privilege('anon', 'public.platform_staff_memberships', 'INSERT')
    or has_table_privilege('anon', 'public.platform_staff_memberships', 'UPDATE')
    or has_table_privilege('anon', 'public.platform_staff_memberships', 'DELETE')
    or has_table_privilege('authenticated', 'public.platform_staff_memberships', 'SELECT')
    or has_table_privilege('authenticated', 'public.platform_staff_memberships', 'INSERT')
    or has_table_privilege('authenticated', 'public.platform_staff_memberships', 'UPDATE')
    or has_table_privilege('authenticated', 'public.platform_staff_memberships', 'DELETE')
    or has_table_privilege('service_role', 'public.platform_staff_memberships', 'SELECT')
    or has_table_privilege('service_role', 'public.platform_staff_memberships', 'INSERT')
    or has_table_privilege('service_role', 'public.platform_staff_memberships', 'UPDATE')
    or has_table_privilege('service_role', 'public.platform_staff_memberships', 'DELETE')
    or has_table_privilege('anon', 'public.platform_staff_audit', 'SELECT')
    or has_table_privilege('anon', 'public.platform_staff_audit', 'INSERT')
    or has_table_privilege('anon', 'public.platform_staff_audit', 'UPDATE')
    or has_table_privilege('anon', 'public.platform_staff_audit', 'DELETE')
    or has_table_privilege('authenticated', 'public.platform_staff_audit', 'SELECT')
    or has_table_privilege('authenticated', 'public.platform_staff_audit', 'INSERT')
    or has_table_privilege('authenticated', 'public.platform_staff_audit', 'UPDATE')
    or has_table_privilege('authenticated', 'public.platform_staff_audit', 'DELETE')
    or has_table_privilege('service_role', 'public.platform_staff_audit', 'SELECT')
    or has_table_privilege('service_role', 'public.platform_staff_audit', 'INSERT')
    or has_table_privilege('service_role', 'public.platform_staff_audit', 'UPDATE')
    or has_table_privilege('service_role', 'public.platform_staff_audit', 'DELETE') then
    raise exception 'Platform staff tables must not grant direct table access';
  end if;

  if has_function_privilege('anon', 'public.is_current_user_admin()', 'EXECUTE')
    or has_function_privilege('anon', 'public.is_current_user_platform_owner()', 'EXECUTE')
    or has_function_privilege('anon', 'public.get_my_platform_staff_role()', 'EXECUTE')
    or has_function_privilege('anon', 'public.list_platform_staff()', 'EXECUTE')
    or has_function_privilege('anon', 'public.list_platform_staff_audit(uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.appoint_platform_staff(text, text, text)', 'EXECUTE')
    or has_function_privilege('anon', 'public.revoke_platform_staff(uuid, text)', 'EXECUTE')
    or has_function_privilege('service_role', 'public.appoint_platform_staff(text, text, text)', 'EXECUTE')
    or has_function_privilege('service_role', 'public.revoke_platform_staff(uuid, text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.is_current_user_admin()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.is_current_user_platform_owner()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.get_my_platform_staff_role()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.list_platform_staff()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.list_platform_staff_audit(uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.appoint_platform_staff(text, text, text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.revoke_platform_staff(uuid, text)', 'EXECUTE') then
    raise exception 'Platform staff RPC EXECUTE privileges do not satisfy least privilege';
  end if;

  if has_function_privilege('anon', 'public.list_pending_artist_verifications()', 'EXECUTE')
    or has_function_privilege('anon', 'public.approve_artist_verification(uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.reject_artist_verification(uuid, text)', 'EXECUTE')
    or has_function_privilege('service_role', 'public.list_pending_artist_verifications()', 'EXECUTE')
    or has_function_privilege('service_role', 'public.approve_artist_verification(uuid)', 'EXECUTE')
    or has_function_privilege('service_role', 'public.reject_artist_verification(uuid, text)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.list_pending_artist_verifications()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.approve_artist_verification(uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.reject_artist_verification(uuid, text)', 'EXECUTE') then
    raise exception 'Artist verification RPC EXECUTE privileges are broader than expected';
  end if;

  if exists (
    select 1
    from unnest(array[
      to_regprocedure('public.guard_platform_owner_membership()'),
      to_regprocedure('public.reject_platform_staff_audit_mutation()'),
      to_regprocedure('public.guard_profile_self_insert()'),
      to_regprocedure('public.is_current_user_admin()'),
      to_regprocedure('public.is_current_user_platform_owner()'),
      to_regprocedure('public.get_my_platform_staff_role()'),
      to_regprocedure('public.list_platform_staff()'),
      to_regprocedure('public.list_platform_staff_audit(uuid)'),
      to_regprocedure('public.appoint_platform_staff(text, text, text)'),
      to_regprocedure('public.revoke_platform_staff(uuid, text)'),
      to_regprocedure('public.list_pending_artist_verifications()'),
      to_regprocedure('public.approve_artist_verification(uuid)'),
      to_regprocedure('public.reject_artist_verification(uuid, text)')
    ]) as expected(function_oid)
    where expected.function_oid is null
      or pg_get_userbyid((select proc.proowner from pg_proc as proc where proc.oid = expected.function_oid))
        is distinct from 'postgres'
  ) then
    raise exception 'Platform staff and verification functions must be owned by postgres';
  end if;

  if exists (
    select 1
    from (values
      ('public.platform_staff_memberships'::regclass),
      ('public.platform_staff_audit'::regclass)
    ) as expected(relation_oid)
    where pg_get_userbyid((select relation.relowner from pg_class as relation where relation.oid = expected.relation_oid))
      is distinct from 'postgres'
  ) then
    raise exception 'Platform staff tables must be owned by postgres';
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;