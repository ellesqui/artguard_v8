import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const artworksSource = await readFile(new URL('../src/lib/supabaseArtworks.ts', import.meta.url), 'utf8');
const verificationPage = await readFile(new URL('../src/pages/AdminArtistVerificationsPage.tsx', import.meta.url), 'utf8');

test('protected verification previews require fresh staff authorization and a short fixed URL lifetime', () => {
  const ttl = artworksSource.match(/PROTECTED_PREVIEW_URL_TTL_SECONDS\s*=\s*(\d+)/);
  assert.ok(ttl, 'A fixed protected preview URL lifetime must be defined');
  assert.ok(Number(ttl[1]) <= 60, 'Protected preview URLs must expire within 60 seconds');

  const helperStart = artworksSource.indexOf('export async function createProtectedPathSignedUrl(');
  assert.notEqual(helperStart, -1, 'Protected preview signing helper is missing');
  const helper = artworksSource.slice(helperStart);
  assert.match(helper.split('): Promise<string>')[0], /protectedStoragePath:\s*string/);
  assert.doesNotMatch(helper.split('): Promise<string>')[0], /expiresInSeconds/);
  assert.match(helper, /rpc\('is_current_user_admin'\)/);
  assert.match(helper, /if \(authorizationError\) throw authorizationError/);
  assert.match(helper, /if \(isAdmin !== true\) throw new Error/);
  assert.match(helper, /\.createSignedUrl\(protectedStoragePath,\s*PROTECTED_PREVIEW_URL_TTL_SECONDS\)/);
});

test('verification previews are created on demand, not cached, and cleared at expiry or close', () => {
  assert.doesNotMatch(verificationPage, /previewUrls/);
  assert.match(verificationPage, /onClick=\{\(\) => void handleOpenPreview\(artwork\)\}/);
  assert.match(verificationPage, /createProtectedPathSignedUrl\(artwork\.protected_storage_path\)/);
  assert.match(verificationPage, /expiresAt:\s*issuedAt \+ 60_000/);
  assert.match(verificationPage, /window\.setTimeout\(\(\) => setSelectedPreview\(null\)/);
  assert.match(verificationPage, /onClick=\{\(\) => setSelectedPreview\(null\)\}/);
});
