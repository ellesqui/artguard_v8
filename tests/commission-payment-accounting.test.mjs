import assert from 'node:assert/strict';
import test from 'node:test';
import { netCommissionPaymentAmount } from '../src/lib/commissionPaymentAccounting.ts';

test('uses the original paid amount when there is no refund', () => {
  assert.equal(netCommissionPaymentAmount({
    amount: 125,
    refunded_amount: null,
    refunded_at: null,
  }), 125);
});

test('subtracts partial refunds from the paid amount', () => {
  assert.equal(netCommissionPaymentAmount({
    amount: 125,
    refunded_amount: 45,
    refunded_at: '2026-11-26T00:00:00Z',
  }), 80);
});

test('returns zero for fully refunded or incomplete refund records', () => {
  assert.equal(netCommissionPaymentAmount({
    amount: 125,
    refunded_amount: 125,
    refunded_at: '2026-11-26T00:00:00Z',
  }), 0);
  assert.equal(netCommissionPaymentAmount({
    amount: 125,
    refunded_amount: null,
    refunded_at: '2026-11-26T00:00:00Z',
  }), 0);
});


test('demo payment records are not counted as verified provider money', async () => {
  const { isVerifiedProviderPayment } = await import('../src/lib/commissionPaymentAccounting.ts');

  assert.equal(isVerifiedProviderPayment({
    provider: 'DEMO_SIMULATION',
    provider_reference: null,
    provider_verified_at: null,
  }), false);
  assert.equal(isVerifiedProviderPayment({
    provider: 'PAYMENT_PROVIDER',
    provider_reference: 'txn_123',
    provider_verified_at: null,
  }), false);
  assert.equal(isVerifiedProviderPayment({
    provider: 'PAYMENT_PROVIDER',
    provider_reference: null,
    provider_verified_at: '2026-11-29T00:00:00Z',
  }), false);
  assert.equal(isVerifiedProviderPayment({
    provider: 'PAYMENT_PROVIDER',
    provider_reference: 'txn_123',
    provider_verified_at: '2026-11-29T00:00:00Z',
  }), true);
});


test('artist financial totals count only the portions released from Escrow', () => {
  assert.equal(netCommissionPaymentAmount({
    amount: 100,
    refunded_amount: null,
    refunded_at: null,
    released_amount: 25,
  }), 25);
  assert.equal(netCommissionPaymentAmount({
    amount: 100,
    refunded_amount: 75,
    refunded_at: '2026-11-29T00:00:00Z',
    released_amount: 25,
  }), 25);
  assert.equal(netCommissionPaymentAmount({
    amount: 100,
    refunded_amount: null,
    refunded_at: null,
    released_amount: 0,
  }), 0);
});
