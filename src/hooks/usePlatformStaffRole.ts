import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { getMyPlatformStaffRole, type PlatformStaffRole } from '../lib/platformStaff';

export function usePlatformStaffRole() {
  const { user } = useAuth();
  const [staffState, setStaffState] = useState<{
    userId: string | null;
    role: PlatformStaffRole | null;
    loading: boolean;
    error: unknown | null;
  }>({ userId: null, role: null, loading: false, error: null });

  useEffect(() => {
    let active = true;
    if (!user) {
      setStaffState({ userId: null, role: null, loading: false, error: null });
      return () => {
        active = false;
      };
    }

    setStaffState({ userId: user.id, role: null, loading: true, error: null });
    void getMyPlatformStaffRole()
      .then((nextRole) => {
        if (active) setStaffState({ userId: user.id, role: nextRole, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (active) setStaffState({ userId: user.id, role: null, loading: false, error });
      });

    return () => {
      active = false;
    };
  }, [user?.id]);

  const loading = Boolean(user) && (staffState.userId !== user?.id || staffState.loading);
  return {
    role: staffState.userId === user?.id ? staffState.role : null,
    loading,
    error: staffState.userId === user?.id ? staffState.error : null,
  };
}
