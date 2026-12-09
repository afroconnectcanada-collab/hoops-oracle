// Who is signed in. Public pages work without signing in; only /admin needs an admin account.
import { createContext, useContext, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';

const AuthCtx = createContext({ user: null, loading: true, isAdmin: false });

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    base44.auth
      .me()
      .then((me) => alive && setUser(me))
      .catch(() => alive && setUser(null))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);
  const login = () => base44.auth.redirectToLogin(window.location.href);
  const logout = () => base44.auth.logout(window.location.origin);
  return <AuthCtx.Provider value={{ user, loading, login, logout, isAdmin: user?.role === 'admin' }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
