import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, zillBillApi } from '../lib/api';
import {
  buildKeycloakRedirectUrl,
  clearStoredPkce,
  consumeReturnTo,
  createAndStorePkceBundle,
  getActiveRedirectUri,
  isProductionZillBillDomain,
  PKCE_STORAGE_KEYS,
  readStoredPkce,
  saveReturnTo,
} from '../lib/auth';
import { useRouter } from '../lib/router';
import type { AuthSession, PackagesResponse, PlanId, RuntimeConfig } from '../types';
import {
  ConfirmDialog,
  type ConfirmDialogRequest,
  type ToastMessage,
  ToastViewport,
} from '../components/UiPrimitives';
import { PreviewAuthModal } from '../components/PreviewAuthModal';

interface ZillBillContextValue {
  session: AuthSession;
  sessionLoading: boolean;
  exchangingAuthCode: boolean;
  authError: string | null;
  runtimeConfig: RuntimeConfig;
  packages: PackagesResponse | null;
  packagesLoading: boolean;
  packagesError: string | null;
  reloadPackages: () => Promise<void>;
  refreshSession: () => Promise<AuthSession>;
  startLogin: (options?: { returnTo?: string }) => Promise<void>;
  startSignup: (options?: { returnTo?: string; preferredPlan?: PlanId }) => Promise<void>;
  logout: () => Promise<void>;
  notify: (text: string, tone?: ToastMessage['tone']) => void;
  confirm: (dialog: ConfirmDialogRequest) => void;
}

const ZillBillContext = createContext<ZillBillContextValue | null>(null);

const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  engineMode: 'preview-fallback',
  publicContactEmail: 'partner@rektrs.com',
  appUrl: 'https://app.zillbill.com',
  marketingUrl: 'https://zillbill.com',
};

export function ZillBillProvider({ children }: { children: React.ReactNode }) {
  const { navigate } = useRouter();
  const [session, setSession] = useState<AuthSession>({ authenticated: false });
  const [sessionLoading, setSessionLoading] = useState(true);
  const [exchangingAuthCode, setExchangingAuthCode] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfig>(DEFAULT_RUNTIME_CONFIG);
  const [packages, setPackages] = useState<PackagesResponse | null>(null);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [packagesError, setPackagesError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogRequest | null>(null);
  const [previewAuthState, setPreviewAuthState] = useState<{
    open: boolean;
    mode: 'login' | 'signup';
    busy: boolean;
  }>({ open: false, mode: 'login', busy: false });

  const callbackRanRef = useRef(false);

  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const confirm = useCallback((dialog: ConfirmDialogRequest) => {
    setConfirmDialog(dialog);
  }, []);

  const reloadPackages = useCallback(async () => {
    setPackagesLoading(true);
    setPackagesError(null);
    try {
      const data = await zillBillApi.getPackages();
      setPackages(data);
    } catch (err) {
      setPackagesError(err instanceof Error ? err.message : 'Unable to load pricing plans.');
    } finally {
      setPackagesLoading(false);
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<AuthSession> => {
    try {
      const me = await zillBillApi.getMe();
      setSession(me);
      return me;
    } catch {
      const loggedOut: AuthSession = { authenticated: false };
      setSession(loggedOut);
      return loggedOut;
    }
  }, []);

  const completeCodeExchange = useCallback(
    async (code: string, state: string) => {
      const stored = readStoredPkce();
      clearStoredPkce();

      if (!stored.state || stored.state !== state || !stored.verifier || !stored.nonce) {
        setAuthError('Sign-in state could not be verified. Please try logging in again.');
        notify('Sign-in verification failed. Please try again.', 'error');
        return;
      }

      setExchangingAuthCode(true);
      setAuthError(null);
      try {
        const result = await zillBillApi.exchangeAuthCallback({
          code,
          code_verifier: stored.verifier,
          redirect_uri: getActiveRedirectUri(),
          nonce: stored.nonce,
        });
        setSession(result);

        const returnTo = consumeReturnTo();
        if (returnTo) {
          if (/^https:\/\//i.test(returnTo)) {
            window.location.assign(returnTo);
          } else {
            navigate(returnTo, { replace: true });
          }
          return;
        }

        // Otherwise GET /api/v1/dashboard decides: onboarded:true -> /dashboard, else /onboarding
        if (result.master_admin && window.location.pathname.startsWith('/admin')) {
          navigate('/admin', { replace: true });
          return;
        }

        const dash = await zillBillApi.getDashboard();
        if (dash.onboarded) {
          navigate('/dashboard', { replace: true });
        } else {
          navigate('/onboarding', { replace: true });
        }
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : 'Unable to complete sign-in. Please try again.';
        setAuthError(msg);
        notify(msg, 'error');
      } finally {
        setExchangingAuthCode(false);
      }
    },
    [navigate, notify]
  );

  // Boot: load runtime config, packages, handle ?code=&state= callback or check session
  useEffect(() => {
    let active = true;
    void reloadPackages();
    void zillBillApi
      .getRuntimeConfig()
      .then((cfg) => {
        if (active) setRuntimeConfig(cfg);
      })
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');

    if (code && state && !callbackRanRef.current) {
      callbackRanRef.current = true;
      // Clean the URL immediately with history.replaceState before exchanging code
      window.history.replaceState({}, '', window.location.pathname || '/');
      void completeCodeExchange(code, state).finally(() => {
        if (active) setSessionLoading(false);
      });
    } else {
      void refreshSession().finally(() => {
        if (active) setSessionLoading(false);
      });
    }

    return () => {
      active = false;
    };
  }, [completeCodeExchange, refreshSession, reloadPackages]);

  const launchKeycloakDirect = useCallback(async (mode: 'login' | 'signup') => {
    const url = await buildKeycloakRedirectUrl(mode);
    window.location.assign(url);
  }, []);

  const startAuthFlow = useCallback(
    async (mode: 'login' | 'signup', options?: { returnTo?: string; preferredPlan?: PlanId }) => {
      if (options?.returnTo) {
        saveReturnTo(options.returnTo);
      }
      if (options?.preferredPlan) {
        sessionStorage.setItem(PKCE_STORAGE_KEYS.preferredPlan, options.preferredPlan);
      }
      // Production hosts or live ENGINE_URL proxy go straight to Keycloak without any intermediate screen
      if (isProductionZillBillDomain() || runtimeConfig.engineMode === 'proxy') {
        await launchKeycloakDirect(mode);
        return;
      }
      // Preview fallback host opens the local PKCE S256 bridge modal
      setPreviewAuthState({ open: true, mode, busy: false });
    },
    [launchKeycloakDirect, runtimeConfig.engineMode]
  );

  const startLogin = useCallback(
    (options?: { returnTo?: string }) => startAuthFlow('login', options),
    [startAuthFlow]
  );

  const startSignup = useCallback(
    (options?: { returnTo?: string; preferredPlan?: PlanId }) => startAuthFlow('signup', options),
    [startAuthFlow]
  );

  const handlePreviewPersona = useCallback(
    async (
      persona: 'new_customer' | 'returning_customer' | 'master_admin',
      custom?: { email: string; name: string }
    ) => {
      setPreviewAuthState((prev) => ({ ...prev, busy: true }));
      try {
        const pkce = await createAndStorePkceBundle();
        const authResult = await zillBillApi.previewAuthorize({
          persona,
          email: custom?.email,
          name: custom?.name,
          code_challenge: pkce.code_challenge,
          state: pkce.state,
          nonce: pkce.nonce,
          redirect_uri: pkce.redirect_uri,
        });
        setPreviewAuthState({ open: false, mode: 'login', busy: false });
        if (persona === 'master_admin' && !sessionStorage.getItem(PKCE_STORAGE_KEYS.returnTo)) {
          saveReturnTo('/admin');
        }
        await completeCodeExchange(authResult.code, authResult.state);
        notify('Signed in successfully.', 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Preview authentication failed.';
        notify(msg, 'error');
        setPreviewAuthState((prev) => ({ ...prev, busy: false }));
      }
    },
    [completeCodeExchange, notify]
  );

  const logout = useCallback(async () => {
    try {
      await zillBillApi.logout();
    } catch {
      // Clear local session state even if network hiccups
    }
    setSession({ authenticated: false });
    notify('You have been logged out.', 'info');
    navigate('/');
  }, [navigate, notify]);

  const value = useMemo<ZillBillContextValue>(
    () => ({
      session,
      sessionLoading,
      exchangingAuthCode,
      authError,
      runtimeConfig,
      packages,
      packagesLoading,
      packagesError,
      reloadPackages,
      refreshSession,
      startLogin,
      startSignup,
      logout,
      notify,
      confirm,
    }),
    [
      session,
      sessionLoading,
      exchangingAuthCode,
      authError,
      runtimeConfig,
      packages,
      packagesLoading,
      packagesError,
      reloadPackages,
      refreshSession,
      startLogin,
      startSignup,
      logout,
      notify,
      confirm,
    ]
  );

  return (
    <ZillBillContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
      <PreviewAuthModal
        open={previewAuthState.open}
        mode={previewAuthState.mode}
        busy={previewAuthState.busy}
        onClose={() => setPreviewAuthState((p) => ({ ...p, open: false }))}
        onSelectPersona={handlePreviewPersona}
        onOpenRealKeycloak={() => launchKeycloakDirect(previewAuthState.mode)}
      />
    </ZillBillContext.Provider>
  );
}

export function useZillBill(): ZillBillContextValue {
  const ctx = useContext(ZillBillContext);
  if (!ctx) throw new Error('useZillBill must be used inside ZillBillProvider');
  return ctx;
}
