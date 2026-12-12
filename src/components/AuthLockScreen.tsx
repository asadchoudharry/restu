import React, { useCallback, useEffect, useState } from 'react';
import { Delete, ShieldCheck, KeyRound, Lock, Globe, Building2 } from 'lucide-react';
import { playBeep } from '../utils/sound.ts';

interface AuthLockScreenProps {
  branchName: string;
  onPinLogin: (pin: string) => Promise<{ ok: boolean; message?: string }>;
  onOidcLogin: (role: 'OWNER' | 'MANAGER' | 'PLATFORM_ADMIN') => Promise<void>;
  onFirebaseLogin: () => Promise<{ ok: boolean; message?: string }>;
}

export const AuthLockScreen: React.FC<AuthLockScreenProps> = ({
  branchName,
  onPinLogin,
  onOidcLogin,
  onFirebaseLogin,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const submitPin = useCallback(
    async (code: string) => {
      setLoading(true);
      const res = await onPinLogin(code);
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
        if (prev.length >= 4) return prev;
        playBeep(760, 60);
        setError(null);
        const next = prev + d;
        if (next.length === 4) {
          void submitPin(next);
        }
        return next;
      });
    },
    [loading, submitPin]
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
      if (e.key >= '0' && e.key <= '9') {
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Escape') {
        handleClear();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDigit, handleBackspace, handleClear]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 md:grid-cols-2">
        {/* Left Panel: Staff PIN Pad */}
        <div className="p-8 border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-6">
              <div>
                <p className="text-xs font-medium text-slate-500">Branch Terminal</p>
                <h2 className="text-xl font-bold text-slate-900">{branchName}</h2>
              </div>
              <Lock className="w-5 h-5 text-slate-400" />
            </div>

            <p className="text-sm text-slate-600 mb-4">
              Cashier, Waiter & Kitchen Staff: Enter 4-digit terminal PIN
            </p>

            {/* PIN Dots */}
            <div className="flex items-center justify-center gap-4 py-4 mb-3 bg-slate-50 border border-slate-200 rounded-lg">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`w-4 h-4 rounded-full transition-colors ${
                    idx < pin.length ? 'bg-emerald-600' : 'bg-slate-200'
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
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
            <span>Demo PINs:</span>
            <button type="button" onClick={() => submitPin('1111')} className="text-emerald-700 font-medium hover:underline cursor-pointer">
              1111 (Cashier Ali)
            </button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => submitPin('2222')} className="text-emerald-700 font-medium hover:underline cursor-pointer">
              2222 (Waiter Hamza)
            </button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => submitPin('3333')} className="text-emerald-700 font-medium hover:underline cursor-pointer">
              3333 (Chef Tariq)
            </button>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => submitPin('9999')} className="text-amber-700 font-medium hover:underline cursor-pointer">
              Test 9999 (R-16 Reject)
            </button>
          </div>
        </div>

        {/* Right Panel: Owner / Manager Rektrs ID */}
        <div className="p-8 bg-slate-50/70 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-emerald-700 font-semibold text-sm mb-3">
              <ShieldCheck className="w-4 h-4" />
              <span>Rektrs ID Federated Sign-In</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 mb-2">
              Owner & Manager Workspace
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed mb-8">
              By security policy (R-16), Owners and Shift Managers authenticate with Rektrs ID rather than terminal PINs. Access Operqon App Store, Double-Entry Ledger, Audit Logs, and Owner Pulse.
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
                className="w-full min-h-[52px] px-5 py-3 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Globe className="w-4 h-4 text-emerald-400" />
                <span>{googleBusy ? 'Verifying Google Account...' : 'Sign in with Google (Firebase Auth)'}</span>
              </button>

              <button
                type="button"
                onClick={() => void onOidcLogin('OWNER')}
                className="w-full min-h-[50px] px-5 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>Sign in with Rektrs ID (Owner · Asad Ahmad)</span>
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void onOidcLogin('MANAGER')}
                  className="min-h-[46px] px-4 py-2.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-medium rounded-lg transition-colors cursor-pointer text-xs"
                >
                  Shift Manager (Bilal Khan)
                </button>
                <button
                  type="button"
                  onClick={() => void onOidcLogin('PLATFORM_ADMIN')}
                  className="min-h-[46px] px-4 py-2.5 bg-white hover:bg-emerald-50 text-emerald-900 border border-emerald-300 font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer text-xs"
                >
                  <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Operqon Platform Admin</span>
                </button>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-slate-200 text-xs text-slate-500">
            Multi-Tenant PostgreSQL Isolation · Dual-Mode RBAC · Offline Edge Outbox
          </div>
        </div>
      </div>
    </div>
  );
};
