import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrationSql = await readFile(
  new URL('../supabase/migrations/20261128160001_reports_moderation.sql', import.meta.url),
  'utf8',
);
const adminHelperMigrationSql = await readFile(
  new URL('../supabase/migrations/20261128134921_admin_current_user_helper.sql', import.meta.url),
  'utf8',
);

const ids = {
  reporter: '20000000-0000-4000-8000-000000000001',
  otherClient: '20000000-0000-4000-8000-000000000002',
  blockedReporter: '20000000-0000-4000-8000-000000000004',
  profileTarget: '10000000-0000-4000-8000-000000000001',
  artworkOwner: '10000000-0000-4000-8000-000000000002',
  postOwner: '20000000-0000-4000-8000-000000000003',
  admin: '30000000-0000-4000-8000-000000000001',
  artwork: '40000000-0000-4000-8000-000000000001',
  commissionPost: '50000000-0000-4000-8000-000000000001',
  commission: '60000000-0000-4000-8000-000000000001',
};

const fixtureSql = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
grant usage on schema auth to authenticated, service_role;
create table auth.users (id uuid primary key);
create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to authenticated, service_role;

create table public.profiles (
  id uuid primary key references auth.users(id),
  name text not null,
  username text not null,
  role text not null,
  is_admin boolean not null default false
);
create table public.artworks (
  id uuid primary key,
  owner_id uuid not null,
  title text,
  status text not null,
  protected_storage_path text,
  visibility text
);
create table public.commission_posts (
  id uuid primary key,
  client_id uuid not null,
  title text,
  status text not null
);
create table public.commissions (
  id uuid primary key,
  client_id uuid not null,
  artist_id uuid not null,
  order_ref text not null,
  title text not null
);

create function public.is_my_account_writable()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select auth.uid() is not null
    and auth.uid() <> '${ids.blockedReporter}'::uuid
$$;
insert into auth.users (id) values
  ('${ids.reporter}'),
  ('${ids.otherClient}'),
  ('${ids.blockedReporter}'),
  ('${ids.profileTarget}'),
  ('${ids.artworkOwner}'),
  ('${ids.postOwner}'),
  ('${ids.admin}');
insert into public.profiles (id, name, username, role, is_admin) values
  ('${ids.reporter}', 'Reporting Client', 'reporter', 'client', false),
  ('${ids.otherClient}', 'Other Client', 'other-client', 'client', false),
  ('${ids.blockedReporter}', 'Blocked Client', 'blocked-client', 'client', false),
  ('${ids.profileTarget}', 'Profile Target', 'profile-target', 'artist', false),
  ('${ids.artworkOwner}', 'Artwork Owner', 'artwork-owner', 'artist', false),
  ('${ids.postOwner}', 'Post Owner', 'post-owner', 'client', false),
  ('${ids.admin}', 'Moderator', 'moderator', 'client', true);
insert into public.artworks (id, owner_id, title, status, protected_storage_path, visibility)
values ('${ids.artwork}', '${ids.artworkOwner}', 'Public artwork', 'ready', 'artwork/path', 'portfolio');
insert into public.commission_posts (id, client_id, title, status)
values ('${ids.commissionPost}', '${ids.postOwner}', 'Open post', 'OPEN');
insert into public.commissions (id, client_id, artist_id, order_ref, title)
values ('${ids.commission}', '${ids.reporter}', '${ids.artworkOwner}', 'ORDER-1', 'Active commission');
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

function asJson(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

async function prepareDatabase(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(fixtureSql);
  await db.exec(adminHelperMigrationSql);
  await db.exec(migrationSql);
  return db;
}

test('report migration supports each target and preserves reporter/admin authorization', async (t) => {
  const db = await prepareDatabase(t);

  const helperMetadata = await db.query(`
    select pg_get_userbyid(proowner) as owner, prosecdef, proconfig
    from pg_proc
    where oid = 'public.is_current_user_admin()'::regprocedure
  `);
  assert.equal(helperMetadata.rows[0].owner, 'postgres');
  assert.equal(helperMetadata.rows[0].prosecdef, true);
  assert.match(String(helperMetadata.rows[0].proconfig), /search_path=pg_catalog, public, pg_temp/i);

  const helperPrivileges = await db.query(`
    select
      has_function_privilege('authenticated', 'public.is_current_user_admin()', 'EXECUTE') as authenticated,
      has_function_privilege('anon', 'public.is_current_user_admin()', 'EXECUTE') as anonymous,
      has_function_privilege('service_role', 'public.is_current_user_admin()', 'EXECUTE') as service_role
  `);
  assert.equal(helperPrivileges.rows[0].authenticated, true);
  assert.equal(helperPrivileges.rows[0].anonymous, false);
  assert.equal(helperPrivileges.rows[0].service_role, false);

  const reportRpcSecurity = await db.query(`
    select
      pg_get_userbyid(proc.proowner) as owner,
      proc.prosecdef as security_definer,
      proc.proconfig as search_path,
      has_function_privilege('authenticated', proc.oid, 'EXECUTE') as authenticated,
      has_function_privilege('anon', proc.oid, 'EXECUTE') as anonymous,
      has_function_privilege('service_role', proc.oid, 'EXECUTE') as service_role
    from (values
      ('public.submit_content_report(text, uuid, text, text)'::regprocedure),
      ('public.list_content_reports_for_admin(text, text)'::regprocedure),
      ('public.get_content_report_detail(uuid)'::regprocedure),
      ('public.review_content_report(uuid, text, text)'::regprocedure)
    ) as required(signature)
    join pg_proc as proc on proc.oid = required.signature::oid
    order by proc.proname
  `);
  assert.equal(reportRpcSecurity.rows.length, 4);
  for (const rpc of reportRpcSecurity.rows) {
    assert.equal(rpc.owner, 'postgres');
    assert.equal(rpc.security_definer, true);
    assert.match(String(rpc.search_path), /search_path=pg_catalog, public, auth, pg_temp/i);
    assert.equal(rpc.authenticated, true);
    assert.equal(rpc.anonymous, false);
    assert.equal(rpc.service_role, false);
  }

  const reporterAdminCheck = await asUser(
    db,
    ids.reporter,
    'select public.is_current_user_admin() as is_admin',
  );
  assert.equal(reporterAdminCheck.rows[0].is_admin, false);
  const adminCheck = await asUser(
    db,
    ids.admin,
    'select public.is_current_user_admin() as is_admin',
  );
  assert.equal(adminCheck.rows[0].is_admin, true);

  const targets = [
    ['PROFILE', ids.profileTarget, 'OTHER', 'Profile concern'],
    ['ARTWORK', ids.artwork, 'COPYRIGHT', 'Artwork concern'],
    ['COMMISSION_POST', ids.commissionPost, 'SPAM', 'Post concern'],
    ['COMMISSION', ids.commission, 'SCAM', 'Commission concern'],
  ];
  const receipts = [];
  for (const [type, targetId, category, details] of targets) {
    const result = await asUser(
      db,
      ids.reporter,
      'select public.submit_content_report($1::text, $2::uuid, $3::text, $4::text) as receipt',
      [type, targetId, category, details],
    );
    const receipt = asJson(result.rows[0].receipt);
    assert.match(receipt.id, /^[0-9a-f-]{36}$/i);
    assert.equal(receipt.status, 'OPEN');
    assert.equal(typeof receipt.created_at, 'string');
    receipts.push(receipt);
  }

  await assert.rejects(
    asUser(
      db,
      ids.reporter,
      'select public.submit_content_report($1::text, $2::uuid, $3::text, null)',
      ['PROFILE', ids.profileTarget, 'OTHER'],
    ),
    /already have an open report/i,
  );

  const reports = await db.query(`
    select target_type, target_owner_id, category, details
    from public.content_reports
    order by target_type
  `);
  assert.deepEqual(reports.rows.map((row) => row.target_type), [
    'ARTWORK',
    'COMMISSION',
    'COMMISSION_POST',
    'PROFILE',
  ]);
  const ownersByType = Object.fromEntries(reports.rows.map((row) => [row.target_type, row.target_owner_id]));
  assert.equal(ownersByType.PROFILE, ids.profileTarget);
  assert.equal(ownersByType.ARTWORK, ids.artworkOwner);
  assert.equal(ownersByType.COMMISSION_POST, ids.postOwner);
  assert.equal(ownersByType.COMMISSION, ids.artworkOwner);

  const reporterStatuses = await asUser(
    db,
    ids.reporter,
    'select id, target_type, category, status, created_at, updated_at from public.content_reports',
  );
  assert.equal(reporterStatuses.rows.length, 4);
  const otherStatuses = await asUser(
    db,
    ids.otherClient,
    'select id, target_type, category, status, created_at, updated_at from public.content_reports',
  );
  assert.equal(otherStatuses.rows.length, 0);
  await assert.rejects(
    asUser(db, ids.reporter, 'select details from public.content_reports'),
    /permission denied/i,
  );
  await assert.rejects(
    asUser(db, ids.reporter, 'select * from public.content_report_reviews'),
    /permission denied/i,
  );

  await assert.rejects(
    asUser(
      db,
      ids.reporter,
      'select * from public.list_content_reports_for_admin(null, null)',
    ),
    /admin access required/i,
  );
  await assert.rejects(
    asUser(
      db,
      ids.reporter,
      'select public.get_content_report_detail($1::uuid)',
      [receipts[0].id],
    ),
    /admin access required/i,
  );
  await assert.rejects(
    asUser(
      db,
      ids.reporter,
      `select public.review_content_report($1::uuid, 'IN_REVIEW', null)`,
      [receipts[0].id],
    ),
    /admin access required/i,
  );
  const adminQueue = await asUser(
    db,
    ids.admin,
    'select * from public.list_content_reports_for_admin(null, null)',
  );
  assert.equal(adminQueue.rows.length, 4);

  const firstReportId = receipts[0].id;
  const inReview = await asUser(
    db,
    ids.admin,
    `select public.review_content_report($1::uuid, 'IN_REVIEW', null) as result`,
    [firstReportId],
  );
  assert.equal(asJson(inReview.rows[0].result).status, 'IN_REVIEW');
  const resolved = await asUser(
    db,
    ids.admin,
    `select public.review_content_report($1::uuid, 'RESOLVED', 'Reviewed locally') as result`,
    [firstReportId],
  );
  assert.equal(asJson(resolved.rows[0].result).status, 'RESOLVED');
  const detail = await asUser(
    db,
    ids.admin,
    'select public.get_content_report_detail($1::uuid) as detail',
    [firstReportId],
  );
  const reportDetail = asJson(detail.rows[0].detail);
  assert.deepEqual(reportDetail.review_history.map((review) => review.action), ['IN_REVIEW', 'RESOLVED']);
  assert.deepEqual(
    reportDetail.review_history.map((review) => review.reason),
    [null, 'Reviewed locally'],
  );
  await assert.rejects(
    asUser(
      db,
      ids.admin,
      `select public.review_content_report($1::uuid, 'DISMISSED', 'No further action')`,
      [firstReportId],
    ),
    /only reports under review can be resolved or dismissed/i,
  );
});

test('report migration rejects missing profile columns before creating report objects', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(fixtureSql);
  await db.exec(adminHelperMigrationSql);
  await db.exec('alter table public.profiles drop column username');
  await assert.rejects(db.exec(migrationSql), /Reports require public\.profiles\.username column/i);
});

test('submission rejects invalid targets and blocked accounts, and enforces the rolling rate limit', async (t) => {
  const db = await prepareDatabase(t);
  const submit = (userId, targetType, targetId, category = 'OTHER', details = 'Local test') =>
    asUser(
      db,
      userId,
      'select public.submit_content_report($1::text, $2::uuid, $3::text, $4::text)',
      [targetType, targetId, category, details],
    );

  await assert.rejects(
    db.query(
      'select public.submit_content_report($1::text, $2::uuid, $3::text, $4::text)',
      ['PROFILE', ids.profileTarget, 'OTHER', 'Unauthenticated'],
    ),
    /not authenticated/i,
  );
  await assert.rejects(submit(ids.reporter, 'UNKNOWN', ids.profileTarget), /invalid report target type/i);
  await assert.rejects(
    submit(ids.reporter, 'PROFILE', '70000000-0000-4000-8000-000000000001'),
    /reportable content was not found or is unavailable/i,
  );
  await assert.rejects(
    submit(ids.reporter, 'PROFILE', ids.reporter),
    /cannot report your own content or profile/i,
  );

  await db.exec(`
    insert into public.artworks (id, owner_id, title, status, protected_storage_path, visibility)
    values ('40000000-0000-4000-8000-000000000002', '${ids.artworkOwner}',
      'Unpublished artwork', 'processing', 'artwork/processing', 'portfolio');
    insert into public.commission_posts (id, client_id, title, status)
    values ('50000000-0000-4000-8000-000000000002', '${ids.postOwner}', 'Closed post', 'CLOSED');
  `);
  await assert.rejects(
    submit(ids.reporter, 'ARTWORK', '40000000-0000-4000-8000-000000000002'),
    /reportable content was not found or is unavailable/i,
  );
  await assert.rejects(
    submit(ids.reporter, 'COMMISSION_POST', '50000000-0000-4000-8000-000000000002'),
    /reportable content was not found or is unavailable/i,
  );
  await assert.rejects(
    submit(ids.otherClient, 'COMMISSION', ids.commission),
    /reportable content was not found or is unavailable/i,
  );
  await assert.rejects(
    submit(ids.blockedReporter, 'PROFILE', ids.profileTarget),
    /account cannot submit reports right now/i,
  );
  await assert.rejects(
    submit(ids.reporter, 'PROFILE', ids.profileTarget, 'NOT_A_CATEGORY'),
    /select a valid report category/i,
  );
  await assert.rejects(
    submit(ids.reporter, 'PROFILE', ids.profileTarget, 'OTHER', 'x'.repeat(2001)),
    /report details must be 2000 characters or fewer/i,
  );

  const rateLimitTargetIds = Array.from({ length: 11 }, (_, index) =>
    `70000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`);
  for (const [index, targetId] of rateLimitTargetIds.entries()) {
    await db.query('insert into auth.users (id) values ($1::uuid)', [targetId]);
    await db.query(
      `insert into public.profiles (id, name, username, role, is_admin)
       values ($1::uuid, $2, $3, 'artist', false)`,
      [targetId, `Rate target ${index + 1}`, `rate-target-${index + 1}`],
    );
  }
  for (const targetId of rateLimitTargetIds.slice(0, 10)) {
    await submit(ids.reporter, 'PROFILE', targetId);
  }
  await assert.rejects(
    submit(ids.reporter, 'PROFILE', rateLimitTargetIds[10]),
    /report limit reached/i,
  );
  const savedReports = await db.query(
    'select count(*)::integer as count from public.content_reports',
  );
  assert.equal(savedReports.rows[0].count, 10);
});
