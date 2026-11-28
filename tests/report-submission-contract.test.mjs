import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildSubmitContentReportParameters,
  isContentReportSubmissionReceipt,
} from '../src/lib/contentReportContract.ts';

const reportSql = await readFile(new URL('../supabase/reports-moderation.sql', import.meta.url), 'utf8');
const migrationSql = await readFile(
  new URL('../supabase/migrations/20261128160001_reports_moderation.sql', import.meta.url),
  'utf8',
);
const dataService = await readFile(new URL('../src/lib/supabaseData.ts', import.meta.url), 'utf8');
const contractTypes = await readFile(new URL('../src/lib/contentReportContract.ts', import.meta.url), 'utf8');
const artistProfilePage = await readFile(new URL('../src/pages/ArtistProfilePage.tsx', import.meta.url), 'utf8');
const artworkDetailPage = await readFile(new URL('../src/pages/ArtworkDetailPage.tsx', import.meta.url), 'utf8');
const marketplacePage = await readFile(new URL('../src/pages/MarketplacePage.tsx', import.meta.url), 'utf8');
const commissionWorkspacePage = await readFile(new URL('../src/pages/CommissionWorkspacePage.tsx', import.meta.url), 'utf8');
const reportDialog = await readFile(new URL('../src/components/ReportSubmissionDialog.tsx', import.meta.url), 'utf8');

test('submission parameters match the RPC signature and preserve optional details', () => {
  assert.deepEqual(
    buildSubmitContentReportParameters('COMMISSION', 'commission-id', 'SCAM', 'Relevant details'),
    {
      p_target_type: 'COMMISSION',
      p_target_id: 'commission-id',
      p_category: 'SCAM',
      p_details: 'Relevant details',
    },
  );
  assert.deepEqual(
    buildSubmitContentReportParameters('PROFILE', 'profile-id', 'OTHER'),
    {
      p_target_type: 'PROFILE',
      p_target_id: 'profile-id',
      p_category: 'OTHER',
      p_details: null,
    },
  );
});

test('submission receipt validation requires the fields returned after insertion', () => {
  assert.equal(isContentReportSubmissionReceipt({
    id: 'report-id',
    status: 'OPEN',
    created_at: '2026-11-28T12:00:00Z',
  }), true);
  assert.equal(isContentReportSubmissionReceipt(null), false);
  assert.equal(isContentReportSubmissionReceipt({ status: 'OPEN', created_at: 'now' }), false);
  assert.equal(isContentReportSubmissionReceipt({ id: 'report-id', status: 'INVALID', created_at: 'now' }), false);
  assert.equal(isContentReportSubmissionReceipt({ id: 'report-id', status: 'OPEN', created_at: '' }), false);
});

test('migration and reference SQL agree on supported targets and saved-report receipt shape', () => {
  const reportTablesStart = 'create table if not exists public.content_reports';
  const reportFunctionStart = 'create or replace function public.submit_content_report(';
  const migrationFunctionEnd = '\nalter function public.submit_content_report';
  const grantsStart = 'revoke all on function public.submit_content_report';
  for (const sql of [migrationSql, reportSql]) {
    assert.notEqual(sql.indexOf(reportTablesStart), -1);
    assert.notEqual(sql.indexOf(reportFunctionStart), -1);
  }
  assert.notEqual(migrationSql.indexOf(migrationFunctionEnd), -1);
  assert.notEqual(reportSql.indexOf(grantsStart), -1);
  assert.equal(
    migrationSql.slice(migrationSql.indexOf(reportTablesStart), migrationSql.indexOf(reportFunctionStart)).trimEnd(),
    reportSql.slice(reportSql.indexOf(reportTablesStart), reportSql.indexOf(reportFunctionStart)).trimEnd(),
  );
  assert.equal(
    migrationSql.slice(migrationSql.indexOf(reportFunctionStart), migrationSql.indexOf(migrationFunctionEnd)).trimEnd(),
    reportSql.slice(reportSql.indexOf(reportFunctionStart), reportSql.indexOf(grantsStart)).trimEnd(),
  );
  assert.match(migrationSql, /Report objects already exist; inspect the schema/i);
  for (const target of ['PROFILE', 'ARTWORK', 'COMMISSION_POST', 'COMMISSION']) {
    assert.match(reportSql, new RegExp(`when '${target}' then`, 'i'));
  }
  assert.match(reportSql, /'id',\s*v_report\.id,[\s\S]*'status',\s*v_report\.status,[\s\S]*'created_at',\s*v_report\.created_at/i);
  for (const signature of [
    'submit_content_report(text, uuid, text, text)',
    'list_content_reports_for_admin(text, text)',
    'get_content_report_detail(uuid)',
    'review_content_report(uuid, text, text)',
  ]) {
    assert.match(migrationSql, new RegExp(`alter function public\\.${signature.replace(/[()]/g, '\\$&')} owner to postgres`, 'i'));
  }
});

test('migration requires existing authorization helpers and fails closed on duplicate report objects', () => {
  assert.match(migrationSql, /to_regprocedure\('public\.is_current_user_admin\(\)'\)/i);
  assert.match(migrationSql, /to_regprocedure\('public\.is_my_account_writable\(\)'\)/i);
  assert.match(migrationSql, /to_regclass\('public\.profiles'\)/i);
  assert.match(migrationSql, /to_regclass\('public\.artworks'\)/i);
  assert.match(migrationSql, /to_regclass\('public\.commission_posts'\)/i);
  assert.match(migrationSql, /to_regclass\('public\.commissions'\)/i);
  for (const column of ['id', 'name', 'username', 'role', 'is_admin']) {
    assert.match(migrationSql, new RegExp(`\\('${column}'\\)`));
  }
  assert.match(migrationSql, /Reports require public\.profiles\.% column/i);
  assert.match(migrationSql, /Report objects already exist; inspect the schema/i);
  assert.match(migrationSql, /alter table public\.content_reports enable row level security/i);
  assert.match(migrationSql, /alter table public\.content_report_reviews enable row level security/i);
  assert.match(migrationSql, /Report migration role cannot assign function ownership to postgres/i);
  assert.match(migrationSql, /Report RPC ownership verification failed/i);
  assert.match(migrationSql, /Report RPC least-privilege EXECUTE verification failed/i);
});

test('My Reports selects only columns granted to authenticated reporters under owner RLS', () => {
  assert.match(dataService, /\.from\('content_reports'\)\s*\.select\('id,target_type,category,status,created_at,updated_at'\)/i);
  assert.match(reportSql, /grant select \(id, target_type, category, status, created_at, updated_at\)\s+on public\.content_reports to authenticated/i);
  assert.match(reportSql, /using \(reporter_id = \(select auth\.uid\(\)\)\)/i);
});

test('frontend entry points, report values, and the shared dialog match the SQL contract', () => {
  assert.match(artistProfilePage, /type:\s*'PROFILE',\s*id:\s*reportProfileId/i);
  assert.match(artworkDetailPage, /type:\s*'ARTWORK',\s*id:\s*post\.id/i);
  assert.match(marketplacePage, /type:\s*'COMMISSION_POST',\s*id:\s*post\.id/i);
  assert.match(commissionWorkspacePage, /type:\s*'COMMISSION',\s*id:\s*realCommission\.id/i);
  for (const page of [artistProfilePage, artworkDetailPage, marketplacePage, commissionWorkspacePage]) {
    assert.match(page, /<ReportSubmissionDialog\s+target=\{reportTarget\}/);
  }
  for (const category of ['SPAM', 'HARASSMENT', 'SCAM', 'INAPPROPRIATE', 'COPYRIGHT', 'OTHER']) {
    assert.match(contractTypes, new RegExp(`'${category}'`));
    assert.match(migrationSql, new RegExp(`'${category}'`));
  }
  for (const status of ['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']) {
    assert.match(contractTypes, new RegExp(`'${status}'`));
    assert.match(migrationSql, new RegExp(`'${status}'`));
  }
  assert.match(dataService, /\.rpc\(\s*'submit_content_report',\s*buildSubmitContentReportParameters/i);
  assert.match(dataService, /if \(!isContentReportSubmissionReceipt\(data\)\)\s*\{\s*throw new Error/i);
  assert.match(dataService, /\.rpc\('list_content_reports_for_admin',\s*\{\s*p_status:\s*status\s*\?\?\s*null,\s*p_target_type:\s*targetType\s*\?\?\s*null/i);
  assert.match(dataService, /\.rpc\('get_content_report_detail',\s*\{\s*p_report_id:\s*reportId/i);
  assert.match(dataService, /\.rpc\('review_content_report',\s*\{\s*p_report_id:\s*reportId,\s*p_action:\s*action,\s*p_reason:\s*reason\s*\?\?\s*null/i);
  assert.match(reportDialog, /Array\.from\(cleanDetails\)\.length\s*>\s*2000/);
  assert.match(reportDialog, /disabled=\{submitting\s*\|\|\s*!category\}/);
  assert.match(reportDialog, /await submitContentReport\(/);
  assert.match(reportDialog, /catch \(submitError\)/);
});
