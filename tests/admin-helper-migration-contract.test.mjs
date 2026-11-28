import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const migrationDirectory = new URL('../supabase/migrations/', import.meta.url);
const helperMigration = await readFile(
  new URL('../supabase/migrations/20261128134921_admin_current_user_helper.sql', import.meta.url),
  'utf8',
);
const canonicalSql = await readFile(
  new URL('../supabase/profile-access-expand.sql', import.meta.url),
  'utf8',
);
const reportMigration = await readFile(
  new URL('../supabase/migrations/20261128160001_reports_moderation.sql', import.meta.url),
  'utf8',
);

function adminHelperBody(sql) {
  const functionStart = sql.search(/create (?:or replace )?function public\.is_current_user_admin\(\)/i);
  assert.notEqual(functionStart, -1, 'Admin helper definition is missing');
  const functionEnd = sql.indexOf('$$;', functionStart);
  assert.notEqual(functionEnd, -1, 'Admin helper body is unterminated');
  const functionSql = sql.slice(functionStart, functionEnd + 3);
  const body = functionSql.match(/as \$\$([\s\S]*?)\$\$;/i);
  assert.ok(body, 'Admin helper SQL body is missing');
  return body[1].replace(/\s+/g, ' ').trim().toLowerCase();
}

test('Admin helper migration preserves the canonical database-backed predicate', () => {
  assert.equal(adminHelperBody(helperMigration), adminHelperBody(canonicalSql));
  assert.match(helperMigration, /p\.id\s*=\s*auth\.uid\(\)/i);
  assert.match(helperMigration, /p\.is_admin\s+is true/i);
  assert.doesNotMatch(helperMigration, /raw_user_meta_data|user_metadata|app_metadata/i);
});

test('Admin helper migration fails closed and pins SECURITY DEFINER ownership and search_path', () => {
  assert.match(helperMigration, /to_regclass\('public\.profiles'\)\s+is null/i);
  assert.match(helperMigration, /column_name\s*=\s*'is_admin'[\s\S]*data_type\s*=\s*'boolean'/i);
  assert.match(helperMigration, /to_regprocedure\('auth\.uid\(\)'\)\s+is null/i);
  assert.match(helperMigration, /to_regprocedure\('public\.is_current_user_admin\(\)'\)\s+is not null/i);
  assert.match(helperMigration, /language sql\s+stable\s+security definer\s+set search_path = pg_catalog, public, pg_temp/i);
  assert.match(helperMigration, /alter function public\.is_current_user_admin\(\) owner to postgres/i);
});

test('Admin helper grants authenticated callers only and satisfies Report preflight in order', async () => {
  assert.match(helperMigration, /revoke all on function public\.is_current_user_admin\(\)\s+from public, anon, authenticated, service_role/i);
  assert.match(helperMigration, /grant execute on function public\.is_current_user_admin\(\)\s+to authenticated/i);
  assert.doesNotMatch(helperMigration, /grant execute on function public\.is_current_user_admin\(\)\s+to (?:public|anon|service_role)/i);
  assert.match(reportMigration, /to_regprocedure\('public\.is_current_user_admin\(\)'\)\s+is null/i);

  const migrationNames = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql'));
  const versions = migrationNames.map((name) => {
    const match = name.match(/^(\d{14})_/);
    assert.ok(match, `Invalid timestamped migration filename: ${name}`);
    return match[1];
  });
  assert.equal(new Set(versions).size, versions.length, 'Duplicate migration version prefix');
  const sortedNames = [...migrationNames].sort();
  const confirmedMaximumIndex = sortedNames.indexOf('20261128084302_profile_cover_column_update_grant.sql');
  const helperIndex = sortedNames.indexOf('20261128134921_admin_current_user_helper.sql');
  const reportIndex = sortedNames.indexOf('20261128160001_reports_moderation.sql');
  assert.ok(confirmedMaximumIndex >= 0);
  assert.ok(confirmedMaximumIndex < helperIndex);
  assert.ok(helperIndex < reportIndex);
});
