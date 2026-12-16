import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  fetchSessionMe,
  loginWithEmail as apiLoginWithEmail,
  loginWithGooglePopup,
  logoutSession,
  registerWithEmail as apiRegisterWithEmail,
  type AuthResult,
  type AuthSession,
} from '@zb/lib/auth';

interface AuthContextValue {
  session: AuthSession;
  loading: boolean;
  refreshSession: () => Promise<AuthSession>;
  loginWithEmail: (email: string, password: string, totpCode?: string) => Promise<AuthResult>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<AuthResult>;
  loginWithGoogle: () => Promise<AuthResult>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession>({ authenticated: false });
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    const next = await fetchSessionMe();
    setSession(next);
    setLoading(false);
    return next;
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const loginWithEmail = useCallback(async (email: string, password: string, totpCode?: string) => {
    const result = await apiLoginWithEmail({ email, password, totpCode });
    setSession({
      authenticated: result.authenticated,
      email: result.email,
      name: result.name,
      master_admin: result.master_admin,
      admin_role: result.admin_role ?? null,
    });
    return result;
  }, []);

  const registerWithEmail = useCallback(async (name: string, email: string, password: string) => {
    const result = await apiRegisterWithEmail({ name, email, password });
    setSession({
      authenticated: result.authenticated,
      email: result.email,
      name: result.name,
      master_admin: result.master_admin,
      admin_role: result.admin_role ?? null,
    });
    return result;
  }, []);

  const loginWithGoogle = useCallback(async () => {
    const result = await loginWithGooglePopup();
    setSession({
      authenticated: result.authenticated,
      email: result.email,
      name: result.name,
      master_admin: result.master_admin,
      admin_role: result.admin_role ?? null,
    });
    return result;
  }, []);

  const logout = useCallback(async () => {
    await logoutSession();
    setSession({ authenticated: false });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        loading,
        refreshSession,
        loginWithEmail,
        registerWithEmail,
        loginWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
