import React, { useCallback, useEffect, useState } from 'react';
import {
  Delete,
  FlaskConical,
  Globe,
  KeyRound,
  Lock,
  PlusCircle,
  ShieldCheck,
} from 'lucide-react';
import { playBeep } from '../utils/sound.ts';

interface AuthLockScreenProps {
  branchName: string;
  isSandbox?: boolean;
  onPinLogin: (pin: string, branchId?: string) => Promise<{ ok: boolean; message?: string }>;
  onPasswordLogin?: (username: string, password: string, branchId?: string) => Promise<{ ok: boolean; message?: string }>;
  onOidcLogin: (
    role: 'OWNER' | 'MANAGER' | 'PLATFORM_ADMIN',
    credentialPin?: string
  ) => Promise<{ ok: boolean; message?: string }>;
  onFirebaseLogin: () => Promise<{ ok: boolean; message?: string }>;
  onOpenOnboarding?: () => void;
  onSwitchSandbox?: (enterSandbox: boolean) => Promise<void>;
}

export const AuthLockScreen: React.FC<AuthLockScreenProps> = ({
  branchName,
  isSandbox = false,
  onPinLogin,
  onPasswordLogin,
  onOidcLogin,
  onFirebaseLogin,
  onOpenOnboarding,
  onSwitchSandbox,
}) => {
  const [pin, setPin] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [switchingSandbox, setSwitchingSandbox] = useState(false);
  const [loginMode, setLoginMode] = useState<'PIN' | 'PASSWORD'>('PIN');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState('branch-main');
  const [branches, setBranches] = useState<Array<{ id: string; branchCode: string; branchName: string }>>([]);
  const [authPolicy, setAuthPolicy] = useState({
    pinLoginEnabled: true,
    passwordLoginEnabled: true,
    requireBranchOnLogin: true,
    productionStrictNoSandbox: false,
  });

  useEffect(() => {
    void fetch('/api/v1/auth/policy')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.ok) return;
        if (data.policy) {
          setAuthPolicy(data.policy);
          if (!data.policy.pinLoginEnabled && data.policy.passwordLoginEnabled) {
            setLoginMode('PASSWORD');
          }
        }
        if (Array.isArray(data.branches) && data.branches.length > 0) {
          setBranches(data.branches);
          setSelectedBranchId(data.branches[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const submitPin = useCallback(
    async (code: string) => {
      if (code.length < 4) return;
      setLoading(true);
      setError(null);
      const res = await onPinLogin(code, selectedBranchId);
      setLoading(false);
      if (!res.ok) {
        playBeep(260, 180);
        setError(res.message || 'Invalid staff PIN');
        setPin('');
      } else {
        playBeep(1040, 110);
      }
    },
    [onPinLogin]
  );

  const handleDigit = useCallback(
    (d: string) => {
      if (loading) return;
      setPin((prev) => {
        if (prev.length >= 6) return prev;
        playBeep(760, 60);
        setError(null);
        const next = prev + d;
        // Auto-submit on 4 digits in Sandbox mode for quick touch flow
        if (isSandbox && next.length === 4) {
          void submitPin(next);
        }
        return next;
      });
    },
    [loading, isSandbox, submitPin]
  );

  const handleBackspace = useCallback(() => {
    setPin((prev) => prev.slice(0, -1));
    setError(null);
  }, []);

  const handleClear = useCallback(() => {
    setPin('');
    setError(null);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key >= '0' && e.key <= '9') {
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Escape') {
        handleClear();
      } else if (e.key === 'Enter' && pin.length >= 4) {
        void submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDigit, handleBackspace, handleClear, pin, submitPin]);

  const handleAdminPasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adminPasscode.trim().length < 4) {
      setError('Enter your 4 to 6 digit Owner or Manager passcode.');
      return;
    }
    setLoading(true);
    setError(null);
    const res = await onOidcLogin('OWNER', adminPasscode.trim());
    setLoading(false);
    if (!res.ok) {
      playBeep(260, 180);
      setError(res.message || 'Invalid Owner or Manager passcode.');
      setAdminPasscode('');
    } else {
      playBeep(1040, 110);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4 sm:p-6">
      {isSandbox && (
        <div className="w-full max-w-4xl mb-4 px-4 py-2.5 bg-amber-50 border border-amber-300 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
          <div className="flex items-center gap-2 font-semibold">
            <FlaskConical className="w-4 h-4 text-amber-700 shrink-0" />
            <span>Training Sandbox Active — Isolated practice branch with sample menu &amp; training PINs.</span>
          </div>
          {onSwitchSandbox && !authPolicy.productionStrictNoSandbox && (
            <button
              type="button"
              disabled={switchingSandbox}
              onClick={async () => {
                setSwitchingSandbox(true);
                try {
                  await onSwitchSandbox(false);
                } finally {
                  setSwitchingSandbox(false);
                }
              }}
              className="px-2.5 py-1 rounded-md bg-white border border-amber-400 text-amber-950 font-semibold hover:bg-amber-100 cursor-pointer"
            >
              {switchingSandbox ? 'Switching...' : 'Exit to Production'}
            </button>
          )}
        </div>
      )}

      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 md:grid-cols-2">
        {/* Left Panel: Staff PIN Pad */}
        <div className="p-8 border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-6">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {isSandbox ? 'Training Sandbox Terminal' : 'Production Branch Terminal'}
                </p>
                <h2 className="text-xl font-bold text-slate-900">{branchName}</h2>
              </div>
              <Lock className="w-5 h-5 text-slate-400" />
            </div>

            {authPolicy.requireBranchOnLogin && branches.length > 0 && (
              <div className="mb-3">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Select Branch
                </label>
                <select
                  value={selectedBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-900"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.branchName} ({b.branchCode})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {authPolicy.pinLoginEnabled && authPolicy.passwordLoginEnabled && onPasswordLogin && (
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl mb-3">
                <button
                  type="button"
                  onClick={() => { setLoginMode('PIN'); setError(null); }}
                  className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                    loginMode === 'PIN' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Staff PIN
                </button>
                <button
                  type="button"
                  onClick={() => { setLoginMode('PASSWORD'); setError(null); }}
                  className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                    loginMode === 'PASSWORD' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Username &amp; Password
                </button>
              </div>
            )}

            {loginMode === 'PASSWORD' && authPolicy.passwordLoginEnabled && onPasswordLogin ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setLoading(true);
                  setError(null);
                  try {
                    const res = await onPasswordLogin(username, password, selectedBranchId);
                    if (!res.ok) setError(res.message || 'Invalid username or password.');
                  } finally {
                    setLoading(false);
                  }
                }}
                className="space-y-3 my-2"
              >
                <input
                  required
                  autoComplete="username"
                  placeholder="Staff Username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-200 bg-white text-sm"
                />
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-200 bg-white text-sm"
                />
                {error && (
                  <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700">
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-semibold cursor-pointer"
                >
                  {loading ? 'Signing In...' : 'Sign In with Username & Password'}
                </button>
              </form>
            ) : (
              <>
            <p className="text-sm text-slate-600 mb-4">
              Cashier, Waiter &amp; Kitchen Staff: Enter 4–6 digit terminal PIN
            </p>

            {/* PIN Indicator */}
            <div className="flex items-center justify-center gap-3 py-4 mb-3 bg-slate-50 border border-slate-200 rounded-lg">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className={`w-3.5 h-3.5 rounded-sm transition-colors ${
                    idx < pin.length
                      ? 'bg-emerald-600'
                      : idx < 4
                        ? 'bg-slate-200'
                        : 'bg-slate-100 border border-slate-200'
                  }`}
                />
              ))}
            </div>

            {error && (
              <div className="mb-4 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            {/* Oversized Touch Keypad */}
            <div className="grid grid-cols-3 gap-2.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => handleDigit(digit)}
                  className="h-14 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 text-xl font-semibold text-slate-900 tabular-nums transition-colors cursor-pointer"
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={handleClear}
                className="h-14 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-medium text-slate-700 cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => handleDigit('0')}
                className="h-14 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 text-xl font-semibold text-slate-900 tabular-nums cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                onClick={handleBackspace}
                aria-label="Backspace"
                className="h-14 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>

            {!isSandbox && (
              <button
                type="button"
                disabled={loading || pin.length < 4}
                onClick={() => void submitPin(pin)}
                className="mt-3 w-full h-11 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {loading ? 'Verifying PIN...' : 'Unlock Staff Terminal'}
              </button>
            )}
              </>
            )}
          </div>

          {(
            <div className="mt-6 pt-4 border-t border-slate-100 text-xs text-slate-500">
              PINs are hashed with scrypt and locked for 15 minutes after 5 failed attempts.
            </div>
          )}
        </div>

        {/* Right Panel: Owner / Manager Auth & Branch Setup */}
        <div className="p-8 bg-slate-50/70 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-emerald-700 font-semibold text-sm mb-3">
              <ShieldCheck className="w-4 h-4" />
              <span>Rektrs ID Management Sign-In</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 mb-2">
              Owner &amp; Manager Workspace
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              {isSandbox
                ? 'Explore the full Owner Pulse, Accounting Ledger, Recipe Costing, and Integrations in isolated Sandbox Mode.'
                : 'Authenticate with Google (Firebase Auth) or your branch Owner/Manager passcode to manage shifts, inventory, integrations, and accounting.'}
            </p>

            <div className="space-y-3">
              <button
                type="button"
                disabled={googleBusy}
                onClick={async () => {
                  setGoogleBusy(true);
                  setError(null);
                  const res = await onFirebaseLogin();
                  setGoogleBusy(false);
                  if (!res.ok) setError(res.message || 'Google Sign-In failed.');
                }}
                className="w-full min-h-[48px] px-5 py-3 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50 text-sm"
              >
                <Globe className="w-4 h-4 text-emerald-400" />
                <span>{googleBusy ? 'Verifying Google Account...' : 'Sign in with Google'}</span>
              </button>

              {(
                <form onSubmit={handleAdminPasscodeSubmit} className="pt-2 space-y-2.5 border-t border-slate-200">
                  <label className="block text-xs font-semibold text-slate-700">
                    Owner / Manager Passcode
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value.replace(/\D/g, ''))}
                      placeholder="4–6 digit passcode"
                      className="flex-1 h-10 px-3 bg-white border border-slate-300 rounded-lg text-sm font-mono tabular-nums focus:outline-none focus:border-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={loading || adminPasscode.length < 4}
                      className="px-4 h-10 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                    >
                      Sign In
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Branch Setup & Sandbox Switcher */}
            <div className="mt-6 pt-5 border-t border-slate-200 flex flex-wrap gap-2">
              {onOpenOnboarding && (
                <button
                  type="button"
                  onClick={onOpenOnboarding}
                  className="flex-1 min-w-[160px] px-3 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Setup New Production Branch</span>
                </button>
              )}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200 text-xs text-slate-500">
            Tenant-Isolated Cloud SQL · Dual-Mode RBAC · Offline Edge Outbox
          </div>
        </div>
      </div>
    </div>
  );
};
