import { logOutFirebase, setActiveTenantHeader, signInWithGoogle } from '../../lib/firebase';

export interface AuthSession {
  authenticated: boolean;
  email?: string;
  name?: string;
  master_admin?: boolean;
  admin_role?: 'MASTER_ADMIN' | 'BILLING_OPS' | 'SALES_REP' | 'SUPPORT_ENGINEER' | null;
}

export interface AuthResult extends AuthSession {
  onboarded?: boolean;
}

async function parseAuthResponse(res: Response): Promise<AuthResult> {
  const data = (await res.json().catch(() => ({}))) as {
    authenticated?: boolean;
    onboarded?: boolean;
    error?: string;
    message?: string;
    twoFactorRequired?: boolean;
    user?: {
      email?: string;
      name?: string;
      master_admin?: boolean;
      admin_role?: AuthSession['admin_role'];
    };
  };

  if (!res.ok) {
    const err = new Error(data.message || data.error || `Authentication failed (${res.status}).`) as Error & { code?: string; twoFactorRequired?: boolean };
    err.code = data.error;
    err.twoFactorRequired = Boolean(data.twoFactorRequired || data.error === 'TWO_FACTOR_REQUIRED');
    throw err;
  }

  if (!data.authenticated || !data.user?.email) {
    return { authenticated: false };
  }

  return {
    authenticated: true,
    onboarded: data.onboarded,
    email: data.user.email,
    name: data.user.name || data.user.email,
    master_admin: Boolean(data.user.master_admin),
    admin_role: data.user.admin_role ?? null,
  };
}

export async function fetchSessionMe(): Promise<AuthSession> {
  try {
    const res = await fetch('/api/v1/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { authenticated: false };
    const data = (await res.json()) as {
      authenticated?: boolean;
      user?: {
        email?: string;
        name?: string;
        master_admin?: boolean;
        admin_role?: AuthSession['admin_role'];
      };
    };
    if (!data.authenticated || !data.user?.email) {
      return { authenticated: false };
    }
    return {
      authenticated: true,
      email: data.user.email,
      name: data.user.name || data.user.email,
      master_admin: Boolean(data.user.master_admin),
      admin_role: data.user.admin_role ?? null,
    };
  } catch {
    return { authenticated: false };
  }
}

export async function registerWithEmail(payload: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthResult> {
  const res = await fetch('/api/v1/auth/register', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseAuthResponse(res);
}

export async function loginWithEmail(payload: {
  email: string;
  totpCode?: string;
  password: string;
}): Promise<AuthResult> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseAuthResponse(res);
}

export async function loginWithGooglePopup(): Promise<AuthResult> {
  const cred = await signInWithGoogle();
  const idToken = await cred.user.getIdToken();
  const res = await fetch('/api/v1/auth/google', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  return parseAuthResponse(res);
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // ignore network failure
  }
  try {
    await logOutFirebase();
  } catch {
    // ignore firebase signout error if not logged in with Google
  }
  // PWA-001 & AUD-FE-001: Purge cached API/session responses, volatile session storage & active tenant header on logout
  setActiveTenantHeader('');
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.includes('context') || k.includes('api') || k.includes('rektrs'))
          .map((k) => window.caches.delete(k))
      );
    }
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
  } catch {
    // ignore storage/cache purge errors in restricted contexts
  }
}
