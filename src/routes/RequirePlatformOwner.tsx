import type { ReactElement } from 'react';
import { Navigate } from 'react-router-dom';
import { usePlatformStaffRole } from '../hooks/usePlatformStaffRole';

export function RequirePlatformOwner({ children }: { children: ReactElement }) {
  const { role, loading, error } = usePlatformStaffRole();
  if (loading) return <div className="card t-sm c-mid" role="status">Checking Founder access…</div>;
  if (error) return <div className="card" role="alert">Founder access could not be verified. Please refresh and try again.</div>;
  return role === 'owner' ? children : <Navigate to="/home" replace />;
}
