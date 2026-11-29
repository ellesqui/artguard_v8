import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  FINAL_DELIVERY_MAX_FILE_BYTES,
  canReviewCurrentFinalDelivery,
  canUploadFinalDelivery,
  canViewFinalDeliveryFile,
  finalDeliverySubmissionLabel,
  isFinalDeliveryEnabled,
  isFinalRenderApproved,
  validateFinalDeliveryFiles,
} from '../src/lib/finalDeliveryWorkflow.ts';

const artistUpload = {
  enabled: true,
  commissionStatus: 'IN_PROGRESS',
  artistId: 'artist-1',
  viewerId: 'artist-1',
  viewerRole: 'artist',
  finalRenderApproved: true,
  busy: false,
};

const clientReview = {
  commissionStatus: 'IN_PROGRESS',
  clientId: 'client-1',
  viewerId: 'client-1',
  viewerRole: 'client',
  deliveryStatus: 'AWAITING_CLIENT_REVIEW',
  isCurrent: true,
  busy: false,
};

test('Final Delivery is opt-in and legacy commissions remain feature-off', () => {
  assert.equal(isFinalDeliveryEnabled(true), true);
  assert.equal(isFinalDeliveryEnabled(false), false);
  assert.equal(isFinalDeliveryEnabled(undefined), false);
  assert.equal(isFinalDeliveryEnabled(null), false);
});

test('upload requires exactly one approved Final Render milestone', () => {
  assert.equal(isFinalRenderApproved([{ name: 'Final Render', status: 'APPROVED' }]), true);
  assert.equal(isFinalRenderApproved([{ name: 'Final Render', status: 'IN_PROGRESS' }]), false);
  assert.equal(isFinalRenderApproved([{ name: 'Final Render', status: 'APPROVED' }, { name: 'Final Render', status: 'APPROVED' }]), false);
  assert.equal(isFinalRenderApproved([{ name: 'Sketch', status: 'APPROVED' }]), false);
});

test('only the assigned Artist can upload on an active commission after approval', () => {
  assert.equal(canUploadFinalDelivery(artistUpload), true);
  assert.equal(canUploadFinalDelivery({ ...artistUpload, enabled: false }), false);
  assert.equal(canUploadFinalDelivery({ ...artistUpload, viewerRole: 'client' }), false);
  assert.equal(canUploadFinalDelivery({ ...artistUpload, viewerId: 'other-artist' }), false);
  assert.equal(canUploadFinalDelivery({ ...artistUpload, commissionStatus: 'COMPLETED' }), false);
  assert.equal(canUploadFinalDelivery({ ...artistUpload, finalRenderApproved: false }), false);
  assert.equal(canUploadFinalDelivery({ ...artistUpload, busy: true }), false);
});

test('only the Client can review the current delivery awaiting review', () => {
  assert.equal(canReviewCurrentFinalDelivery(clientReview), true);
  assert.equal(canReviewCurrentFinalDelivery({ ...clientReview, viewerRole: 'artist', viewerId: 'artist-1' }), false);
  assert.equal(canReviewCurrentFinalDelivery({ ...clientReview, viewerId: 'other-client' }), false);
  assert.equal(canReviewCurrentFinalDelivery({ ...clientReview, isCurrent: false }), false);
  assert.equal(canReviewCurrentFinalDelivery({ ...clientReview, deliveryStatus: 'REVISION_REQUESTED' }), false);
  assert.equal(canReviewCurrentFinalDelivery({ ...clientReview, commissionStatus: 'COMPLETED' }), false);
  assert.equal(canReviewCurrentFinalDelivery({ ...clientReview, busy: true }), false);
});

test('multiple allowed files are accepted and MIME/size limits are enforced per file', () => {
  const files = [
    { name: 'render.jpg', type: 'image/jpeg', size: 1024 },
    { name: 'turnaround.png', type: 'image/png', size: 2048 },
    { name: 'notes.pdf', type: 'application/pdf', size: FINAL_DELIVERY_MAX_FILE_BYTES },
  ];
  assert.equal(validateFinalDeliveryFiles(files), null);
  assert.match(validateFinalDeliveryFiles([]), /at least one/i);
  assert.match(validateFinalDeliveryFiles([{ ...files[0], type: 'image/gif' }]), /JPEG, PNG, or PDF/);
  assert.match(validateFinalDeliveryFiles([{ ...files[0], size: FINAL_DELIVERY_MAX_FILE_BYTES + 1 }]), /40 MiB/);
  assert.match(validateFinalDeliveryFiles([{ ...files[0], size: 0 }]), /40 MiB/);
});

test('uploading and server verification/submission states have explicit UI labels', () => {
  assert.match(finalDeliverySubmissionLabel('uploading'), /Uploading/);
  assert.match(finalDeliverySubmissionLabel('verifying'), /Verifying.*submitting/);
  assert.equal(finalDeliverySubmissionLabel('idle'), null);
});

test('participant downloads remain available for submitted and accepted history after completion', () => {
  assert.equal(canViewFinalDeliveryFile({ isParticipant: true, deliveryStatus: 'ACCEPTED' }), true);
  assert.equal(canViewFinalDeliveryFile({ isParticipant: true, deliveryStatus: 'REVISION_REQUESTED' }), true);
  assert.equal(canViewFinalDeliveryFile({ isParticipant: true, deliveryStatus: 'AWAITING_CLIENT_REVIEW' }), true);
  assert.equal(canViewFinalDeliveryFile({ isParticipant: false, deliveryStatus: 'ACCEPTED' }), false);
  assert.equal(canViewFinalDeliveryFile({ isParticipant: true, deliveryStatus: 'UPLOADING' }), false);
});

test('frontend service uses the migration RPCs and protected Edge Function actions', async () => {
  const service = await readFile(new URL('../src/lib/supabaseFinalDeliveries.ts', import.meta.url), 'utf8');
  const component = await readFile(new URL('../src/components/commission/FinalDeliverySection.tsx', import.meta.url), 'utf8');
  assert.match(service, /list_commission_final_deliveries/);
  assert.match(service, /begin_commission_final_delivery/);
  assert.match(service, /accept_commission_final_delivery/);
  assert.match(service, /request_commission_final_revision/);
  assert.match(service, /action: 'upload-url'/);
  assert.match(service, /action: 'verify-submit'/);
  assert.match(service, /action: 'download'/);
  assert.match(service, /uploadToSignedUrl[\s\S]*upsert: false/);
  assert.match(component, /Accept Delivery/);
  assert.match(component, /Request Revision/);
  assert.match(component, /maxLength=\{4000\}/);
  assert.match(component, /AWAITING_CLIENT_REVIEW/);
  assert.match(component, /REVISION_REQUESTED/);
  assert.match(component, /previous delivery history is unchanged/i);
  assert.match(component, /multiple/);
});

test('workspace keeps one primary action visible and places mobile quote context before it', async () => {
  const page = await readFile(new URL('../src/pages/CommissionWorkspacePage.tsx', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/pages/CommissionWorkspacePage.css', import.meta.url), 'utf8');
  const requiredMarkup = [
    page.indexOf('<section className="workspace-next-action"'),
    page.indexOf('<main className="workspace-main-column">'),
    page.indexOf('<h2 id="workspace-brief-title">'),
    page.indexOf('<h2>Work Stages</h2>'),
    page.indexOf('<h2>Work-in-Progress &amp; Milestone Attachments</h2>'),
    page.indexOf('<FinalDeliverySection'),
    page.indexOf('className="workspace-mobile-overview"'),
    page.indexOf('<h2>Progress Updates</h2>'),
    page.indexOf('<summary>Transaction History'),
  ];
  assert.ok(requiredMarkup.every((index) => index >= 0));

  const mobileRules = css.match(/@media \(max-width: 999px\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(mobileRules);
  assert.match(mobileRules, /\.workspace-mobile-overview\s*\{[\s\S]*?order:\s*1/);
  assert.match(mobileRules, /\.workspace-next-action\s*\{\s*order:\s*2/);
  assert.match(mobileRules, /\.workspace-main-column\s*\{\s*order:\s*3/);
  assert.doesNotMatch(css, /\.workspace-next-action\s*\{\s*display:\s*none/);
  assert.doesNotMatch(css, /workspace-next-action-payment-required/);
  assert.match(page, /isClient && isQuoteAwaitingClient[\s\S]*?Accept Quote/);
  assert.match(page, /realCommission\.status === 'ACCEPTED' && isArtist[\s\S]*?Start Commission/);
  assert.match(page, /workspace-quote-payment-note[\s\S]*?fund Escrow/i);
  assert.match(page, /workspace-currency-code[\s\S]*?realCommission\.proposed_currency/);
  const compactPaymentRules = css.slice(css.lastIndexOf('@media (max-width: 999px) {'));
  assert.match(compactPaymentRules, /\.workspace-commission-payment-card\s*\{\s*display:\s*flex/);
});

test('accepted pre-work state uses a compact notice and retains active work and Final Delivery gates', async () => {
  const page = await readFile(new URL('../src/pages/CommissionWorkspacePage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /workspace-pre-work-status/);
  assert.match(page, /realCommission\.status === 'IN_PROGRESS'\s*\|\|\s*realCommission\.status === 'REVISION_REQUESTED'/);
  assert.match(page, /finalDeliveryRequired && \['IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'\]/);
});

test('accepted commission shows the Client Escrow action and keeps Artist start gated', async () => {
  const page = await readFile(new URL('../src/pages/CommissionWorkspacePage.tsx', import.meta.url), 'utf8');

  assert.match(page, /Fund Escrow/);
  assert.match(page, /Waiting for Client to Fund Escrow/);
  assert.match(page, /The Client needs to fund Escrow before you can start/);
  assert.match(page, /realCommission\.status === 'ACCEPTED' && isClient && canStartDemoPayment[\s\S]*?Fund Escrow/);
  assert.match(page, /realCommission\.status === 'ACCEPTED' && isArtist[\s\S]*?Start Commission/);
  assert.match(page, /Held in Escrow/);
  assert.match(page, /Released to Artist/);
  assert.doesNotMatch(page, /Demo only|Demo checkout|SIMULATED|DEMO ONLY/);
});

test('Final Delivery submission errors are clear and do not claim expiry or expose SQL', async () => {
  const storageClient = await readFile(new URL('../src/lib/supabaseFinalDeliveries.ts', import.meta.url), 'utf8');
  const section = await readFile(new URL('../src/components/commission/FinalDeliverySection.tsx', import.meta.url), 'utf8');

  assert.match(storageClient, /Submission could not be confirmed yet/);
  assert.match(storageClient, /Retry submission once/);
  const verifySubmitStart = storageClient.indexOf('export async function verifyAndSubmitFinalDelivery');
  const verifySubmitEnd = storageClient.indexOf('export async function acceptFinalDelivery', verifySubmitStart);
  const verifySubmit = storageClient.slice(verifySubmitStart, verifySubmitEnd);
  assert.doesNotMatch(verifySubmit, /throw\s+error;/);
  assert.match(section, /pendingDeliveryId/);
  assert.match(section, /Retry Final Delivery verification/);
  assert.match(section, /verifyAndSubmitFinalDelivery\(pendingDeliveryId\)/);
  assert.match(section, /Previous delivery history is unchanged/);
  assert.doesNotMatch(section, /will expire/);
});

test('status freshness and modal keyboard handling use safe focus and dismiss rules', async () => {
  const page = await readFile(new URL('../src/pages/CommissionWorkspacePage.tsx', import.meta.url), 'utf8');
  const hook = await readFile(new URL('../src/components/ui/useDialogAccessibility.ts', import.meta.url), 'utf8');
  const finalDelivery = await readFile(new URL('../src/components/commission/FinalDeliverySection.tsx', import.meta.url), 'utf8');
  const reportDialog = await readFile(new URL('../src/components/ReportSubmissionDialog.tsx', import.meta.url), 'utf8');

  assert.match(page, /addEventListener\('focus', handleFocus\)/);
  assert.match(page, /addEventListener\('visibilitychange', handleVisibilityChange\)/);
  assert.match(page, /removeEventListener\('focus', handleFocus\)/);
  assert.match(page, /removeEventListener\('visibilitychange', handleVisibilityChange\)/);
  assert.match(page, /commissionStatusRefreshInFlight/);
  assert.match(hook, /event\.key === 'Escape'/);
  assert.match(hook, /event\.key !== 'Tab'/);
  assert.match(hook, /previousFocus\.focus\(\)/);
  assert.match(page, /canClose: !paymentActionLoading/);
  assert.match(finalDelivery, /useDialogAccessibility/);
  assert.match(reportDialog, /canClose: !submitting/);
});

test('legacy UI remains hidden and Final Delivery is only mounted behind the feature flag', async () => {
  const page = await readFile(new URL('../src/pages/CommissionWorkspacePage.tsx', import.meta.url), 'utf8');
  const section = await readFile(new URL('../src/components/commission/FinalDeliverySection.tsx', import.meta.url), 'utf8');
  assert.match(page, /finalDeliveryRequired && \['IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'\]/);
  assert.match(section, /if \(!enabled \|\| \(!isArtist && !isClient\)\) return null/);
  assert.match(page, /finalDeliveryAccepted/);
  assert.match(page, /Accept the current Final Delivery before completing/);
});


test('commission workspace shows the escrow ledger and milestone release values', async () => {
  const page = await readFile(new URL('../src/pages/CommissionWorkspacePage.tsx', import.meta.url), 'utf8');
  const payments = await readFile(new URL('../src/lib/supabasePayments.ts', import.meta.url), 'utf8');
  assert.match(page, /Escrow Balance/);
  assert.match(page, /Held in Escrow/);
  assert.match(page, /Released to Artist/);
  assert.match(page, /Returned to Client/);
  assert.match(page, /Fund Escrow/);
  assert.match(payments, /commission_escrow_allocations/);
  assert.match(payments, /released_amount/);
  assert.doesNotMatch(page, /DEMO ONLY|Demo checkout|SIMULATED|Simulated payment/);
});


test('legacy direct commissions keep milestone approval without an Escrow payment', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261129023648_commission_escrow_legacy_compatibility.sql', import.meta.url), 'utf8');
  assert.match(migration, /v_requires_escrow := v_commission\.service_id is not null[\s\S]*v_commission\.quote_status = 'ACCEPTED'/);
  assert.match(migration, /if v_requires_escrow then raise exception 'ESCROW_FUNDING_NOT_FOUND'/);
  assert.match(migration, /Legacy direct commissions without a payment requirement retain their existing milestone approval flow/);
});


test('report preview disclosure uses neutral wording without changing preview-only behavior', async () => {
  const dialog = await readFile(new URL('../src/components/ReportSubmissionDialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /Preview only\. No report was sent or saved\./);
  assert.match(dialog, /Preview mode: submitting only shows a preview/);
  assert.doesNotMatch(dialog, /Demo preview only|Demo mode:/);
});
