import { useCallback, useEffect, useState } from 'react';
import {
  getPlatformSecurityDashboard,
  type PlatformSecurityDashboard as SecurityDashboard,
  type PlatformSecurityEvent,
} from '../../lib/platformSecurityAnalysis';

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unknown time'
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function MetricCard({ label, value, detail, tone = 'default' }: {
  label: string;
  value: number;
  detail: string;
  tone?: 'default' | 'warning' | 'danger';
}) {
  return (
    <article className={'platform-security-metric platform-security-metric-' + tone}>
      <span className="platform-security-metric-label">{label}</span>
      <strong>{value.toLocaleString()}</strong>
      <small>{detail}</small>
    </article>
  );
}

function CoverageCard({ label, enabled, total, detail }: {
  label: string;
  enabled: number;
  total: number;
  detail: string;
}) {
  const percentage = total > 0 ? Math.min(100, Math.round((enabled / total) * 100)) : 0;

  return (
    <article className="platform-security-coverage-card">
      <div className="platform-security-coverage-top">
        <strong>{label}</strong>
        <span>{total > 0 ? enabled.toLocaleString() + ' / ' + total.toLocaleString() : '—'}</span>
      </div>
      <div className="platform-security-progress" aria-hidden="true">
        <span style={{ width: percentage + '%' }} />
      </div>
      <small>{total > 0 ? detail : 'No artwork protection settings have been saved yet.'}</small>
    </article>
  );
}

function eventKindLabel(kind: PlatformSecurityEvent['kind']): string {
  if (kind === 'REPORT') return 'USER REPORT';
  if (kind === 'MODERATION') return 'MODERATION';
  return 'ARTWORK PROTECTION';
}

function eventStatusClass(status: string | null): string {
  if (!status) return 'platform-security-event-status-neutral';
  const normalized = status.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return 'platform-security-event-status-' + normalized;
}

function ActivityEvent({ event }: { event: PlatformSecurityEvent }) {
  return (
    <li className="platform-security-activity-item">
      <div className="platform-security-activity-copy">
        <div className="platform-security-activity-meta">
          <span>{eventKindLabel(event.kind)}</span>
          {event.status && (
            <span className={'platform-security-event-status ' + eventStatusClass(event.status)}>
              {event.status.replace(/_/g, ' ')}
            </span>
          )}
        </div>
        <strong>{event.title}</strong>
        <p>{event.description}</p>
      </div>
      <time dateTime={event.occurred_at}>{formatDate(event.occurred_at)}</time>
    </li>
  );
}

function SecurityDashboardContent({ dashboard, onRefresh, refreshing }: {
  dashboard: SecurityDashboard;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const { summary, coverage } = dashboard;

  return (
    <section className="card analytics-security-card platform-security-analysis" aria-labelledby="security-monitoring-title">
      <header className="platform-security-analysis-heading">
        <div>
          <span className="platform-security-kicker">PLATFORM SECURITY</span>
          <h2 id="security-monitoring-title">Security Monitoring</h2>
          <p>Actual protection activity, artwork defenses, and user-submitted abuse reports.</p>
        </div>
        <button
          type="button"
          className="btn btn-ghost platform-security-refresh"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh Security Monitoring"
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      <div className="platform-security-metrics" aria-label="Application security activity">
        <MetricCard
          label="Right-click blocks"
          value={summary.blocked_right_click_all_time}
          detail={summary.blocked_right_click_last_30_days.toLocaleString() + ' in the last 30 days'}
        />
        <MetricCard
          label="Scam reports"
          value={summary.scam_reports_all_time}
          detail={summary.scam_reports_last_30_days.toLocaleString() + ' submitted in the last 30 days'}
          tone={summary.scam_reports_all_time > 0 ? 'warning' : 'default'}
        />
        <MetricCard
          label="Open scam reports"
          value={summary.open_scam_reports}
          detail={summary.in_review_scam_reports.toLocaleString() + ' currently under review'}
          tone={summary.open_scam_reports > 0 ? 'warning' : 'default'}
        />
        <MetricCard
          label="Protection failures"
          value={summary.protection_processing_failed_all_time}
          detail={summary.protection_processing_completed_all_time.toLocaleString() + ' successful processing jobs'}
          tone={summary.protection_processing_failed_all_time > 0 ? 'danger' : 'default'}
        />
      </div>

      <section className="platform-security-ai-note" aria-label="AI crawler monitoring status">
        <div className="platform-security-ai-heading">
          <strong>AI crawler / scraper monitoring</strong>
          <span>NOT INSTRUMENTED</span>
        </div>
        <p>
          AI crawler visits and blocked requests cannot be counted yet because server-side or CDN-level
          crawler detection is not connected to ArtGuard Hub. The existing artwork display shields are
          not a crawler firewall.
        </p>
      </section>

      <section className="platform-security-section" aria-labelledby="security-coverage-title">
        <div className="platform-security-section-heading">
          <div>
            <h3 id="security-coverage-title">Artwork protection coverage</h3>
            <p>Enabled settings across saved artwork protection configurations.</p>
          </div>
          <span className="platform-security-section-count">
            {coverage.ready_protected_artworks.toLocaleString()} ready protected artworks
          </span>
        </div>
        <div className="platform-security-coverage-grid">
          <CoverageCard
            label="Dynamic Cloaking"
            enabled={coverage.dynamic_cloaking_enabled}
            total={coverage.artworks_with_settings}
            detail="Artwork display treatment enabled"
          />
          <CoverageCard
            label="Canvas Tiling Shield"
            enabled={coverage.canvas_tiling_enabled}
            total={coverage.artworks_with_settings}
            detail="Canvas tiling enabled"
          />
          <CoverageCard
            label="Right-click Shield"
            enabled={coverage.right_click_shield_enabled}
            total={coverage.artworks_with_settings}
            detail="Context-menu blocking enabled"
          />
        </div>
        <p className="platform-security-section-footnote">
          These are artwork display controls. They do not provide server-side bot identification or prove that an AI scraper was blocked.
        </p>
      </section>

      <section className="platform-security-section" aria-labelledby="security-reports-title">
        <div className="platform-security-section-heading">
          <div>
            <h3 id="security-reports-title">Scam report queue</h3>
            <p>User-submitted reports, not automated scam-attempt detection.</p>
          </div>
          <span className="platform-security-section-count">
            {summary.open_reports_all_time.toLocaleString()} reports awaiting action
          </span>
        </div>
        <div className="platform-security-report-status-grid">
          <div><strong>{summary.open_scam_reports.toLocaleString()}</strong><span>Open scam reports</span></div>
          <div><strong>{summary.in_review_scam_reports.toLocaleString()}</strong><span>Under review</span></div>
          <div><strong>{summary.resolved_scam_reports.toLocaleString()}</strong><span>Resolved</span></div>
          <div><strong>{summary.dismissed_scam_reports.toLocaleString()}</strong><span>Dismissed</span></div>
        </div>
      </section>

      <section className="platform-security-section" aria-labelledby="security-activity-title">
        <div className="platform-security-section-heading">
          <div>
            <h3 id="security-activity-title">Recent security activity</h3>
            <p>Latest recorded artwork protection and report moderation events.</p>
          </div>
          <span className="platform-security-section-count">{dashboard.events.length} events</span>
        </div>
        {dashboard.events.length === 0 ? (
          <div className="platform-security-empty">No application security activity has been recorded yet.</div>
        ) : (
          <ul className="platform-security-activity-list">
            {dashboard.events.map((event) => <ActivityEvent key={event.id} event={event} />)}
          </ul>
        )}
      </section>

      <footer className="platform-security-footer">
        Updated {formatDate(dashboard.checked_at)}. Counts only include activity recorded by ArtGuard Hub.
        A user-submitted scam report is not a confirmed scam incident.
      </footer>
    </section>
  );
}

export function PlatformSecurityAnalysis() {
  const [dashboard, setDashboard] = useState<SecurityDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      setDashboard(await getPlatformSecurityDashboard());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load Security Monitoring.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  if (loading) {
    return <section className="card analytics-security-card" role="status">Loading Security Monitoring…</section>;
  }
  if (error) {
    return (
      <section className="card analytics-security-card" role="alert">
        <div className="section-title">Security Monitoring</div>
        <p className="t-sm c-mid">{error}</p>
        <button type="button" className="btn btn-ghost" onClick={() => void loadDashboard(true)} disabled={refreshing}>
          Try again
        </button>
      </section>
    );
  }
  if (!dashboard) return null;

  return <SecurityDashboardContent dashboard={dashboard} onRefresh={() => void loadDashboard(true)} refreshing={refreshing} />;
}
