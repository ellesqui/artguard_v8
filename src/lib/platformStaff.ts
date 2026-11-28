import { supabase } from './supabase';

export type PlatformStaffRole = 'owner' | 'admin' | 'moderator';
export type PlatformStaffStatus = 'active' | 'revoked';
export type PlatformStaffAction = 'appointed' | 'revoked';

export interface PlatformStaffMember {
  staff_user_id: string;
  email: string;
  username: string | null;
  display_name: string | null;
  staff_role: PlatformStaffRole;
  status: PlatformStaffStatus;
  appointed_at: string;
  appointed_by: string;
  appointed_by_email: string;
  appointed_by_username: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  revoked_by_email: string | null;
  revoked_by_username: string | null;
  revocation_reason: string | null;
}

export interface PlatformStaffAuditEvent {
  event_id: string;
  actor_id: string;
  actor_email: string;
  actor_username: string | null;
  target_user_id: string;
  target_email: string;
  target_username: string | null;
  action: PlatformStaffAction;
  staff_role: PlatformStaffRole;
  reason: string;
  created_at: string;
}

function isPlatformStaffRole(value: unknown): value is PlatformStaffRole {
  return value === 'owner' || value === 'admin' || value === 'moderator';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function isPlatformStaffMember(value: unknown): value is PlatformStaffMember {
  return isRecord(value)
    && typeof value.staff_user_id === 'string'
    && typeof value.email === 'string'
    && isNullableString(value.username)
    && isNullableString(value.display_name)
    && isPlatformStaffRole(value.staff_role)
    && (value.status === 'active' || value.status === 'revoked')
    && typeof value.appointed_at === 'string'
    && typeof value.appointed_by === 'string'
    && typeof value.appointed_by_email === 'string'
    && isNullableString(value.appointed_by_username)
    && isNullableString(value.revoked_at)
    && isNullableString(value.revoked_by)
    && isNullableString(value.revoked_by_email)
    && isNullableString(value.revoked_by_username)
    && isNullableString(value.revocation_reason);
}

function isPlatformStaffAuditEvent(value: unknown): value is PlatformStaffAuditEvent {
  return isRecord(value)
    && typeof value.event_id === 'string'
    && typeof value.actor_id === 'string'
    && typeof value.actor_email === 'string'
    && isNullableString(value.actor_username)
    && typeof value.target_user_id === 'string'
    && typeof value.target_email === 'string'
    && isNullableString(value.target_username)
    && (value.action === 'appointed' || value.action === 'revoked')
    && isPlatformStaffRole(value.staff_role)
    && typeof value.reason === 'string'
    && typeof value.created_at === 'string';
}

function getRpcErrorMessage(error: unknown, fallback: string): string {
  if (isRecord(error) && typeof error.message === 'string') return error.message;
  return fallback;
}

export async function getMyPlatformStaffRole(): Promise<PlatformStaffRole | null> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('get_my_platform_staff_role');
  if (error) throw new Error(getRpcErrorMessage(error, 'Could not verify platform staff role.'));
  if (data === null) return null;
  if (!isPlatformStaffRole(data)) {
    throw new Error('The staff role response was invalid.');
  }
  return data;
}

export async function listPlatformStaff(): Promise<PlatformStaffMember[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('list_platform_staff');
  if (error) throw error;
  if (!Array.isArray(data) || !data.every(isPlatformStaffMember)) {
    throw new Error('The staff list response was invalid.');
  }
  return data;
}

export async function listPlatformStaffAudit(targetUserId?: string): Promise<PlatformStaffAuditEvent[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('list_platform_staff_audit', {
    p_target_user_id: targetUserId ?? null,
  });
  if (error) throw error;
  if (!Array.isArray(data) || !data.every(isPlatformStaffAuditEvent)) {
    throw new Error('The staff audit response was invalid.');
  }
  return data;
}

export async function appointPlatformStaff(
  email: string,
  role: Exclude<PlatformStaffRole, 'owner'>,
  reason: string,
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('appoint_platform_staff', {
    p_email: email,
    p_role: role,
    p_reason: reason,
  });
  if (error) throw new Error(getRpcErrorMessage(error, 'Could not appoint platform staff.'));
  if (!isRecord(data) || data.status !== 'active' || data.role !== role || typeof data.user_id !== 'string') {
    throw new Error('The appointment response was invalid.');
  }
}

export async function revokePlatformStaff(userId: string, reason: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('revoke_platform_staff', {
    p_user_id: userId,
    p_reason: reason,
  });
  if (error) throw new Error(getRpcErrorMessage(error, 'Could not revoke platform staff.'));
  if (!isRecord(data) || data.status !== 'revoked' || data.user_id !== userId) {
    throw new Error('The revocation response was invalid.');
  }
}
