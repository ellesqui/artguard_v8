import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const migrationsUrl = new URL('../supabase/migrations/', import.meta.url);
const migrationNames = (await readdir(migrationsUrl)).filter((name) => name.endsWith('.sql'));
const quarantineUrl = new URL('../supabase/unapplied-migrations/', import.meta.url);
const quarantineNames = (await readdir(quarantineUrl)).filter((name) => name.endsWith('.sql'));
const usernameMigrationName = '20261125143117_handle_new_user_username_collision_guard.sql';
const usernameMigrationSql = await readFile(new URL(`../supabase/unapplied-migrations/${usernameMigrationName}`, import.meta.url));
const grantMigration = await readFile(
  new URL('../supabase/migrations/20261128084302_profile_cover_column_update_grant.sql', import.meta.url),
  'utf8',
);
const deploymentGuide = await readFile(new URL('../SUPABASE-SETUP.md', import.meta.url), 'utf8');

test('local migration versions are unique and the Report migrations match Original history order', () => {
  const versions = migrationNames.map((name) => {
    const match = name.match(/^(\d{14})_(.+)\.sql$/);
    assert.ok(match, `Invalid timestamped migration filename: ${name}`);
    return match[1];
  });
  assert.equal(new Set(versions).size, versions.length, 'Duplicate migration version prefix');
  assert.ok(!migrationNames.some((name) => name.startsWith('20261128150429_')), 'Superseded staff migration version must be absent');

  for (const name of [
    '20261128011113_guard_account_write_modern_jwt_claim.sql',
    '20261128083037_profile_cover_storage.sql',
    '20261128084302_profile_cover_column_update_grant.sql',
    '20261128143712_admin_current_user_helper.sql',
    '20261128143754_reports_moderation.sql',
    '20261128154330_platform_staff_authorization.sql',
    '20261129000113_staff_and_account_deletion_owner_rpc_fixes.sql',
  ]) {
    assert.ok(migrationNames.includes(name), `Missing expected local migration: ${name}`);
  }
  assert.ok(!migrationNames.includes(usernameMigrationName), 'Unresolved migration must not be discoverable in the active migration directory');
  assert.ok(quarantineNames.includes(usernameMigrationName), 'Unresolved migration must remain quarantined');

  const reportVersion = '20261128143754';
  const helperVersion = '20261128143712';
  const staffVersion = '20261128154330';
  const staffFixVersion = '20261129000113';
  for (const confirmedVersion of ['20261128011113', '20261128083037', '20261128084302']) {
    assert.ok(helperVersion > confirmedVersion, `Admin helper precedes ${confirmedVersion}`);
  }
  assert.ok(reportVersion > helperVersion, 'Report candidate must follow the Admin helper');
  assert.ok(staffVersion > reportVersion, 'Platform staff migration must follow the recorded Report migration');
  assert.ok(staffFixVersion > staffVersion, 'Staff and account-deletion RPC corrections must follow platform staff authorization');
});

test('applied migration order is preserved and username collision stays quarantined', () => {
  const checklistStart = deploymentGuide.indexOf('### Reports migration history and verification');
  assert.notEqual(checklistStart, -1, 'Report migration history section is missing');
  const checklist = deploymentGuide.slice(checklistStart);
  const helperFile = 'supabase/migrations/20261128143712_admin_current_user_helper.sql';
  const reportFile = 'supabase/migrations/20261128143754_reports_moderation.sql';
  const staffFile = 'supabase/migrations/20261128154330_platform_staff_authorization.sql';
  const usernameFile = `supabase/unapplied-migrations/${usernameMigrationName}`;
  assert.ok(checklist.indexOf(helperFile) < checklist.indexOf(reportFile));
  assert.match(checklist, /applied and recorded in Original/i);
  assert.match(checklist, /username-collision migration[\s\S]*quarantined[\s\S]*excluded/i);
  assert.doesNotMatch(checklist, /supabase migration repair/i);
  assert.ok(quarantineNames.includes(usernameMigrationName), 'Keep the unverified migration present and quarantined');
  assert.equal(
    createHash('sha256').update(usernameMigrationSql).digest('hex').toUpperCase(),
    '3DF4AA5BAB70A1B4505A328E674DA5AE13AB16787C49729D1284C555BA7EE6CE',
    'Quarantining must preserve the unresolved migration byte-for-byte',
  );
  assert.match(checklist, new RegExp(usernameFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const staffGuideStart = deploymentGuide.indexOf('## Founder-led platform staff authorization');
  assert.notEqual(staffGuideStart, -1, 'Founder-led staff migration guidance is missing');
  const staffGuide = deploymentGuide.slice(staffGuideStart);
  assert.ok(staffGuide.includes(staffFile));
  assert.match(staffGuide, /applied and recorded Original migration[\s\S]*20261128154330/i);
  assert.match(staffGuide, /collision_guard\.sql[\s\S]*quarantined[\s\S]*excluded/i);
  assert.doesNotMatch(checklist, /20261128150429/);
  assert.match(checklist, /20261129000113_staff_and_account_deletion_owner_rpc_fixes\.sql/);
  assert.match(checklist, /has \*\*not\*\* been applied/i);
});

test('profile cover column-grant migration contains only the previously applied narrow grant', () => {
  const normalizedGrantMigration = grantMigration.replace(/\r\n/g, '\n').trim();
  assert.equal(
    normalizedGrantMigration,
    `GRANT UPDATE (cover_image_path)
ON TABLE public.profiles
TO authenticated;

NOTIFY pgrst, 'reload schema';`,
  );
  assert.doesNotMatch(grantMigration, /grant\s+update\s+on\s+table\s+public\.profiles/i);
});
