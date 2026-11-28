import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const migrationsUrl = new URL('../supabase/migrations/', import.meta.url);
const migrationNames = (await readdir(migrationsUrl)).filter((name) => name.endsWith('.sql'));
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

  for (const name of [
    '20261128011113_guard_account_write_modern_jwt_claim.sql',
    '20261128083037_profile_cover_storage.sql',
    '20261128084302_profile_cover_column_update_grant.sql',
    '20261128143712_admin_current_user_helper.sql',
    '20261128143754_reports_moderation.sql',
    '20261125143117_handle_new_user_username_collision_guard.sql',
  ]) {
    assert.ok(migrationNames.includes(name), `Missing expected local migration: ${name}`);
  }

  const reportVersion = '20261128143754';
  const helperVersion = '20261128143712';
  for (const confirmedVersion of ['20261128011113', '20261128083037', '20261128084302']) {
    assert.ok(helperVersion > confirmedVersion, `Admin helper precedes ${confirmedVersion}`);
  }
  assert.ok(reportVersion > helperVersion, 'Report candidate must follow the Admin helper');
});

test('applied Report migrations are recorded in history and username collision stays unresolved', () => {
  const checklistStart = deploymentGuide.indexOf('### Reports migration history and verification');
  assert.notEqual(checklistStart, -1, 'Report migration history section is missing');
  const checklist = deploymentGuide.slice(checklistStart);
  const helperFile = 'supabase/migrations/20261128143712_admin_current_user_helper.sql';
  const reportFile = 'supabase/migrations/20261128143754_reports_moderation.sql';
  const usernameFile = '20261125143117_handle_new_user_username_collision_guard.sql';
  assert.ok(checklist.indexOf(helperFile) < checklist.indexOf(reportFile));
  assert.match(checklist, /applied and recorded in Original/i);
  assert.match(checklist, /username-collision migration[\s\S]*remains unresolved/i);
  assert.doesNotMatch(checklist, /supabase migration repair/i);
  assert.ok(migrationNames.includes(usernameFile), 'Keep the unverified migration present and unresolved');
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
