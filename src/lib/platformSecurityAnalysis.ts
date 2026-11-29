import { supabase } from './supabase';

export interface PlatformSecuritySummary {
  blocked_right_click_all_time: number;
  blocked_right_click_last_30_days: number;
  scam_reports_all_time: number;
  scam_reports_last_30_days: number;
  open_scam_reports: number;
  in_review_scam_reports: number;
  resolved_scam_reports: number;
  dismissed_scam_reports: number;
  open_reports_all_time: number;
  protection_processing_completed_all_time: number;
  protection_processing_failed_all_time: number;
}

export interface PlatformSecurityCoverage {
  artworks_with_settings: number;
  ready_protected_artworks: number;
  dynamic_cloaking_enabled: number;
  canvas_tiling_enabled: number;
  right_click_shield_enabled: number;
}

export interface PlatformSecurityEvent {
  id: string;
  kind: 'PROTECTION' | 'REPORT' | 'MODERATION';
  title: string;
  description: string;
  status: string | null;
  occurred_at: string;
}

export interface PlatformSecurityDashboard {
  schema_version: 1;
  checked_at: string;
  period_days: 30;
  summary: PlatformSecuritySummary;
  coverage: PlatformSecurityCoverage;
  ai_crawler_monitoring: {
    status: 'NOT_INSTRUMENTED';
    note: string;
  };
  events: PlatformSecurityEvent[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function hasCounts<T extends Record<string, unknown>>(value: unknown, keys: (keyof T)[]): value is T {
  return isRecord(value) && keys.every((key) => isCount(value[key as string]));
}

function isSecurityEvent(value: unknown): value is PlatformSecurityEvent {
  return isRecord(value)
    && typeof value.id === 'string'
    && (value.kind === 'PROTECTION' || value.kind === 'REPORT' || value.kind === 'MODERATION')
    && typeof value.title === 'string'
    && typeof value.description === 'string'
    && (value.status === null || typeof value.status === 'string')
    && typeof value.occurred_at === 'string';
}

function parseDashboard(value: unknown): PlatformSecurityDashboard {
  const summaryKeys: (keyof PlatformSecuritySummary)[] = [
    'blocked_right_click_all_time',
    'blocked_right_click_last_30_days',
    'scam_reports_all_time',
    'scam_reports_last_30_days',
    'open_scam_reports',
    'in_review_scam_reports',
    'resolved_scam_reports',
    'dismissed_scam_reports',
    'open_reports_all_time',
    'protection_processing_completed_all_time',
    'protection_processing_failed_all_time',
  ];
  const coverageKeys: (keyof PlatformSecurityCoverage)[] = [
    'artworks_with_settings',
    'ready_protected_artworks',
    'dynamic_cloaking_enabled',
    'canvas_tiling_enabled',
    'right_click_shield_enabled',
  ];

  if (!isRecord(value)
    || value.schema_version !== 1
    || typeof value.checked_at !== 'string'
    || value.period_days !== 30
    || !hasCounts<PlatformSecuritySummary>(value.summary, summaryKeys)
    || !hasCounts<PlatformSecurityCoverage>(value.coverage, coverageKeys)
    || !isRecord(value.ai_crawler_monitoring)
    || value.ai_crawler_monitoring.status !== 'NOT_INSTRUMENTED'
    || typeof value.ai_crawler_monitoring.note !== 'string'
    || !Array.isArray(value.events)
    || !value.events.every(isSecurityEvent)) {
    throw new Error('The Security Monitoring response did not match the expected format.');
  }

  return value as unknown as PlatformSecurityDashboard;
}

export async function getPlatformSecurityDashboard(): Promise<PlatformSecurityDashboard> {
  if (!supabase) throw new Error('Supabase is not configured.');

  const { data, error } = await supabase.rpc('get_platform_security_dashboard');
  if (error) throw new Error(error.message || 'Could not load Security Monitoring.');

  return parseDashboard(data);
}
