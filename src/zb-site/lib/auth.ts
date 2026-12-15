import { logOutFirebase, signInWithGoogle } from '../../lib/firebase';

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
    user?: {
      email?: string;
      name?: string;
      master_admin?: boolean;
      admin_role?: AuthSession['admin_role'];
    };
  };

  if (!res.ok) {
    throw new Error(data.error || `Authentication failed (${res.status}).`);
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
  // PWA-001: Purge any cached authenticated context and terminal session state on logout
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.includes('context') || k.includes('rektrs-api') || k.includes('session'))
          .map((k) => window.caches.delete(k))
      );
    }
  } catch {
    // ignore cache purge errors in restricted browser contexts
  }
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem('rektrs_terminal_client_id');
      window.sessionStorage.removeItem('rektrs_active_tenant');
    }
  } catch {
    // ignore storage errors
  }
}
