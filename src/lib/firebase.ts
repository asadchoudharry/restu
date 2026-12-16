import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const envMeta = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
const resolvedFirebaseConfig = {
  ...firebaseConfig,
  ...(envMeta.VITE_FIREBASE_API_KEY ? { apiKey: envMeta.VITE_FIREBASE_API_KEY } : {}),
  ...(envMeta.VITE_FIREBASE_AUTH_DOMAIN ? { authDomain: envMeta.VITE_FIREBASE_AUTH_DOMAIN } : {}),
  ...(envMeta.VITE_FIREBASE_PROJECT_ID ? { projectId: envMeta.VITE_FIREBASE_PROJECT_ID } : {}),
  ...(envMeta.VITE_FIREBASE_STORAGE_BUCKET ? { storageBucket: envMeta.VITE_FIREBASE_STORAGE_BUCKET } : {}),
  ...(envMeta.VITE_FIREBASE_MESSAGING_SENDER_ID
    ? { messagingSenderId: envMeta.VITE_FIREBASE_MESSAGING_SENDER_ID }
    : {}),
  ...(envMeta.VITE_FIREBASE_APP_ID ? { appId: envMeta.VITE_FIREBASE_APP_ID } : {}),
};

const app = getApps().length ? getApp() : initializeApp(resolvedFirebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOutFirebase = async () => {
  memoryTenantId = '';
  memorySessionToken = null;
  await signOut(auth);
};

let memorySessionToken: string | null = null;
let memoryTenantId: string = '';

export function setMemorySessionToken(token: string | null) {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export function setActiveTenantHeader(tenantId: string | null) {
  memoryTenantId = tenantId?.trim() ?? '';
}

export function getActiveTenantHeader(): string {
  return memoryTenantId;
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (memoryTenantId && !headers.has('X-Rektrs-Tenant')) {
    headers.set('X-Rektrs-Tenant', memoryTenantId);
  }
  try {
    const cid = sessionStorage.getItem('rektrs_terminal_client_id');
    if (cid) headers.set('X-Rektrs-Client-Id', cid);
  } catch {
    // ignore storage errors
  }

  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  } else {
    try {
      await auth.authStateReady();
      if (auth.currentUser) {
        const idToken = await auth.currentUser.getIdToken();
        headers.set('Authorization', `Bearer ${idToken}`);
      }
    } catch {
      // Proceed unauthenticated for public/login routes
    }
  }

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(input, { ...init, headers });
}

let interceptorInstalled = false;

export function installApiFetchInterceptor() {
  if (interceptorInstalled || typeof window === 'undefined') return;
  interceptorInstalled = true;

  const nativeFetch = window.fetch.bind(window);
  const wrappedFetch: typeof window.fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
    if (urlStr.startsWith('/api/v1/')) {
      const headers = new Headers(
        init?.headers || (input instanceof Request ? input.headers : undefined)
      );
      if (!headers.has('X-Rektrs-Tenant') && memoryTenantId) {
        headers.set('X-Rektrs-Tenant', memoryTenantId);
      }
      if (!headers.has('X-Rektrs-Client-Id')) {
        try {
          const cid = sessionStorage.getItem('rektrs_terminal_client_id');
          if (cid) headers.set('X-Rektrs-Client-Id', cid);
        } catch {
          // ignore
        }
      }
      if (!headers.has('Authorization')) {
        if (memorySessionToken) {
          headers.set('Authorization', `Bearer ${memorySessionToken}`);
        } else if (auth.currentUser) {
          try {
            const idToken = await auth.currentUser.getIdToken();
            headers.set('Authorization', `Bearer ${idToken}`);
          } catch {
            // ignore token fetch failure on public endpoints
          }
        }
      }
      return nativeFetch(input, { ...init, credentials: init?.credentials ?? 'same-origin', headers });
    }
    return nativeFetch(input, init);
  };

  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (!desc || desc.writable) {
      window.fetch = wrappedFetch;
    } else if (desc.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        writable: true,
        configurable: true,
      });
    }
    // If window.fetch is non-writable and non-configurable (sandboxed iframe),
    // server-side HttpOnly session cookies still authenticate every /api/v1/* request.
  } catch {
    // Gracefully fall back to native fetch + HttpOnly session cookies
  }
}

