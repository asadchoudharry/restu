/**
 * Zill Bill Keycloak OIDC Authorization Code + PKCE S256 Client
 *
 * Issuer: https://login.rektrs.com/realms/zillbill
 * Client: zillbill-engine (confidential, PKCE S256 required)
 * Tokens NEVER touch browser JS — exchange happens server-side at POST /api/v1/auth/callback.
 */

export const KEYCLOAK_ISSUER = 'https://login.rektrs.com/realms/zillbill';
export const KEYCLOAK_CLIENT_ID = 'zillbill-engine';
export const PROD_APP_REDIRECT_URI = 'https://app.zillbill.com/';

export const PKCE_STORAGE_KEYS = {
  verifier: 'zillbill.pkce.verifier',
  state: 'zillbill.pkce.state',
  nonce: 'zillbill.pkce.nonce',
  returnTo: 'zillbill.returnTo',
  preferredPlan: 'zillbill.preferredPlan',
} as const;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function generateRandomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

async function computeS256Challenge(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return toBase64Url(new Uint8Array(digest));
}

export function isProductionZillBillDomain(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname.toLowerCase();
  return h === 'zillbill.com' || h.endsWith('.zillbill.com');
}

export function getActiveRedirectUri(): string {
  if (isProductionZillBillDomain()) {
    return PROD_APP_REDIRECT_URI;
  }
  return `${window.location.origin}/`;
}

export function isValidReturnTo(target: string | null | undefined): target is string {
  if (!target) return false;
  const trimmed = target.trim();
  // Safe same-site relative path (never protocol-relative //evil.com)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    return h === 'zillbill.com' || h.endsWith('.zillbill.com');
  } catch {
    return false;
  }
}

export function saveReturnTo(target: string): void {
  if (isValidReturnTo(target)) {
    sessionStorage.setItem(PKCE_STORAGE_KEYS.returnTo, target);
  }
}

export function consumeReturnTo(): string | null {
  const value = sessionStorage.getItem(PKCE_STORAGE_KEYS.returnTo);
  sessionStorage.removeItem(PKCE_STORAGE_KEYS.returnTo);
  return isValidReturnTo(value) ? value : null;
}

export interface PkceSessionBundle {
  code_verifier: string;
  code_challenge: string;
  state: string;
  nonce: string;
  redirect_uri: string;
}

/**
 * Generates fresh 32-byte PKCE verifier, S256 challenge, state, and nonce on every click
 * and persists them into the exact sessionStorage keys required by the specification.
 */
export async function createAndStorePkceBundle(): Promise<PkceSessionBundle> {
  const code_verifier = generateRandomBase64Url(32);
  const code_challenge = await computeS256Challenge(code_verifier);
  const state = generateRandomBase64Url(24);
  const nonce = generateRandomBase64Url(24);
  const redirect_uri = getActiveRedirectUri();

  sessionStorage.setItem(PKCE_STORAGE_KEYS.verifier, code_verifier);
  sessionStorage.setItem(PKCE_STORAGE_KEYS.state, state);
  sessionStorage.setItem(PKCE_STORAGE_KEYS.nonce, nonce);

  return { code_verifier, code_challenge, state, nonce, redirect_uri };
}

export async function buildKeycloakRedirectUrl(mode: 'login' | 'signup'): Promise<string> {
  const pkce = await createAndStorePkceBundle();
  const endpoint = mode === 'signup' ? 'registrations' : 'auth';
  const params = new URLSearchParams({
    client_id: KEYCLOAK_CLIENT_ID,
    response_type: 'code',
    scope: 'openid',
    redirect_uri: PROD_APP_REDIRECT_URI,
    code_challenge: pkce.code_challenge,
    code_challenge_method: 'S256',
    state: pkce.state,
    nonce: pkce.nonce,
  });
  return `${KEYCLOAK_ISSUER}/protocol/openid-connect/${endpoint}?${params.toString()}`;
}

export function readStoredPkce(): {
  verifier: string | null;
  state: string | null;
  nonce: string | null;
} {
  return {
    verifier: sessionStorage.getItem(PKCE_STORAGE_KEYS.verifier),
    state: sessionStorage.getItem(PKCE_STORAGE_KEYS.state),
    nonce: sessionStorage.getItem(PKCE_STORAGE_KEYS.nonce),
  };
}

export function clearStoredPkce(): void {
  sessionStorage.removeItem(PKCE_STORAGE_KEYS.verifier);
  sessionStorage.removeItem(PKCE_STORAGE_KEYS.state);
  sessionStorage.removeItem(PKCE_STORAGE_KEYS.nonce);
}
