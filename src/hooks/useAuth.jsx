// Who is signed in and whether they have HoopMetrics Pro.
// Public pages work without signing in; Pro data comes from the proData backend function.
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { clearCache } from '@/lib/data';

const NO_ACCESS = { pro: false, admin: false, plan: null, expiresAt: null };
const AuthCtx = createContext({ user: null, loading: true, isAdmin: false, access: NO_ACCESS, isPro: false });

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [access, setAccess] = useState(NO_ACCESS);
  const [passes, setPasses] = useState([]);
  const [loading, setLoading] = useState(true);

  const refreshAccess = useCallback(async () => {
    try {
      const res = await base44.functions.invoke('billing', { action: 'me' });
      setAccess(res.data?.access || NO_ACCESS);
      setPasses(res.data?.passes || []);
      clearCache();
      return res.data?.access || NO_ACCESS;
    } catch {
      setAccess(NO_ACCESS);
      return NO_ACCESS;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const me = await base44.auth.me();
        if (!alive) return;
        setUser(me);
        await refreshAccess();
      } catch {
        if (alive) setUser(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [refreshAccess]);

  const login = (next) => base44.auth.redirectToLogin(next || window.location.href);
  const logout = () => base44.auth.logout(window.location.origin);
  const isAdmin = user?.role === 'admin';
  return (
    <AuthCtx.Provider value={{ user, loading, login, logout, isAdmin, access, passes, isPro: !!access.pro || isAdmin, refreshAccess, setAccess }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
