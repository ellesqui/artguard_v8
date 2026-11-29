import { useCallback, useEffect, useState } from 'react';
import {
  getPlatformSecurityAnalysis,
  summarizeSecurityChecks,
  type PlatformSecurityAnalysis as SecurityAnalysis,
  type PlatformSecurityCheck,
  type PlatformSecurityEventSource,
  type SecurityCheckStatus,
} from '../../lib/platformSecurityAnalysis';

const STATUS_LABELS: Record<SecurityCheckStatus, string> = {
  PASS: 'Pass',
  WARNING: 'Warning',
  FAIL: 'Fail',
  NOT_CHECKED: 'Not checked',
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString();
}

function formatValue(value: unknown): string {
  if (value === null) return 'Not specified';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return JSON.stringify(value) ?? 'Not available';
}

function SecurityCheckCard({ check }: { check: PlatformSecurityCheck }) {
  return (
    <article className="security-analysis-check">
      <div className="row-between security-analysis-check-heading">
        <h4>{check.title}</h4>
        <div className="security-analysis-badges">
          <span className={`security-analysis-status security-analysis-status-${check.status.toLowerCase()}`}>
            {STATUS_LABELS[check.status]}
          </span>
          {check.severity !== 'INFO' && (
            <span className={`security-analysis-severity security-analysis-severity-${check.severity.toLowerCase()}`}>
              {check.severity}
            </span>
          )}
        </div>
      </div>
      <p className="t-xs c-mid">{check.summary}</p>
      <p className="t-xs c-low">{check.description}</p>
      <details className="security-analysis-evidence">
        <summary>Evidence and source</summary>
        <p className="t-xs c-low">{check.evidence_summary}</p>
        <p className="t-xs c-low">Source: {check.source}</p>
        {check.property_results && (
          <ul className="security-analysis-properties">
            {check.property_results.map((property) => (
              <li key={property.property}>
                <span>
                  <strong>{property.property}</strong>
                  <small>
                    {Object.entries(property)
                      .filter(([key]) => key !== 'property' && key !== 'status')
                      .map(([key, value]) => `${key.replace(/_/g, ' ')}: ${formatValue(value)}`)
                      .join(' · ') || 'No additional catalog values'}
                  </small>
                </span>
                <span className={`security-analysis-status security-analysis-status-${property.status.toLowerCase()}`}>
                  {STATUS_LABELS[property.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
        {check.remediation_guidance && (
          <p className="t-xs c-mid">Suggested review: {check.remediation_guidance}</p>
        )}
      </details>
    </article>
  );
}

function SecurityAnalysisContent({ analysis, onRefresh, refreshing }: {
  analysis: SecurityAnalysis;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const counts = summarizeSecurityChecks(analysis.checks);
  const groupedChecks = new Map<string, PlatformSecurityCheck[]>();
  for (const check of analysis.checks) {
    const checks = groupedChecks.get(check.category) ?? [];
    checks.push(check);
    groupedChecks.set(check.category, checks);
  }

  return (
    <section className="card analytics-security-card platform-security-analysis" aria-labelledby="security-analysis-title">
      <div className="row-between platform-security-analysis-heading">
        <div>
          <div className="section-title" id="security-analysis-title">Security Analysis</div>
          <p className="t-xs c-low">Read-only checks of database configuration and recent security-relevant activity.</p>
        </div>
        <button
          type="button"
          className="btn btn-ghost platform-security-refresh"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh Security Analysis"
        >
          {refreshing ? 'Checking…' : 'Refresh'}
        </button>
      </div>

      <div className="platform-security-summary" aria-label="Security check totals">
        <div className="platform-security-summary-item">
          <strong>{counts.pass}</strong><span>Pass</span>
        </div>
        <div className="platform-security-summary-item">
          <strong>{counts.warning}</strong><span>Warning</span>
        </div>
        <div className="platform-security-summary-item">
          <strong>{counts.fail}</strong><span>Fail</span>
        </div>
        <div className="platform-security-summary-item">
          <strong>{counts.notChecked}</strong><span>Not checked</span>
        </div>
      </div>

      <p className="t-xs c-low platform-security-last-checked">
        Last checked {formatDate(analysis.checked_at)}. Results are configuration indicators, not a penetration test.
      </p>

      <div className="platform-security-check-groups">
        {Array.from(groupedChecks, ([category, checks]) => (
          <details className="platform-security-group" key={category} open>
            <summary>{category}<span>{checks.length} checks</span></summary>
            <div className="platform-security-check-list">
              {checks.map((check) => <SecurityCheckCard key={check.check_id} check={check} />)}
            </div>
          </details>
        ))}
      </div>

      <div className="platform-security-events">
        <h3>Event source availability</h3>
        <p className="t-xs c-low">Source availability is operational metadata and is not included in security-check totals.</p>
        <ul className="platform-security-source-list">
          {analysis.event_sources.map((source: PlatformSecurityEventSource) => (
            <li key={source.source_id}>
              <span>
                <strong>{source.source_id.replace(/_/g, ' ')}</strong>
                <small>{source.kind === 'incident' ? 'Incident source' : 'Workflow activity source'} · {source.summary}</small>
              </span>
              <span className={`security-analysis-status security-analysis-status-${source.status.toLowerCase()}`}>
                {source.status.replace(/_/g, ' ')}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="platform-security-events">
        <h3>Recent activity</h3>
        <p className="t-xs c-low">
          Workflow and protection events are shown separately from confirmed security incidents.
        </p>
        {analysis.events.length === 0 ? (
          <p className="t-xs c-mid">No recent events were returned from the configured audit sources.</p>
        ) : (
          <ul>
            {analysis.events.map((event, index) => (
              <li key={`${event.category}-${event.event_type}-${event.occurred_at}-${index}`}>
                <span>
                  <strong>{event.event_type}</strong>
                  <small>{[event.category, event.staff_role, event.target_type, event.report_category].filter(Boolean).join(' · ')}</small>
                </span>
                <time dateTime={event.occurred_at}>{formatDate(event.occurred_at)}</time>
              </li>
            ))}
          </ul>
        )}
        {!analysis.incident_source_configured && (
          <p className="t-xs c-low platform-security-incident-note">
            No dedicated security incident event source is configured.
          </p>
        )}
      </div>
    </section>
  );
}

export function PlatformSecurityAnalysis() {
  const [analysis, setAnalysis] = useState<SecurityAnalysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAnalysis = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      setAnalysis(await getPlatformSecurityAnalysis());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load Security Analysis.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAnalysis();
  }, [loadAnalysis]);

  if (loading) {
    return <section className="card analytics-security-card" role="status">Loading Security Analysis…</section>;
  }
  if (error) {
    return (
      <section className="card analytics-security-card" role="alert">
        <div className="section-title">Security Analysis</div>
        <p className="t-sm c-mid">{error}</p>
        <button type="button" className="btn btn-ghost" onClick={() => void loadAnalysis(true)} disabled={refreshing}>
          Try again
        </button>
      </section>
    );
  }
  if (!analysis) return null;

  return <SecurityAnalysisContent analysis={analysis} onRefresh={() => void loadAnalysis(true)} refreshing={refreshing} />;
}
