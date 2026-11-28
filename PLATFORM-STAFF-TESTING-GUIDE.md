# Platform Staff Authorization — Post-Deployment Testing Guide

Original has successfully applied and recorded
`20261128154330` (`platform_staff_authorization`). This guide covers read-only
migration-history verification and safe manual checks after that deployment.
Do not access Staging or reapply, repair, or redeploy the migration.

The local follow-up
`supabase/migrations/20261129000113_staff_and_account_deletion_owner_rpc_fixes.sql`
is not applied. It also creates the absent account-deletion review table and
Owner-only RPCs on first installation. Do not include it in production
execution until separately reviewed and approved; do not apply the standalone
`supabase/account-deletion-admin-review.sql` file to Original.

## Safety and preparation

- Confirm in the approved project that
  `20261128143712_admin_current_user_helper`,
  `20261128143754_reports_moderation`, and
  `20261128154330_platform_staff_authorization` are applied and recorded in
  that order.
- Review the local copy
  `supabase/migrations/20261128154330_platform_staff_authorization.sql` only
  for reconciliation; do not apply it again. The migration has no automatic
  rollback; do not drop its tables or restore boolean-only admin authorization.
- Use only the confirmed Founder account `jewelherrera0217@gmail.com` for
  Owner-only checks. Its marketplace profile role must remain `artist`.
- Do not clear or modify profile flags or membership records as part of testing.
- Do not create test users, reports, moderation events, or audit rows. Do not
  submit reports against real users or content for testing.
- Do not use `supabase db push`, `--include-all`, a bulk pending-migration
  operation, `supabase migration repair`, or any command that reapplies or
  alters migration history.

## Migration-history verification

Use an approved read-only console to verify the recorded versions before
running browser checks. If any expected version is missing or out of order,
stop and contact the release owner; do not apply or repair migrations.

The unresolved username-collision migration is located at
`supabase/unapplied-migrations/20261125143117_handle_new_user_username_collision_guard.sql`.
It must remain unchanged, quarantined, and excluded from deployment.

## Read-only database checks

Run these checks using an approved database console after the migration. They
inspect metadata only and do not read user content or change data.

```sql
select version
from supabase_migrations.schema_migrations
where version in ('20261128143712', '20261128143754', '20261128154330')
order by version;
```

Expected: all three versions appear, in order, as
`20261128143712_admin_current_user_helper`,
`20261128143754_reports_moderation`, and
`20261128154330_platform_staff_authorization`. The
`20261125143117` version must not be added as part of this rollout.

```sql
select
  p.oid::regprocedure as function_signature,
  pg_get_userbyid(p.proowner) as function_owner,
  p.proconfig as function_settings,
  p.proacl as function_acl
from pg_proc p
where p.oid in (
  'public.is_current_user_admin()'::regprocedure,
  'public.get_my_platform_staff_role()'::regprocedure,
  'public.list_platform_staff()'::regprocedure,
  'public.list_platform_staff_audit(uuid)'::regprocedure,
  'public.appoint_platform_staff(text,text,text)'::regprocedure,
  'public.revoke_platform_staff(uuid,text)'::regprocedure
)
order by p.oid::regprocedure::text;
```

Expected: privileged functions are owned by `postgres`, use a fixed safe
`search_path`, and their ACL does not grant `EXECUTE` to `PUBLIC` or `anon`.
The authenticated role has only the documented RPC execution grants.

```sql
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced,
  has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') as anon_access,
  has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE') as authenticated_access
from pg_class c
where c.oid in (
  to_regclass('public.platform_staff_memberships'),
  to_regclass('public.platform_staff_audit')
)
order by c.relname;
```

Expected: both staff tables have RLS enabled, and client roles have no direct
table privileges. Confirm the policies are present without broadening them:

```sql
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('platform_staff_memberships', 'platform_staff_audit')
order by tablename, policyname;
```

The migration creates one active Owner. Do not print or export email addresses,
membership details, audit reasons, or other personal data as part of routine
verification. The Founder can verify the staff list through the UI.

## Browser checks

Use separate browser profiles for existing, approved accounts. Do not sign in
as another person or share credentials.

### Founder / Owner session

1. Sign in as `jewelherrera0217@gmail.com`. Confirm marketplace navigation and
   profile still identify the account as an Artist.
2. Open **Settings → Staff Management**. The staff list and audit history
   should load. The Founder / Owner row should be clearly identified and have
   no revoke or demote control.
3. Confirm an unknown or unconfirmed email is rejected with a clear message.
   Do not create an account to exercise this check.
4. Do not appoint an account during routine validation. If appointment and
   revocation must be tested in Original, require separate written approval
   and use only a consenting, already-registered, confirmed account. Record
   that appointment and revocation are real, persistent, audited staff
   actions; revoke the test appointment through the Founder UI when approved.
   The append-only audit entries remain and must not be deleted.

### Admin / Moderator session

Use an existing staff member only if one is already approved. If no such
account exists, skip this section; do not create or promote a user for testing.

1. Verify the operational verification, report monitoring, and account
   deletion review pages remain available according to current policy.
2. Confirm **Staff Management** is absent from Settings and direct navigation
   to `/admin/staff` redirects away or shows an access-denied state.
3. Do not attempt privileged actions against real accounts merely to prove
   denial. The server-side RPC authorization is enforced independently of UI.

### Artist, Client, and anonymous sessions

1. With an existing Artist or Client account, confirm Staff Management is
   absent and direct `/admin/staff` navigation is denied.
2. Signed-out users must not see the staff navigation or staff data.
3. Do not use browser console or direct API calls to enumerate staff data.

## Protected verification previews

Only review a real pending verification and its actual submitted artwork when
that review is already authorized. Open a protected preview only when needed.
It should be signed on demand, available for no more than 60 seconds, and close
automatically at expiry or when dismissed. A revoked staff member must not be
able to request a new protected preview. Already-issued signed URLs are bearer
credentials and may remain usable until their short expiry; revocation does
not invalidate a URL already issued.

## Stop conditions and recovery

Stop and contact the release owner if the migration does not record exactly
once, the Founder is not the sole active Owner, the Founder profile marketplace
role changes, a legacy Admin preflight fails, staff pages are exposed to
non-Owners, a staff RPC/table ACL differs from the expected least-privilege
setup, or protected previews do not enforce the short expiry.

Do not delete staff or audit data to recover. Do not manually clear
`profiles.is_admin`, alter membership rows, edit migration history, or rerun
the migration. Preserve logs and use a separately reviewed forward migration
or repair plan approved by the database owner.
