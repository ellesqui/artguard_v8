import { supabase } from './supabase';

export type SecurityCheckStatus = 'PASS' | 'WARNING' | 'FAIL' | 'NOT_CHECKED';
export type SecurityCheckSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export interface PlatformSecurityCheck {
  check_id: string;
  category: string;
  title: string;
  description: string;
  status: SecurityCheckStatus;
  severity: SecurityCheckSeverity;
  summary: string;
  evidence_summary: string;
  checked_at: string;
  source: string;
  remediation_guidance: string | null;
  property_results?: PlatformSecurityProperty[];
}

export interface PlatformSecurityProperty {
  property: string;
  status: SecurityCheckStatus;
  expected?: unknown;
  actual?: unknown;
  [key: string]: unknown;
}

export interface PlatformSecurityEvent {
  category: string;
  event_type: string;
  occurred_at: string;
  action?: string;
  staff_role?: string;
  target_type?: string;
  report_category?: string;
}

export interface PlatformSecurityEventSource {
  source_id: string;
  kind: 'workflow' | 'incident';
  status: 'AVAILABLE' | 'MISSING' | 'NOT_INTEGRATED';
  events_returned: number;
  summary: string;
}

export interface PlatformSecurityAnalysis {
  schema_version: 1;
  checked_at: string;
  areas_included: string[];
  checks: PlatformSecurityCheck[];
  events: PlatformSecurityEvent[];
  event_sources: PlatformSecurityEventSource[];
  incident_source_configured: boolean;
}

export interface SecurityCheckCounts {
  pass: number;
  warning: number;
  fail: number;
  notChecked: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSecurityCheck(value: unknown): value is PlatformSecurityCheck {
  return isRecord(value)
    && typeof value.check_id === 'string'
    && typeof value.category === 'string'
    && typeof value.title === 'string'
    && typeof value.description === 'string'
    && (value.status === 'PASS' || value.status === 'WARNING' || value.status === 'FAIL' || value.status === 'NOT_CHECKED')
    && (value.severity === 'CRITICAL' || value.severity === 'HIGH' || value.severity === 'MEDIUM' || value.severity === 'LOW' || value.severity === 'INFO')
    && typeof value.summary === 'string'
    && typeof value.evidence_summary === 'string'
    && typeof value.checked_at === 'string'
    && typeof value.source === 'string'
    && (value.remediation_guidance === null || typeof value.remediation_guidance === 'string')
    && (value.property_results === undefined || (
      Array.isArray(value.property_results)
      && value.property_results.every(isSecurityProperty)
    ));
}

function isSecurityProperty(value: unknown): value is PlatformSecurityProperty {
  // Catalog evidence is intentionally heterogeneous: some properties expose
  // expected/actual, while others expose fields such as actual_count,
  // expected_tgtype, or actual_match_count. Preserve those fields instead of
  // rejecting valid RPC responses.
  return isRecord(value)
    && typeof value.property === 'string'
    && (value.status === 'PASS' || value.status === 'WARNING' || value.status === 'FAIL' || value.status === 'NOT_CHECKED');
}

function isSecurityEvent(value: unknown): value is PlatformSecurityEvent {
  return isRecord(value)
    && typeof value.category === 'string'
    && typeof value.event_type === 'string'
    && typeof value.occurred_at === 'string'
    && (value.action === undefined || typeof value.action === 'string')
    && (value.staff_role === undefined || typeof value.staff_role === 'string')
    && (value.target_type === undefined || typeof value.target_type === 'string')
    && (value.report_category === undefined || typeof value.report_category === 'string');
}

function isSecurityEventSource(value: unknown): value is PlatformSecurityEventSource {
  return isRecord(value)
    && typeof value.source_id === 'string'
    && (value.kind === 'workflow' || value.kind === 'incident')
    && (value.status === 'AVAILABLE' || value.status === 'MISSING' || value.status === 'NOT_INTEGRATED')
    && typeof value.events_returned === 'number'
    && typeof value.summary === 'string';
}

function parsePlatformSecurityAnalysis(value: unknown): PlatformSecurityAnalysis {
  if (!isRecord(value)
    || value.schema_version !== 1
    || typeof value.checked_at !== 'string'
    || typeof value.incident_source_configured !== 'boolean'
    || !Array.isArray(value.areas_included)
    || !value.areas_included.every((area) => typeof area === 'string')
    || !Array.isArray(value.checks)
    || !value.checks.every(isSecurityCheck)
    || !Array.isArray(value.events)
    || !value.events.every(isSecurityEvent)
    || !Array.isArray(value.event_sources)
    || !value.event_sources.every(isSecurityEventSource)) {
    throw new Error('The Security Analysis response did not match the expected format.');
  }

  return {
    schema_version: 1,
    checked_at: value.checked_at,
    areas_included: value.areas_included,
    checks: value.checks,
    events: value.events,
    event_sources: value.event_sources,
    incident_source_configured: value.incident_source_configured,
  };
}

export async function getPlatformSecurityAnalysis(): Promise<PlatformSecurityAnalysis> {
  if (!supabase) throw new Error('Supabase is not configured.');

  const { data, error } = await supabase.rpc('get_platform_security_analysis');
  if (error) {
    throw new Error(error.message || 'Could not load Security Analysis.');
  }

  return parsePlatformSecurityAnalysis(data);
}

export function summarizeSecurityChecks(checks: PlatformSecurityCheck[]): SecurityCheckCounts {
  return checks.reduce<SecurityCheckCounts>((counts, check) => {
    if (check.status === 'PASS') counts.pass += 1;
    else if (check.status === 'WARNING') counts.warning += 1;
    else if (check.status === 'FAIL') counts.fail += 1;
    else counts.notChecked += 1;
    return counts;
  }, { pass: 0, warning: 0, fail: 0, notChecked: 0 });
}
