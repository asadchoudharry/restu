import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

export function TwoFactorSecurityCard({ email }: { email: string }) {
  const { toast } = useFeedback();
  const [enabled, setEnabled] = useState(false);
  const [remainingCodes, setRemainingCodes] = useState(0);
  const [setupSecret, setSetupSecret] = useState('');
  const [otpauthUri, setOtpauthUri] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [verifyCode, setVerifyCode] = useState('');
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!email) return;
    const res = await fetch(`/api/v1/security-push/2fa/status?email=${encodeURIComponent(email)}`, { credentials: 'include' });
    if (res.ok) {
      const d = await res.json();
      setEnabled(Boolean(d.enabled));
      setRemainingCodes(d.remainingRecoveryCodes || 0);
    }
  }, [email]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const startSetup = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/security-push/2fa/setup', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error('Unable to initialize 2FA');
      const d = await res.json();
      setSetupSecret(d.secretBase32);
      setOtpauthUri(d.otpauthUri);
      setRecoveryCodes(d.recoveryCodes || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '2FA setup failed');
    } finally {
      setBusy(false);
    }
  };

  const confirmSetup = async () => {
    if (!verifyCode.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/security-push/2fa/verify', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: verifyCode.trim() }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || 'Invalid 6-digit code');
      setEnabled(true);
      setRemainingCodes(d.remainingRecoveryCodes || 8);
      setSetupSecret('');
      setOtpauthUri('');
      setVerifyCode('');
      toast.success('Authenticator 2FA is now active on your account!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  const disable2FA = async () => {
    setBusy(true);
    try {
      await fetch('/api/v1/security-push/2fa/disable', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      setEnabled(false);
      setSetupSecret('');
      setRecoveryCodes([]);
      toast.info('Two-Factor Authentication disabled.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl bg-white border border-[#101820]/12 p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-[#F7F8F3] text-[#101820]'}`}>
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#101820]">Two-Factor Authentication (TOTP 2FA)</h3>
            <p className="text-xs text-[#64748B]">
              Protect your restaurant owner account with Google Authenticator / Authy + 8 single-use recovery codes.
            </p>
          </div>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
            enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {enabled ? `ENABLED (${remainingCodes} recovery codes)` : 'NOT ENABLED'}
        </span>
      </div>

      {!enabled && !setupSecret && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void startSetup()}
          className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#101820] text-[#C8F546] rounded-lg cursor-pointer"
        >
          <KeyRound className="w-3.5 h-3.5" />
          <span>Set Up Authenticator 2FA</span>
        </button>
      )}

      {setupSecret && (
        <div className="rounded-xl bg-[#F7F8F3] border border-[#101820]/10 p-4 space-y-4 text-xs">
          <div className="space-y-1">
            <div className="font-bold text-[#101820]">Step 1: Add Secret Key to Google Authenticator / Authy</div>
            <div className="flex items-center gap-2">
              <code className="px-3 py-2 rounded-lg bg-white border border-[#101820]/15 font-mono text-xs flex-1 break-all">
                {setupSecret}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(setupSecret);
                  toast.success('2FA secret key copied.');
                }}
                className="px-3 py-2 rounded-lg bg-white border border-[#101820]/15 font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> Copy
              </button>
            </div>
            <div className="text-[11px] text-[#64748B] break-all">URI: {otpauthUri}</div>
          </div>

          {recoveryCodes.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-bold text-[#101820]">Step 2: Save Your 8 Single-Use Recovery Codes</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {recoveryCodes.map((c) => (
                  <div key={c} className="px-2.5 py-1.5 rounded bg-white border border-[#101820]/12 font-mono text-center font-semibold">
                    {c}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="font-bold text-[#101820]">Step 3: Enter 6-Digit Code to Activate</div>
            <div className="flex items-center gap-2">
              <input
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                placeholder="123456 or ZB-XXXX-XXXX"
                className="px-3 py-2 rounded-lg border border-[#101820]/15 bg-white font-mono text-sm w-56"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmSetup()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" /> Verify & Enable
              </button>
            </div>
          </div>
        </div>
      )}

      {enabled && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void disable2FA()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
        >
          <ShieldOff className="w-3.5 h-3.5" /> Disable 2FA
        </button>
      )}
    </div>
  );
}
