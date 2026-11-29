import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrationSql = await readFile(
  new URL('../supabase/migrations/20261129081215_platform_security_analysis.sql', import.meta.url),
  'utf8',
);

const ownerId = '82000000-0000-4000-8000-000000000001';
const artistId = '82000000-0000-4000-8000-000000000002';
const adminId = '82000000-0000-4000-8000-000000000003';
const revokedOwnerId = '82000000-0000-4000-8000-000000000004';

const fixtureSql = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
grant usage on schema auth to authenticated, service_role;
create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to authenticated, service_role;

create table public.platform_staff_memberships (
  user_id uuid not null,
  role text not null,
  status text not null
);
create table public.platform_staff_audit (
  event_id uuid primary key,
  actor_id uuid not null,
  target_user_id uuid not null,
  action text not null,
  staff_role text not null,
  created_at timestamptz not null
);
create table public.profiles (id uuid primary key);
create table public.commissions (client_id uuid, artist_id uuid);
create table public.commission_payments (id uuid primary key);
create table public.commission_posts (id uuid primary key);
create table public.commission_post_applications (id uuid primary key);
create table public.conversations (id uuid);
create table public.conversation_participants (id uuid);
create table public.messages (id uuid);
create table public.commission_milestones (id uuid);
create table public.commission_deliverables (id uuid);
create table public.revision_requests (id uuid);
create table public.commission_progress_updates (id uuid);
create table public.artworks (id uuid);
create table public.notifications (id uuid);
create table public.artist_commission_services (id uuid);
create table public.artist_reviews (id uuid);
create table public.artwork_likes (id uuid);
create table public.artwork_comments (id uuid);
create table public.artwork_protection_settings (id uuid);
create table public.commission_post_comments (id uuid);
create table public.conversation_notification_preferences (id uuid);
create table public.user_blocks (id uuid);

create function public.guard_account_write()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;
revoke all on function public.guard_account_write() from public, anon, authenticated;

create function public.ensure_account_lifecycle_row()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  return new;
end
$$;
revoke all on function public.ensure_account_lifecycle_row() from public, anon, authenticated;

create function public.require_writable_commission_participants()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  return new;
end
$$;
revoke all on function public.require_writable_commission_participants() from public, anon, authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'profiles',
    'conversations',
    'conversation_participants',
    'messages',
    'commissions',
    'commission_payments',
    'commission_milestones',
    'commission_deliverables',
    'revision_requests',
    'commission_progress_updates',
    'commission_posts',
    'commission_post_applications',
    'artworks',
    'notifications',
    'artist_commission_services',
    'artist_reviews',
    'artwork_likes',
    'artwork_comments',
    'artwork_protection_settings',
    'commission_post_comments',
    'conversation_notification_preferences',
    'user_blocks'
  ]
  loop
    if table_name = 'profiles' then
      execute format(
        'create trigger artguard_account_write_guard before update or delete on public.%I for each row execute function public.guard_account_write()',
        table_name
      );
    else
      execute format(
        'create trigger artguard_account_write_guard before insert or update or delete on public.%I for each row execute function public.guard_account_write()',
        table_name
      );
    end if;
  end loop;
end
$$;

create trigger profiles_ensure_account_lifecycle_row
after insert on public.profiles
for each row execute function public.ensure_account_lifecycle_row();

create trigger commissions_require_writable_participants
before insert on public.commissions
for each row execute function public.require_writable_commission_participants();

create function public.guard_platform_owner_membership()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$ begin return new; end $$;
alter function public.guard_platform_owner_membership() owner to postgres;
revoke all on function public.guard_platform_owner_membership() from public, anon, authenticated, service_role;

create function public.reject_platform_staff_audit_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$ begin return old; end $$;
alter function public.reject_platform_staff_audit_mutation() owner to postgres;
revoke all on function public.reject_platform_staff_audit_mutation() from public, anon, authenticated, service_role;

create function public.guard_profile_self_insert()
returns trigger
language plpgsql
set search_path = pg_catalog, public, auth, pg_temp
as $$ begin return new; end $$;
alter function public.guard_profile_self_insert() owner to postgres;
revoke all on function public.guard_profile_self_insert() from public, anon, authenticated, service_role;

create trigger platform_staff_owner_membership_guard
before insert or update or delete on public.platform_staff_memberships
for each row execute function public.guard_platform_owner_membership();
create trigger platform_staff_audit_append_only
before update or delete on public.platform_staff_audit
for each row execute function public.reject_platform_staff_audit_mutation();
create trigger profiles_guard_self_insert
before insert on public.profiles
for each row execute function public.guard_profile_self_insert();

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
      and membership.status = 'active'
      and membership.role = 'owner'
  )
$$;
alter function public.is_current_user_platform_owner() owner to postgres;
revoke all on function public.is_current_user_platform_owner() from public, anon, authenticated, service_role;
grant execute on function public.is_current_user_platform_owner() to authenticated;

insert into public.platform_staff_memberships (user_id, role, status)
values
  ('${ownerId}', 'owner', 'active'),
  ('${adminId}', 'admin', 'active'),
  ('${revokedOwnerId}', 'owner', 'revoked');
insert into public.platform_staff_audit (event_id, actor_id, target_user_id, action, staff_role, created_at)
values (
  '82000000-0000-4000-8000-000000000010',
  '${ownerId}',
  '${adminId}',
  'appointed',
  'admin',
  '2026-11-29T08:00:00Z'
);
`;

async function createDb(t, extraSql = '', afterMigrationSql = '') {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(fixtureSql);
  if (extraSql) await db.exec(extraSql);
  await db.exec(migrationSql);
  if (afterMigrationSql) await db.exec(afterMigrationSql);
  return db;
}

async function runAsOwner(db) {
  await db.exec('set role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [ownerId]);
  const response = await db.query('select public.get_platform_security_analysis() as report');
  await db.exec('reset role');
  return response.rows[0].report;
}

test('security analysis RPC is read-only and requires an active platform Owner', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());

  await db.exec(fixtureSql);
  await db.exec(migrationSql);

  const anonCanExecute = await db.query(
    `select has_function_privilege('anon', 'public.get_platform_security_analysis()', 'EXECUTE') as allowed`,
  );
  const authenticatedCanExecute = await db.query(
    `select has_function_privilege('authenticated', 'public.get_platform_security_analysis()', 'EXECUTE') as allowed`,
  );
  assert.equal(anonCanExecute.rows[0].allowed, false);
  assert.equal(authenticatedCanExecute.rows[0].allowed, true);

  await db.exec('set role authenticated');
  for (const nonOwnerId of [artistId, adminId, revokedOwnerId]) {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [nonOwnerId]);
    await assert.rejects(
      db.query('select public.get_platform_security_analysis()'),
      /Platform Owner access required/,
    );
  }

  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [ownerId]);
  await db.exec('reset role');
  const before = await db.query('select count(*)::integer as count from public.platform_staff_memberships');
  await db.exec('set role authenticated');
  const response = await db.query('select public.get_platform_security_analysis() as report');
  await db.exec('reset role');
  const after = await db.query('select count(*)::integer as count from public.platform_staff_memberships');

  const report = response.rows[0].report;
  assert.equal(report.schema_version, 1);
  assert.equal(report.checks.find((check) => check.check_id === 'staff.current_owner').status, 'PASS');
  assert.equal(report.checks.find((check) => check.check_id === 'rpc.security.get_platform_security_analysis()').status, 'NOT_CHECKED');
  const ownerHelperCheck = report.checks.find((check) => check.check_id === 'rpc.security.is_current_user_platform_owner()');
  assert.equal(ownerHelperCheck.status, 'NOT_CHECKED', ownerHelperCheck.evidence_summary);
  assert.equal(report.checks.find((check) => check.check_id === 'rpc.guard_review.is_current_user_platform_owner()').status, 'NOT_CHECKED');
  assert.equal(report.incident_source_configured, false);
  assert.equal(report.event_sources.find((source) => source.source_id === 'platform_staff_audit').status, 'AVAILABLE');
  assert.equal(report.event_sources.find((source) => source.source_id === 'security_incidents').status, 'MISSING');
  assert.equal(report.checks.some((check) => check.check_id.startsWith('events.')), false);
  assert.deepEqual(after.rows[0], before.rows[0], 'the analysis must not change platform staff records');
  assert.equal(report.events.length, 1);
  assert.deepEqual(report.events[0], {
    category: 'Privileged Platform Activity',
    event_type: 'Staff appointed',
    action: 'appointed',
    staff_role: 'admin',
    occurred_at: '2026-11-29T08:00:00+00:00',
  });
});

test('all reviewed account lifecycle triggers pass their exact enabled contracts', async (t) => {
  const db = await createDb(t);
  const report = await runAsOwner(db);
  const triggerChecks = report.checks.filter((check) => check.check_id.startsWith('database.trigger_contract.'));

  assert.equal(triggerChecks.length, 27);
  assert.ok(triggerChecks.every((check) => check.status === 'PASS'));
});

test('trigger catalog property evidence preserves heterogeneous catalog fields', async (t) => {
  const db = await createDb(t);
  const report = await runAsOwner(db);
  const triggerCheck = report.checks.find(
    (check) => check.check_id === 'database.trigger_contract.profiles.artguard_account_write_guard',
  );
  const nonInternal = triggerCheck.property_results.find((property) => property.property === 'Non-internal trigger');
  const eventCoverage = triggerCheck.property_results.find((property) => property.property === 'Timing, level, and event coverage');
  const inventory = report.checks.find((check) => check.check_id === 'database.trigger_function_inventory');
  const inventoryCount = inventory.property_results.find((property) => property.property === 'Trigger function catalog inventory');

  assert.equal(nonInternal.expected, true);
  assert.equal(nonInternal.actual_count, 1);
  assert.equal(Object.hasOwn(nonInternal, 'actual'), false);
  assert.equal(eventCoverage.expected_tgtype, 27);
  assert.equal(eventCoverage.actual_match_count, 1);
  assert.equal(Object.hasOwn(eventCoverage, 'expected'), false);
  assert.equal(inventoryCount.actual_count, 6);
  assert.equal(Object.hasOwn(inventoryCount, 'expected'), false);
});

test('missing or disabled account lifecycle triggers fail instead of passing', async (t) => {
  for (const [name, triggerSql] of [
    ['missing', 'drop trigger artguard_account_write_guard on public.profiles;'],
    ['disabled', 'alter table public.commissions disable trigger artguard_account_write_guard;'],
  ]) {
    await t.test(name, async (t) => {
      const db = await createDb(t, '', triggerSql);
      const report = await runAsOwner(db);
      const table = name === 'missing' ? 'profiles' : 'commissions';
      const check = report.checks.find(
        (item) => item.check_id === `database.trigger_contract.${table}.artguard_account_write_guard`,
      );

      assert.equal(check.status, 'FAIL');
    });
  }
});

test('missing required tables fail, while absent optional lifecycle tables are not checked', async (t) => {
  const requiredDb = await createDb(t, '', 'drop table public.profiles cascade;');
  const requiredReport = await runAsOwner(requiredDb);
  const requiredCheck = requiredReport.checks.find(
    (item) => item.check_id === 'database.trigger_contract.profiles.artguard_account_write_guard',
  );
  assert.equal(requiredCheck.status, 'FAIL');

  const optionalDb = await createDb(t, '', 'drop table public.artist_reviews;');
  const optionalReport = await runAsOwner(optionalDb);
  const optionalCheck = optionalReport.checks.find(
    (item) => item.check_id === 'database.trigger_contract.artist_reviews.artguard_account_write_guard',
  );
  assert.equal(optionalCheck.status, 'NOT_CHECKED');
  assert.match(optionalCheck.summary, /optional table does not exist|only attaches this trigger when the optional table exists/i);
});

test('wrong lifecycle trigger function or event coverage fails verification', async (t) => {
  for (const [name, setupSql] of [
    [
      'wrong function',
      `
create function public.wrong_account_write_guard()
returns trigger
language plpgsql
as $$ begin return new; end $$;
drop trigger artguard_account_write_guard on public.profiles;
create trigger artguard_account_write_guard
before update or delete on public.profiles
for each row execute function public.wrong_account_write_guard();
`,
    ],
    [
      'wrong event coverage',
      `
drop trigger artguard_account_write_guard on public.profiles;
create trigger artguard_account_write_guard
before update on public.profiles
for each row execute function public.guard_account_write();
`,
    ],
  ]) {
    await t.test(name, async (t) => {
      const db = await createDb(t, '', setupSql);
      const report = await runAsOwner(db);
      const check = report.checks.find(
        (item) => item.check_id === 'database.trigger_contract.profiles.artguard_account_write_guard',
      );

      assert.equal(check.status, 'FAIL');
    });
  }
});

test('trigger contracts reject non-source catalog properties and unexpected attachments', async (t) => {
  const mutations = [
    ['replica-only trigger', 'alter table public.profiles enable replica trigger artguard_account_write_guard;'],
    [
      'statement-level trigger',
      `
drop trigger artguard_account_write_guard on public.profiles;
create trigger artguard_account_write_guard
before update or delete on public.profiles
for each statement execute function public.guard_account_write();
`,
    ],
    [
      'UPDATE OF restriction',
      `
drop trigger artguard_account_write_guard on public.profiles;
create trigger artguard_account_write_guard
before update of id on public.profiles
for each row execute function public.guard_account_write();
`,
    ],
    [
      'WHEN restriction',
      `
drop trigger artguard_account_write_guard on public.profiles;
create trigger artguard_account_write_guard
before update or delete on public.profiles
for each row when (true) execute function public.guard_account_write();
`,
    ],
    [
      'trigger argument',
      `
drop trigger artguard_account_write_guard on public.profiles;
create trigger artguard_account_write_guard
before update or delete on public.profiles
for each row execute function public.guard_account_write('unexpected');
`,
    ],
    [
      'constraint and deferred trigger',
      `
drop trigger artguard_account_write_guard on public.profiles;
create constraint trigger artguard_account_write_guard
after insert on public.profiles
deferrable initially deferred
for each row execute function public.guard_account_write();
`,
    ],
    [
      'unexpected additional attachment',
      `
create trigger unexpected_profile_guard
before update on public.profiles
for each row execute function public.guard_account_write();
`,
    ],
  ];

  for (const [name, setupSql] of mutations) {
    await t.test(name, async (t) => {
      const db = await createDb(t, '', setupSql);
      const report = await runAsOwner(db);
      const check = report.checks.find(
        (item) => item.check_id === 'database.trigger_contract.profiles.artguard_account_write_guard',
      );

      assert.equal(check.status, 'FAIL', check.evidence_summary);
    });
  }
});

test('trigger-function inventory covers definer and invoker trigger functions without claiming behavior is verified', async (t) => {
  const db = await createDb(t, `
create function public.unclassified_trigger_function()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$ begin return new; end $$;
`);
  const report = await runAsOwner(db);
  const inventory = report.checks.find((check) => check.check_id === 'database.trigger_function_inventory');
  const entries = JSON.parse(inventory.evidence_summary.split('inventory=')[1]);

  assert.equal(inventory.status, 'NOT_CHECKED');
  assert.equal(inventory.property_results.find((property) => property.property === 'Trigger function behavior and dependency safety').status, 'NOT_CHECKED');
  assert.equal(entries.length, 7);
  assert.equal(entries.find((entry) => entry.signature === 'public.guard_account_write()').security_definer, true);
  assert.equal(entries.find((entry) => entry.signature === 'public.guard_platform_owner_membership()').security_definer, false);
  assert.equal(entries.find((entry) => entry.signature === 'public.unclassified_trigger_function()').catalog_contract_status, 'NOT_CHECKED');
  assert.equal(entries.find((entry) => entry.signature === 'public.unclassified_trigger_function()').routine_type, 'TRIGGER FUNCTION (trigger-invoked; not a PostgREST RPC endpoint)');
  assert.ok(entries.find((entry) => entry.signature === 'public.unclassified_trigger_function()').properties.every((property) => property.status === 'NOT_CHECKED'));
  assert.equal(entries.find((entry) => entry.signature === 'public.guard_platform_owner_membership()').catalog_contract_status, 'PASS');

  const definerInventory = report.checks.find((check) => check.check_id === 'rpc.security.unclassified_definers');
  assert.match(definerInventory.evidence_summary, /TRIGGER FUNCTION \(trigger-invoked; not a PostgREST RPC endpoint\)/);
});

test('Owner helper dependency preflight rejects missing or unsafe catalog contracts', async (t) => {
  const invalidHelpers = [
    ['missing Owner helper', 'drop function public.is_current_user_platform_owner();'],
    ['missing Owner membership dependency column', 'alter table public.platform_staff_memberships drop column status;'],
    ['incorrect Owner membership dependency column type', 'alter table public.platform_staff_memberships alter column status type varchar;'],
    ['incorrect Owner helper owner', 'alter function public.is_current_user_platform_owner() owner to service_role;'],
    ['Owner helper is not STABLE', 'alter function public.is_current_user_platform_owner() volatile;'],
    [
      'incorrect Owner helper return type',
      `
drop function public.is_current_user_platform_owner();
create function public.is_current_user_platform_owner()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$ select 'owner'::text $$;
`,
    ],
    [
      'Owner helper without SECURITY DEFINER',
      'alter function public.is_current_user_platform_owner() security invoker;',
    ],
    [
      'Owner helper with incorrect search_path',
      'alter function public.is_current_user_platform_owner() set search_path = public, pg_catalog, auth, pg_temp;',
    ],
  ];

  for (const [name, setupSql] of invalidHelpers) {
    await t.test(name, async (t) => {
      const db = new PGlite();
      t.after(() => db.close());
      await db.exec(fixtureSql);
      await db.exec(setupSql);
      await assert.rejects(
        db.exec(migrationSql),
        /Platform Security Analysis requires public\.is_current_user_platform_owner|Platform Security Analysis requires the established stable, callable Owner helper/,
      );
    });
  }
});

test('missing expected RPCs do not hide unclassified SECURITY DEFINER functions', async (t) => {
  const db = await createDb(t, `
create function public.extra_unclassified_definer()
returns text
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$ select 'unclassified'::text $$;
`);
  const report = await runAsOwner(db);
  const inventory = report.checks.find((check) => check.check_id === 'rpc.security.unclassified_definers');
  const anonymousExecution = report.checks.find((check) => check.check_id === 'rpc.security.unclassified_anon_execution');

  assert.equal(report.checks.find((check) => check.check_id === 'rpc.security.get_my_platform_staff_role()').status, 'NOT_CHECKED');
  assert.equal(inventory.status, 'NOT_CHECKED');
  assert.match(inventory.evidence_summary, /functions=1 \(PostgREST RPC candidates\), procedures=0/);
  assert.equal(anonymousExecution.status, 'WARNING');
  assert.match(anonymousExecution.evidence_summary, /functions=1; procedures=0/);
});

test('unclassified SECURITY DEFINER functions and PostgreSQL procedures are both inventoried', async (t) => {
  const db = await createDb(t, `
create function public.extra_unclassified_definer()
returns text
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$ select 'unclassified'::text $$;
revoke all on function public.extra_unclassified_definer() from public, anon, authenticated, service_role;
grant execute on function public.extra_unclassified_definer() to anon;

create procedure public.extra_unclassified_definer_procedure()
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$ begin null; end $$;
revoke all on procedure public.extra_unclassified_definer_procedure() from public, anon, authenticated, service_role;
grant execute on procedure public.extra_unclassified_definer_procedure() to anon;
`);
  const report = await runAsOwner(db);
  const inventory = report.checks.find((check) => check.check_id === 'rpc.security.unclassified_definers');
  const anonymousExecution = report.checks.find((check) => check.check_id === 'rpc.security.unclassified_anon_execution');

  assert.equal(inventory.status, 'NOT_CHECKED');
  assert.match(inventory.evidence_summary, /functions=1 \(PostgREST RPC candidates\), procedures=1 \(PostgreSQL CALL routines, not assumed to be PostgREST RPC\)/);
  const routineInventory = inventory.evidence_summary
    .split('per-routine effective EXECUTE ACLs=')[1]
    .replace(/\.$/, '');
  const routines = JSON.parse(routineInventory);
  assert.equal(routines.length, 2);
  assert.deepEqual(
    routines.map((routine) => [routine.signature, routine.routine_type, routine.execute.anon]),
    [
      ['public.extra_unclassified_definer()', 'FUNCTION (PostgREST RPC candidate)', true],
      ['public.extra_unclassified_definer_procedure()', 'PROCEDURE (PostgreSQL CALL; not assumed to be PostgREST RPC)', true],
    ],
  );
  assert.ok(routines.every((routine) => routine.execute.authenticated === false));
  assert.ok(routines.every((routine) => routine.execute.service_role === false));
  assert.equal(anonymousExecution.status, 'WARNING');
  assert.match(anonymousExecution.evidence_summary, /functions=1; procedures=1/);
});

test('function ACL contracts vary by RPC and unknown grants remain not checked', async (t) => {
  const db = await createDb(t, `
create function public.is_public_artwork_derivative(text)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$ select false $$;
revoke all on function public.is_public_artwork_derivative(text) from public, anon, authenticated, service_role;
grant execute on function public.is_public_artwork_derivative(text) to authenticated;

create function public.simulate_commission_payment_success(uuid)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$ select true $$;
revoke all on function public.simulate_commission_payment_success(uuid) from public, anon, authenticated, service_role;
grant execute on function public.simulate_commission_payment_success(uuid) to service_role;

create function public.list_public_artist_artworks(uuid)
returns boolean
language sql
security definer
set search_path = public
as $$ select true $$;
revoke all on function public.list_public_artist_artworks(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_public_artist_artworks(uuid) to authenticated;
`);
  const report = await runAsOwner(db);
  const publicArtworkAcl = report.checks.find((check) => check.check_id === 'rpc.security.is_public_artwork_derivative(text)');
  const paymentSuccessAcl = report.checks.find((check) => check.check_id === 'rpc.security.simulate_commission_payment_success(uuid)');
  const portfolioRpc = report.checks.find((check) => check.check_id === 'rpc.security.list_public_artist_artworks(uuid)');
  const propertyStatus = (check, name) => check.property_results.find((property) => property.property === name).status;

  assert.equal(propertyStatus(publicArtworkAcl, 'anon EXECUTE'), 'PASS');
  assert.equal(propertyStatus(publicArtworkAcl, 'authenticated EXECUTE'), 'PASS');
  assert.equal(propertyStatus(publicArtworkAcl, 'service_role EXECUTE'), 'NOT_CHECKED');
  assert.equal(publicArtworkAcl.status, 'NOT_CHECKED');
  assert.equal(propertyStatus(paymentSuccessAcl, 'anon EXECUTE'), 'PASS');
  assert.equal(propertyStatus(paymentSuccessAcl, 'authenticated EXECUTE'), 'PASS');
  assert.equal(propertyStatus(paymentSuccessAcl, 'service_role EXECUTE'), 'PASS');
  assert.equal(paymentSuccessAcl.status, 'NOT_CHECKED');
  assert.equal(propertyStatus(portfolioRpc, 'search_path'), 'WARNING');
  assert.equal(portfolioRpc.status, 'WARNING');
});

test('textual guard tokens are not accepted as proof and fixed search paths are verified', async (t) => {
  const db = await createDb(t, `
create function public.list_platform_staff()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $body$
declare
  unused_guard boolean := false;
begin
  -- The guard token in this comment is not enforced.
  if false then
    perform public.is_current_user_platform_owner();
  end if;
  return '{}'::jsonb;
end;
$body$;
revoke all on function public.list_platform_staff() from public, anon, authenticated, service_role;
grant execute on function public.list_platform_staff() to authenticated;

create function public.approve_artist_verification(uuid)
returns boolean
language sql
security definer
set search_path = public
as $$ select true $$;
revoke all on function public.approve_artist_verification(uuid) from public, anon, authenticated, service_role;
grant execute on function public.approve_artist_verification(uuid) to authenticated;

create function public.can_read_final_delivery_object(text)
returns boolean
language sql
security definer
as $$ select true $$;
revoke all on function public.can_read_final_delivery_object(text) from public, anon, authenticated, service_role;
grant execute on function public.can_read_final_delivery_object(text) to authenticated;
`);
  const report = await runAsOwner(db);
  const staffRpc = report.checks.find((check) => check.check_id === 'rpc.security.list_platform_staff()');
  const staffGuard = report.checks.find((check) => check.check_id === 'rpc.guard_review.list_platform_staff()');
  const wrongPath = report.checks.find((check) => check.check_id === 'rpc.security.approve_artist_verification(uuid)');
  const missingPath = report.checks.find((check) => check.check_id === 'rpc.security.can_read_final_delivery_object(text)');
  const propertyStatus = (check, name) => check.property_results.find((property) => property.property === name).status;

  assert.equal(staffGuard.status, 'NOT_CHECKED');
  assert.equal(propertyStatus(staffRpc, 'Authorization guard control flow'), 'NOT_CHECKED');
  assert.equal(staffRpc.status, 'NOT_CHECKED');
  assert.equal(propertyStatus(wrongPath, 'search_path'), 'FAIL');
  assert.equal(wrongPath.status, 'FAIL');
  assert.equal(propertyStatus(missingPath, 'search_path'), 'FAIL');
  assert.equal(missingPath.status, 'FAIL');
});

test('unexpected sensitive table and column privileges are detected dynamically', async (t) => {
  const db = await createDb(t, `
create table public.account_lifecycle (user_id uuid primary key);
grant all on public.account_lifecycle to service_role;

create table public.account_deletion_requests (
  id uuid primary key,
  user_id uuid,
  status text,
  requested_at timestamptz,
  reviewed_at timestamptz,
  completed_at timestamptz,
  secret_token text
);
grant all on public.account_deletion_requests to service_role;
grant select (status, requested_at, reviewed_at, completed_at)
  on public.account_deletion_requests to authenticated;

create table public.account_deletion_request_reviews (
  id uuid primary key,
  request_id uuid,
  action text,
  created_at timestamptz
);
grant all on public.account_deletion_request_reviews to service_role;

create table public.content_reports (
  id uuid primary key,
  target_type text,
  category text,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  reporter_id uuid,
  target_id uuid,
  target_owner_id uuid,
  target_label text,
  details text,
  new_sensitive_column text
);
grant all on public.content_reports to service_role;
grant select (id, target_type, category, status, created_at, updated_at)
  on public.content_reports to authenticated;

create table public.content_report_reviews (
  id uuid primary key,
  report_id uuid,
  action text,
  created_at timestamptz
);
grant all on public.content_report_reviews to service_role;
`);
  const baseline = await runAsOwner(db);
  assert.equal(baseline.checks.find((check) => check.check_id === 'database.sensitive_acl.account_deletion_requests.authenticated').status, 'PASS');
  assert.equal(baseline.checks.find((check) => check.check_id === 'database.sensitive_acl.content_reports.authenticated').status, 'PASS');

  await db.exec(`
grant select (secret_token), insert (secret_token), update (secret_token), references (secret_token)
  on public.account_deletion_requests to authenticated;
grant select (new_sensitive_column), insert (details), update (status), references (reporter_id)
  on public.content_reports to authenticated;
grant select (status) on public.platform_staff_memberships to anon;
grant update (status) on public.platform_staff_memberships to authenticated;
grant references (user_id) on public.platform_staff_memberships to service_role;
grant truncate, references, trigger on public.platform_staff_audit to service_role;
`);
  const report = await runAsOwner(db);
  const accountRequestAcl = report.checks.find((check) => check.check_id === 'database.sensitive_acl.account_deletion_requests.authenticated');
  const reportsAcl = report.checks.find((check) => check.check_id === 'database.sensitive_acl.content_reports.authenticated');

  assert.equal(accountRequestAcl.status, 'FAIL');
  assert.equal(reportsAcl.status, 'FAIL');
  assert.equal(report.checks.find((check) => check.check_id === 'database.sensitive_acl.platform_staff_memberships.anon').status, 'FAIL');
  assert.equal(report.checks.find((check) => check.check_id === 'database.sensitive_acl.platform_staff_memberships.authenticated').status, 'FAIL');
  assert.equal(report.checks.find((check) => check.check_id === 'database.sensitive_acl.platform_staff_memberships.service_role').status, 'FAIL');
  assert.equal(report.checks.find((check) => check.check_id === 'database.staff_direct_access.platform_staff_audit').status, 'FAIL');
});

test('unexpected anonymous EXECUTE grants are reported without changing the grants', async (t) => {
  const db = await createDb(t, '', `
grant execute on function public.is_current_user_platform_owner() to anon;
`);
  const report = await runAsOwner(db);
  const ownerAcl = report.checks.find((check) => check.check_id === 'rpc.security.is_current_user_platform_owner()');
  const anonProperty = ownerAcl.property_results.find((property) => property.property === 'anon EXECUTE');

  assert.equal(ownerAcl.status, 'FAIL');
  assert.equal(ownerAcl.severity, 'CRITICAL');
  assert.equal(anonProperty.status, 'FAIL');
  assert.equal(anonProperty.actual, true);
});
