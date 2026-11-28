import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const staffMigrationSql = await readFile(
  new URL('../supabase/migrations/20261128154330_platform_staff_authorization.sql', import.meta.url),
  'utf8',
);
const reportMigrationSql = await readFile(
  new URL('../supabase/migrations/20261128143754_reports_moderation.sql', import.meta.url),
  'utf8',
);
const profileAccessExpandSql = await readFile(
  new URL('../supabase/profile-access-expand.sql', import.meta.url),
  'utf8',
);

test('pending artist verification RPC keeps the deployed nine-column return contract', () => {
  const functionStart = staffMigrationSql.indexOf('create or replace function public.list_pending_artist_verifications()');
  assert.notEqual(functionStart, -1, 'Pending artist verification RPC definition is missing');
  const functionSql = staffMigrationSql.slice(functionStart);
  const returnTable = functionSql.match(/returns table\s*\(([\s\S]*?)\)\s*language/i);
  assert.ok(returnTable, 'Pending artist verification RPC must declare RETURNS TABLE');
  assert.deepEqual(returnTable[1].split(',').map((field) => field.trim()), [
    'artist_id uuid',
    'artist_name text',
    'username text',
    'bio text',
    'interests text[]',
    'artist_verification_status text',
    'artist_verification_submitted_at timestamptz',
    'artist_verification_artwork_id uuid',
    'artwork_references jsonb',
  ]);
  assert.match(
    functionSql,
    /profile\.artist_verification_submitted_at,\s*profile\.artist_verification_artwork_id,\s*coalesce\(/i,
  );
});

const ids = {
  founder: '81000000-0000-4000-8000-000000000001',
  admin: '81000000-0000-4000-8000-000000000002',
  moderator: '81000000-0000-4000-8000-000000000003',
  ordinary: '81000000-0000-4000-8000-000000000004',
  unconfirmed: '81000000-0000-4000-8000-000000000005',
  pendingArtist: '81000000-0000-4000-8000-000000000006',
  verificationArtwork: '81000000-0000-4000-8000-00000000000a',
  newArtist: '81000000-0000-4000-8000-000000000007',
  newClient: '81000000-0000-4000-8000-000000000008',
  profileAttacker: '81000000-0000-4000-8000-000000000009',
};

const fixtureSql = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
grant usage on schema auth to authenticated, service_role;
create table auth.users (
  id uuid primary key,
  email text not null,
  email_confirmed_at timestamptz
);
create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to authenticated, service_role;

create schema storage;
grant usage on schema storage to authenticated;
create table storage.objects (id uuid primary key, bucket_id text, name text);
create function storage.foldername(text)
returns text[]
language sql
immutable
as $$ select string_to_array($1, '/') $$;

create table public.profiles (
  id uuid primary key references auth.users(id),
  name text not null,
  username text not null,
  role text not null,
  bio text,
  interests text[],
  is_admin boolean not null default false,
  artist_verification_status text not null default 'not_started',
  artist_verification_submitted_at timestamptz,
  artist_verification_reviewed_at timestamptz,
  artist_verification_reviewed_by uuid,
  artist_verification_rejection_reason text,
  artist_verification_artwork_id uuid,
  avatar_data_url text,
  onboarded boolean not null default false,
  last_seen_at timestamptz,
  cover_image_path text
);
alter table public.profiles enable row level security;
create policy "users can read own profiles"
on public.profiles for select to authenticated
using (id = auth.uid());
create policy "users can insert their own profile"
on public.profiles for insert to authenticated
with check (id = auth.uid());
create policy "users can update their own profile"
on public.profiles for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());
grant select, insert, update on public.profiles to authenticated;
create table public.artworks (
  id uuid primary key,
  owner_id uuid not null,
  title text not null,
  original_filename text not null default '',
  status text not null,
  protected_storage_path text,
  visibility text,
  created_at timestamptz not null default now()
);
create table public.commission_posts (
  id uuid primary key,
  client_id uuid not null,
  title text not null,
  status text not null
);
create table public.commissions (
  id uuid primary key,
  client_id uuid not null,
  artist_id uuid not null,
  order_ref text not null,
  title text not null
);
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id),
  notification_type text not null,
  title text not null,
  message text not null,
  related_id uuid,
  related_route text
);

create function public.is_my_account_writable()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$ select auth.uid() is not null $$;
create function public.is_current_user_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_admin is true
  )
$$;

insert into auth.users (id, email, email_confirmed_at) values
  ('${ids.founder}', 'jewelherrera0217@gmail.com', '2026-01-01T00:00:00Z'),
  ('${ids.admin}', 'admin@example.test', '2026-01-01T00:00:00Z'),
  ('${ids.moderator}', 'moderator@example.test', '2026-01-01T00:00:00Z'),
  ('${ids.ordinary}', 'ordinary@example.test', '2026-01-01T00:00:00Z'),
  ('${ids.unconfirmed}', 'unconfirmed@example.test', null),
  ('${ids.pendingArtist}', 'artist@example.test', '2026-01-01T00:00:00Z'),
  ('${ids.newArtist}', 'new-artist@example.test', '2026-01-01T00:00:00Z'),
  ('${ids.newClient}', 'new-client@example.test', '2026-01-01T00:00:00Z'),
  ('${ids.profileAttacker}', 'profile-attacker@example.test', '2026-01-01T00:00:00Z');
insert into public.profiles (
  id, name, username, role, is_admin, artist_verification_status, artist_verification_artwork_id
) values
  ('${ids.founder}', 'Founder', 'founder', 'artist', true, 'not_started', null),
  ('${ids.admin}', 'Admin', 'admin', 'client', false, 'not_started', null),
  ('${ids.moderator}', 'Moderator', 'moderator', 'client', false, 'not_started', null),
  ('${ids.ordinary}', 'Ordinary User', 'ordinary', 'client', false, 'not_started', null),
  ('${ids.unconfirmed}', 'Unconfirmed User', 'unconfirmed', 'client', false, 'not_started', null),
  ('${ids.pendingArtist}', 'Pending Artist', 'pending-artist', 'artist', false, 'pending', '${ids.verificationArtwork}');
`;

async function asUser(db, userId, query, params = []) {
  await db.exec(`
    set role authenticated;
    select set_config('request.jwt.claim.sub', '${userId}', false);
    select set_config('request.jwt.claim.role', 'authenticated', false);
  `);
  try {
    return await db.query(query, params);
  } finally {
    await db.exec(`
      reset role;
      select set_config('request.jwt.claim.sub', '', false);
      select set_config('request.jwt.claim.role', '', false);
    `);
  }
}

async function prepareDatabase(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(fixtureSql);
  await db.exec(staffMigrationSql);
  await db.exec(reportMigrationSql);
  return db;
}

test('Founder appoints and revokes staff; active membership controls each next operation', async (t) => {
  const db = await prepareDatabase(t);

  const founderProfile = await db.query(
    'select role, is_admin from public.profiles where id = $1::uuid',
    [ids.founder],
  );
  assert.deepEqual(founderProfile.rows[0], { role: 'artist', is_admin: true });

  const founderRole = await asUser(db, ids.founder, 'select public.get_my_platform_staff_role() as role');
  assert.equal(founderRole.rows[0].role, 'owner');
  const staffTableAccess = await db.query(`
    select
      has_table_privilege('anon', 'public.platform_staff_memberships', 'SELECT') as anon_memberships,
      has_table_privilege('authenticated', 'public.platform_staff_memberships', 'SELECT') as auth_memberships,
      has_table_privilege('service_role', 'public.platform_staff_memberships', 'SELECT') as service_memberships,
      has_table_privilege('authenticated', 'public.platform_staff_audit', 'INSERT') as auth_audit_insert,
      (select relrowsecurity from pg_class where oid = 'public.platform_staff_memberships'::regclass) as memberships_rls,
      (select relrowsecurity from pg_class where oid = 'public.platform_staff_audit'::regclass) as audit_rls
  `);
  assert.deepEqual(staffTableAccess.rows[0], {
    anon_memberships: false,
    auth_memberships: false,
    service_memberships: false,
    auth_audit_insert: false,
    memberships_rls: true,
    audit_rls: true,
  });
  const staffTableOwners = await db.query(`
    select bool_and(pg_get_userbyid(relowner) = 'postgres') as postgres_owner
    from pg_class
    where oid in (
      'public.platform_staff_memberships'::regclass,
      'public.platform_staff_audit'::regclass
    )
  `);
  assert.equal(staffTableOwners.rows[0].postgres_owner, true);

  const protectedRpcAcl = await db.query(`
    select
      bool_and(has_function_privilege('anon', signature, 'EXECUTE')) as anon_any,
      bool_and(has_function_privilege('service_role', signature, 'EXECUTE')) as service_any,
      bool_and(has_function_privilege('authenticated', signature, 'EXECUTE')) as auth_all,
      pg_get_userbyid((select proowner from pg_proc where oid = 'public.revoke_platform_staff(uuid, text)'::regprocedure)) as revoke_owner
    from (values
      ('public.is_current_user_admin()'::regprocedure),
      ('public.is_current_user_platform_owner()'::regprocedure),
      ('public.get_my_platform_staff_role()'::regprocedure),
      ('public.list_platform_staff()'::regprocedure),
      ('public.list_platform_staff_audit(uuid)'::regprocedure),
      ('public.appoint_platform_staff(text, text, text)'::regprocedure),
      ('public.revoke_platform_staff(uuid, text)'::regprocedure)
    ) as rpc(signature)
  `);
  assert.deepEqual(protectedRpcAcl.rows[0], {
    anon_any: false,
    service_any: false,
    auth_all: true,
    revoke_owner: 'postgres',
  });
  const functionSecurity = await db.query(`
    select
      bool_and(pg_get_userbyid(proc.proowner) = 'postgres') as postgres_owner,
      bool_and(proc.prosecdef) as security_definer,
      bool_and('search_path=pg_catalog, public, auth, pg_temp' = any(proc.proconfig)) as fixed_search_path
    from pg_proc as proc
    where proc.oid in (
      'public.is_current_user_admin()'::regprocedure,
      'public.is_current_user_platform_owner()'::regprocedure,
      'public.get_my_platform_staff_role()'::regprocedure,
      'public.list_platform_staff()'::regprocedure,
      'public.list_platform_staff_audit(uuid)'::regprocedure,
      'public.appoint_platform_staff(text, text, text)'::regprocedure,
      'public.revoke_platform_staff(uuid, text)'::regprocedure,
      'public.list_pending_artist_verifications()'::regprocedure,
      'public.approve_artist_verification(uuid)'::regprocedure,
      'public.reject_artist_verification(uuid, text)'::regprocedure
    )
  `);
  assert.deepEqual(functionSecurity.rows[0], {
    postgres_owner: true,
    security_definer: true,
    fixed_search_path: true,
  });

  const syncedLegacyFlags = await db.query(`
    select id, is_admin from public.profiles
    where id in ($1::uuid, $2::uuid)
    order by id
  `, [ids.admin, ids.moderator]);
  assert.deepEqual(syncedLegacyFlags.rows.map((row) => row.is_admin), [false, false]);

  await asUser(
    db,
    ids.founder,
    'select public.appoint_platform_staff($1::text, $2::text, $3::text)',
    ['admin@example.test', 'admin', 'Initial moderation coverage'],
  );
  await asUser(
    db,
    ids.founder,
    'select public.appoint_platform_staff($1::text, $2::text, $3::text)',
    ['moderator@example.test', 'moderator', 'Report queue coverage'],
  );

  const staffRows = await asUser(db, ids.founder, 'select * from public.list_platform_staff()');
  assert.equal(staffRows.rows.length, 3);
  assert.equal(staffRows.rows.find((row) => row.staff_user_id === ids.founder).staff_role, 'owner');
  assert.equal(staffRows.rows.find((row) => row.staff_user_id === ids.admin).status, 'active');
  assert.equal(staffRows.rows.find((row) => row.staff_user_id === ids.moderator).staff_role, 'moderator');

  for (const staffId of [ids.admin, ids.moderator]) {
    const membership = await asUser(db, staffId, 'select public.is_current_user_admin() as allowed');
    assert.equal(membership.rows[0].allowed, true);
    const pending = await asUser(db, staffId, 'select * from public.list_pending_artist_verifications()');
    assert.deepEqual(Object.keys(pending.rows[0]), [
      'artist_id',
      'artist_name',
      'username',
      'bio',
      'interests',
      'artist_verification_status',
      'artist_verification_submitted_at',
      'artist_verification_artwork_id',
      'artwork_references',
    ]);
    assert.deepEqual(pending.rows.map((row) => row.artist_id), [ids.pendingArtist]);
    assert.equal(pending.rows[0].artist_verification_artwork_id, ids.verificationArtwork);
    const reportQueue = await asUser(db, staffId, 'select * from public.list_content_reports_for_admin(null, null)');
    assert.equal(reportQueue.rows.length, 0);
  }

  for (const nonFounderId of [ids.admin, ids.moderator, ids.ordinary]) {
    await assert.rejects(
      asUser(db, nonFounderId, 'select * from public.list_platform_staff()'),
      /founder access required/i,
    );
    await assert.rejects(
      asUser(db, nonFounderId, `select public.appoint_platform_staff('ordinary@example.test', 'admin', 'No')`),
      /founder access required/i,
    );
    await assert.rejects(
      asUser(db, nonFounderId, `select public.revoke_platform_staff($1::uuid, 'No')`, [ids.admin]),
      /founder access required/i,
    );
  }

  await assert.rejects(
    asUser(db, ids.founder, `select public.appoint_platform_staff('unconfirmed@example.test', 'admin', 'Reason')`),
    /email must be confirmed/i,
  );
  await assert.rejects(
    asUser(db, ids.founder, `select public.appoint_platform_staff('missing@example.test', 'admin', 'Reason')`),
    /no registered account matches/i,
  );
  await assert.rejects(
    asUser(db, ids.founder, `select public.appoint_platform_staff('jewelherrera0217@gmail.com', 'owner', 'Replace')`),
    /owner cannot be appointed/i,
  );
  await assert.rejects(
    asUser(db, ids.founder, `select public.revoke_platform_staff($1::uuid, 'Attempt founder removal')`, [ids.founder]),
    /founder owner membership cannot be revoked/i,
  );
  await assert.rejects(
    db.query(`
      insert into public.platform_staff_memberships(user_id, role, status, appointed_by)
      values ($1::uuid, 'owner', 'active', $2::uuid)
    `, [ids.ordinary, ids.founder]),
    /founder owner membership cannot be replaced/i,
  );
  await assert.rejects(
    db.query(
      `update public.platform_staff_memberships set status = 'revoked' where user_id = $1::uuid`,
      [ids.founder],
    ),
    /founder owner membership cannot be changed/i,
  );
  await assert.rejects(
    asUser(db, ids.ordinary, `update public.profiles set is_admin = true where id = $1::uuid`, [ids.ordinary]),
    /permission denied/i,
  );
  await assert.rejects(
    asUser(
      db,
      ids.profileAttacker,
      `insert into public.profiles (id, name, username, role, is_admin)
       values ($1::uuid, 'Blocked', 'blocked-admin', 'artist', true)`,
      [ids.profileAttacker],
    ),
    /administrative access cannot be set/i,
  );
  await assert.rejects(
    asUser(
      db,
      ids.profileAttacker,
      `insert into public.profiles (id, name, username, role)
       values ($1::uuid, 'Blocked', 'blocked-owner', 'owner')`,
      [ids.profileAttacker],
    ),
    /profile role must be artist or client/i,
  );
  await assert.rejects(
    asUser(
      db,
      ids.ordinary,
      `insert into public.platform_staff_memberships(user_id, role, status, appointed_by)
       values ($1::uuid, 'admin', 'active', $2::uuid)`,
      [ids.ordinary, ids.founder],
    ),
    /permission denied/i,
  );

  await asUser(
    db,
    ids.newArtist,
    `insert into public.profiles (id, name, username, role)
     values ($1::uuid, 'New Artist', 'new-artist', 'artist')`,
    [ids.newArtist],
  );
  await asUser(
    db,
    ids.newClient,
    `insert into public.profiles (id, name, username, role)
     values ($1::uuid, 'New Client', 'new-client', 'client')`,
    [ids.newClient],
  );
  await asUser(
    db,
    ids.newArtist,
    `update public.profiles set name = 'Updated Artist' where id = $1::uuid`,
    [ids.newArtist],
  );
  const createdProfiles = await db.query(
    `select id, name, role, is_admin from public.profiles
     where id in ($1::uuid, $2::uuid) order by id`,
    [ids.newArtist, ids.newClient],
  );
  assert.deepEqual(createdProfiles.rows, [
    { id: ids.newArtist, name: 'Updated Artist', role: 'artist', is_admin: false },
    { id: ids.newClient, name: 'New Client', role: 'client', is_admin: false },
  ]);
  await db.query(
    `update public.profiles set is_admin = true where id = $1::uuid`,
    [ids.ordinary],
  );
  const legacyFlagAuthorization = await asUser(
    db,
    ids.ordinary,
    'select public.is_current_user_admin() as allowed',
  );
  assert.equal(legacyFlagAuthorization.rows[0].allowed, false);

  await asUser(
    db,
    ids.founder,
    'select public.revoke_platform_staff($1::uuid, $2::text)',
    [ids.admin, 'Access no longer required'],
  );
  const afterRevoke = await asUser(db, ids.admin, 'select public.is_current_user_admin() as allowed');
  assert.equal(afterRevoke.rows[0].allowed, false);
  const afterRevokeRole = await asUser(db, ids.admin, 'select public.get_my_platform_staff_role() as role');
  assert.equal(afterRevokeRole.rows[0].role, null);
  await assert.rejects(
    asUser(db, ids.admin, 'select * from public.list_content_reports_for_admin(null, null)'),
    /admin access required/i,
  );
  await assert.rejects(
    asUser(db, ids.admin, 'select * from public.list_pending_artist_verifications()'),
    /admin access required/i,
  );
  const adminProfile = await db.query(
    'select is_admin from public.profiles where id = $1::uuid',
    [ids.admin],
  );
  assert.equal(adminProfile.rows[0].is_admin, false);

  const audit = await asUser(db, ids.founder, 'select * from public.list_platform_staff_audit($1::uuid)', [ids.admin]);
  assert.deepEqual(audit.rows.map((row) => row.action), ['revoked', 'appointed']);
  assert.ok(audit.rows.every((row) => row.reason));
  assert.deepEqual(audit.rows.map((row) => row.staff_role), ['admin', 'admin']);
  await assert.rejects(
    db.query('update public.platform_staff_audit set reason = $1', ['tampered']),
    /append-only/i,
  );
});

test('Founder bootstrap fails closed for unconfirmed, ambiguous, or mismatched identities', async (t) => {
  for (const failureCase of [
    {
      label: 'unconfirmed',
      fixture: `update auth.users set email_confirmed_at = null where id = '${ids.founder}'`,
      message: /must be confirmed/i,
    },
    {
      label: 'missing profile',
      fixture: `delete from public.profiles where id = '${ids.founder}'`,
      message: /matching public\.profiles row/i,
    },
    {
      label: 'wrong marketplace role',
      fixture: `update public.profiles set role = 'client' where id = '${ids.founder}'`,
      message: /marketplace role artist/i,
    },
    {
      label: 'ambiguous email',
      fixture: `insert into auth.users (id, email, email_confirmed_at) values ('81000000-0000-4000-8000-00000000000a', 'JEWELHERRERA0217@gmail.com', now())`,
      message: /exactly one Auth user/i,
    },
    {
      label: 'legacy Admin profile',
      fixture: `update public.profiles set is_admin = true where id = '${ids.admin}'`,
      message: /legacy Admin profile\(s\) need review/i,
    },
  ]) {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(fixtureSql);
    await db.exec(failureCase.fixture);
    await assert.rejects(db.exec(staffMigrationSql), failureCase.message, failureCase.label);
    await db.exec('rollback');
    const tables = await db.query(`
      select
        to_regclass('public.platform_staff_memberships') as memberships,
        to_regclass('public.platform_staff_audit') as audit
    `);
    assert.deepEqual(tables.rows[0], { memberships: null, audit: null }, `${failureCase.label} bootstrap must roll back`);
    if (failureCase.label === 'legacy Admin profile') {
      const profiles = await db.query(
        `select role, is_admin from public.profiles where id in ($1::uuid, $2::uuid) order by id`,
        [ids.founder, ids.admin],
      );
      assert.deepEqual(profiles.rows, [
        { role: 'artist', is_admin: true },
        { role: 'client', is_admin: true },
      ], 'legacy Admin and Founder flags must be unchanged after failed bootstrap');
    }
  }
});

test('staff migration has a unique later version and fails closed on legacy profile admin writes', async () => {
  assert.match(staffMigrationSql, /create unique index platform_staff_one_active_owner_idx/i);
  assert.match(staffMigrationSql, /revoke update on table public\.profiles from public, anon, authenticated/i);
  assert.match(staffMigrationSql, /revoke update \(is_admin\) on table public\.profiles from public, anon, authenticated/i);
  assert.match(staffMigrationSql, /set is_admin = exists \([\s\S]*membership\.status = 'active'/i);
  assert.match(staffMigrationSql, /set search_path = pg_catalog, public, auth, pg_temp/i);
  assert.match(staffMigrationSql, /create trigger platform_staff_audit_append_only/i);
  assert.match(staffMigrationSql, /public\.is_current_user_admin\(\)/i);
  assert.match(staffMigrationSql, /legacy Admin profile\(s\) need review before migration/i);
  assert.match(staffMigrationSql, /create trigger profiles_guard_self_insert/i);
  assert.match(staffMigrationSql, /authenticated profile inserts are non-administrative/i);
  assert.match(profileAccessExpandSql, /do not rerun after profile-access-hardening\.sql or the platform staff/i);
});
