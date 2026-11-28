import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ScreenShell } from '../components/ui/ScreenShell';
import { IconButton } from '../components/ui/IconButton';
import {
  appointPlatformStaff,
  listPlatformStaff,
  listPlatformStaffAudit,
  revokePlatformStaff,
  type PlatformStaffMember,
  type PlatformStaffRole,
} from '../lib/platformStaff';
import './StaffManagementPage.css';

type AppointedStaffRole = Exclude<PlatformStaffRole, 'owner'>;

function formatDate(value: string | null): string {
  if (!value) return 'Not available';
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function readableError(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return fallback;
}

function displayIdentity(email: string | null, username: string | null): string {
  if (username) return `@${username}${email ? ` · ${email}` : ''}`;
  return email ?? 'Unavailable';
}

export function StaffManagementPage() {
  const navigate = useNavigate();
  const [staff, setStaff] = useState<PlatformStaffMember[]>([]);
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof listPlatformStaffAudit>>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const [search, setSearch] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AppointedStaffRole>('admin');
  const [appointmentReason, setAppointmentReason] = useState('');
  const [revokingStaff, setRevokingStaff] = useState<PlatformStaffMember>();
  const [revocationReason, setRevocationReason] = useState('');

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const [nextStaff, nextAudit] = await Promise.all([
        listPlatformStaff(),
        listPlatformStaffAudit(),
      ]);
      setStaff(nextStaff);
      setAudit(nextAudit);
    } catch (loadError) {
      setError(readableError(loadError, 'Could not load platform staff.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const filteredStaff = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return staff;
    return staff.filter((member) => [
      member.email,
      member.username,
      member.display_name,
      member.staff_role,
      member.status,
    ].some((value) => value?.toLowerCase().includes(query)));
  }, [search, staff]);

  const handleAppoint = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanEmail = email.trim();
    const cleanReason = appointmentReason.trim();
    if (!cleanEmail || !cleanReason || busy) return;
    if (!window.confirm(`Appoint ${cleanEmail} as ${role === 'admin' ? 'Admin' : 'Moderator'}?`)) return;

    setBusy(true);
    setError(undefined);
    setSuccess(undefined);
    try {
      await appointPlatformStaff(cleanEmail, role, cleanReason);
      setEmail('');
      setAppointmentReason('');
      setSuccess(`${cleanEmail} was appointed as ${role === 'admin' ? 'Admin' : 'Moderator'}.`);
      await loadStaff();
    } catch (actionError) {
      setError(readableError(actionError, 'Could not appoint this account.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokingStaff || busy) return;
    const cleanReason = revocationReason.trim();
    if (!cleanReason) {
      setError('A revocation reason is required.');
      return;
    }
    if (!window.confirm(`Revoke ${revokingStaff.email}'s ${revokingStaff.staff_role} access?`)) return;

    setBusy(true);
    setError(undefined);
    setSuccess(undefined);
    try {
      await revokePlatformStaff(revokingStaff.staff_user_id, cleanReason);
      setSuccess(`${revokingStaff.email}'s staff access was revoked.`);
      setRevokingStaff(undefined);
      setRevocationReason('');
      await loadStaff();
    } catch (actionError) {
      setError(readableError(actionError, 'Could not revoke this staff membership.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenShell
      header={
        <div className="px-hd row-between">
          <div className="row gap-10">
            <IconButton icon="chevron-l" onClick={() => navigate('/profile/settings')} ariaLabel="Back to Settings" />
            <span className="h-title" style={{ fontSize: 19 }}>Staff Management</span>
          </div>
        </div>
      }
    >
      <main className="platform-staff-page">
        <div className="card platform-staff-notice">
          Founder / Owner access is permanent. Admins and Moderators can review platform workflows but cannot manage staff.
        </div>

        {error && <div className="card platform-staff-error" role="alert">{error}</div>}
        {success && <div className="card platform-staff-success" role="status">{success}</div>}

        <section className="card platform-staff-appointment" aria-labelledby="platform-staff-appoint-title">
          <h2 id="platform-staff-appoint-title">Appoint staff</h2>
          <p>Only existing, confirmed accounts can be appointed. No account or invitation will be created.</p>
          <form onSubmit={(event) => void handleAppoint(event)}>
            <label>
              <span className="field-label">Registered account email</span>
              <input
                className="input-field"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={busy}
              />
            </label>
            <label>
              <span className="field-label">Staff role</span>
              <select className="input-field" value={role} onChange={(event) => setRole(event.target.value as AppointedStaffRole)} disabled={busy}>
                <option value="admin">Admin</option>
                <option value="moderator">Moderator</option>
              </select>
            </label>
            <label className="platform-staff-wide">
              <span className="field-label">Appointment reason</span>
              <textarea
                className="textarea-field"
                value={appointmentReason}
                maxLength={2000}
                onChange={(event) => setAppointmentReason(event.target.value)}
                required
                disabled={busy}
              />
            </label>
            <button type="submit" className="btn btn-primary btn-sm platform-staff-wide" disabled={busy || !email.trim() || !appointmentReason.trim()}>
              {busy ? 'Saving…' : 'Confirm appointment'}
            </button>
          </form>
        </section>

        <section className="platform-staff-list-section" aria-labelledby="platform-staff-list-title">
          <div className="row-between gap-10">
            <h2 id="platform-staff-list-title">Staff and membership status</h2>
            <button type="button" className="link-sm" onClick={() => void loadStaff()} disabled={loading || busy}>Refresh</button>
          </div>
          <label>
            <span className="field-label">Search by email or username</span>
            <input
              className="input-field"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search staff"
            />
          </label>

          {loading && <div className="card t-sm c-mid" role="status">Loading staff…</div>}
          {!loading && !error && filteredStaff.length === 0 && (
            <div className="card t-sm c-mid" role="status">No staff members match this search.</div>
          )}
          {!loading && filteredStaff.map((member) => (
            <article className="card platform-staff-member" key={member.staff_user_id}>
              <div className="row-between gap-10">
                <div>
                  <h3>{member.display_name || member.email}</h3>
                  <div className="t-xs c-low">{displayIdentity(member.email, member.username)}</div>
                </div>
                <div className="platform-staff-badges">
                  <span className={`badge ${member.status === 'active' ? 'badge-accent' : 'badge-warning'}`}>{member.status}</span>
                  <span className="badge">{member.staff_role === 'owner' ? 'Founder / Owner' : member.staff_role}</span>
                </div>
              </div>
              <dl className="platform-staff-facts">
                <div><dt>Appointed</dt><dd>{formatDate(member.appointed_at)}</dd></div>
                <div><dt>Appointed by</dt><dd>{member.appointed_by_username ? `@${member.appointed_by_username}` : member.appointed_by_email}</dd></div>
                {member.revoked_at && <div><dt>Revoked</dt><dd>{formatDate(member.revoked_at)}</dd></div>}
                {member.revoked_by_email && <div><dt>Revoked by</dt><dd>{member.revoked_by_username ? `@${member.revoked_by_username}` : member.revoked_by_email}</dd></div>}
              </dl>
              {member.revocation_reason && <p className="platform-staff-reason">Revocation reason: {member.revocation_reason}</p>}
              {member.staff_role === 'owner' ? (
                <div className="platform-staff-protected" role="note">Founder membership is permanent; no removal or demotion control is available.</div>
              ) : member.status === 'active' && revokingStaff?.staff_user_id === member.staff_user_id ? (
                <div className="platform-staff-revoke-form">
                  <label>
                    <span className="field-label">Revocation reason (required)</span>
                    <textarea
                      className="textarea-field"
                      value={revocationReason}
                      maxLength={2000}
                      onChange={(event) => setRevocationReason(event.target.value)}
                      required
                      disabled={busy}
                    />
                  </label>
                  <div className="platform-staff-actions">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleRevoke()} disabled={busy || !revocationReason.trim()}>
                      {busy ? 'Revoking…' : 'Confirm revocation'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setRevokingStaff(undefined); setRevocationReason(''); }} disabled={busy}>Cancel</button>
                  </div>
                </div>
              ) : member.status === 'active' ? (
                <div className="platform-staff-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setRevokingStaff(member); setRevocationReason(''); setError(undefined); }}>
                    Revoke access
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </section>

        <section className="platform-staff-audit-section" aria-labelledby="platform-staff-audit-title">
          <h2 id="platform-staff-audit-title">Appointment and revocation history</h2>
          {audit.length === 0 && !loading && <div className="card t-sm c-mid">No staff actions recorded.</div>}
          {audit.map((event) => (
            <article className="card platform-staff-audit-event" key={event.event_id}>
              <div className="row-between gap-10">
                <strong>{event.action === 'appointed' ? 'Appointment' : 'Revocation'} · {event.staff_role}</strong>
                <span className="t-xs c-low">{formatDate(event.created_at)}</span>
              </div>
              <div className="t-xs c-low">
                {displayIdentity(event.target_email, event.target_username)}
                {' · acted by '}
                {displayIdentity(event.actor_email, event.actor_username)}
              </div>
              <p>{event.reason}</p>
            </article>
          ))}
        </section>
      </main>
    </ScreenShell>
  );
}
