import { supabase } from './supabase';
import { netCommissionPaymentAmount } from './commissionPaymentAccounting';

export type CommissionPaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' | 'VOIDED';

export type CommissionEscrowAllocationStatus = 'HELD' | 'RELEASED' | 'REFUNDED';

export interface CommissionEscrowAllocation {
  id: string;
  payment_id: string;
  commission_id: string;
  milestone_id: string;
  milestone_name: string;
  sort_order: number;
  amount: number;
  status: CommissionEscrowAllocationStatus;
  created_at: string;
  released_at: string | null;
  refunded_at: string | null;
}

export interface CommissionPayment {
  id: string;
  commission_id: string;
  payer_id: string;
  payee_id: string;
  amount: number;
  currency: string;
  status: CommissionPaymentStatus;
  provider: string | null;
  provider_reference: string | null;
  provider_verified_at?: string | null;
  demo_paid_at?: string | null;
  created_at: string;
  paid_at: string | null;
  refunded_at: string | null;
  refunded_amount: number | null;
  created_by: string;
  released_amount?: number;
  held_amount?: number;
  escrow_refunded_amount?: number;
}

function readPayment(data: unknown): CommissionPayment {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') throw new Error('Payment information was not returned by Supabase.');
  return row as CommissionPayment;
}

export async function getCommissionPayment(commissionId: string): Promise<CommissionPayment | null> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('commission_payments')
    .select('*')
    .eq('commission_id', commissionId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as CommissionPayment | null;
}

export async function listMyPaidCommissionPayments(
  userId: string,
  role: 'artist' | 'client',
): Promise<CommissionPayment[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const partyColumn = role === 'artist' ? 'payee_id' : 'payer_id';
  const { data, error } = await supabase
    .from('commission_payments')
    .select('*')
    .eq(partyColumn, userId)
    .in('status', ['PAID', 'REFUNDED'])
    .order('paid_at', { ascending: false });
  if (error) throw error;
  const payments = (data ?? []) as CommissionPayment[];
  if (payments.length === 0) return [];

  const { data: allocations, error: allocationError } = await supabase
    .from('commission_escrow_allocations')
    .select('payment_id, amount, status')
    .in('payment_id', payments.map((payment) => payment.id));
  if (allocationError) throw allocationError;

  const totals = new Map<string, { released: number; held: number; refunded: number }>();
  for (const allocation of allocations ?? []) {
    const current = totals.get(allocation.payment_id) ?? { released: 0, held: 0, refunded: 0 };
    if (allocation.status === 'RELEASED') current.released += Number(allocation.amount) || 0;
    else if (allocation.status === 'HELD') current.held += Number(allocation.amount) || 0;
    else if (allocation.status === 'REFUNDED') current.refunded += Number(allocation.amount) || 0;
    totals.set(allocation.payment_id, current);
  }

  return payments.map((payment) => {
    const total = totals.get(payment.id) ?? { released: 0, held: 0, refunded: 0 };
    return {
      ...payment,
      released_amount: role === 'artist' ? Number(total.released.toFixed(2)) : undefined,
      held_amount: Number(total.held.toFixed(2)),
      escrow_refunded_amount: Number(total.refunded.toFixed(2)),
    };
  }).filter((payment) => netCommissionPaymentAmount(payment) > 0);
}

export async function createCommissionPayment(commissionId: string): Promise<CommissionPayment> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('create_commission_payment', {
    p_commission_id: commissionId,
  });
  if (error) throw error;
  return readPayment(data);
}

export async function simulateCommissionPaymentDemoSuccess(commissionId: string): Promise<CommissionPayment> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('simulate_commission_payment_demo_success', {
    p_commission_id: commissionId,
  });
  if (error) throw error;
  return readPayment(data);
}

export async function simulateCommissionPaymentFailure(paymentId: string): Promise<CommissionPayment> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('simulate_commission_payment_failure', {
    p_payment_id: paymentId,
  });
  if (error) throw error;
  return readPayment(data);
}

export async function simulateCommissionPaymentRefund(paymentId: string): Promise<CommissionPayment> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('simulate_commission_payment_refund', {
    p_payment_id: paymentId,
  });
  if (error) throw error;
  return readPayment(data);
}

export async function listCommissionEscrowAllocations(commissionId: string): Promise<CommissionEscrowAllocation[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('commission_escrow_allocations')
    .select('id, payment_id, commission_id, milestone_id, milestone_name, sort_order, amount, status, created_at, released_at, refunded_at')
    .eq('commission_id', commissionId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return (data ?? []) as CommissionEscrowAllocation[];
}
