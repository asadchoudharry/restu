import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react';
import { BRAND_ASSETS } from '@zb/data/assets';
import { useAuth } from '@zb/context/AuthContext';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import { getHostContext } from '@zb/lib/host';

interface NativeAuthPageProps {
  mode: 'login' | 'signup';
}

export function NativeAuthPage({ mode }: NativeAuthPageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { loginWithEmail, registerWithEmail, loginWithGoogle } = useAuth();
  const { toast } = useFeedback();
  const host = getHostContext();

  const isSignup = mode === 'signup';
  const selectedPlan = searchParams.get('plan') || '';
  const returnTo = searchParams.get('returnTo') || '';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Phase 15: Forgot Password (SMTP + Sendqon WhatsApp OTP)
  const [forgotMode, setForgotMode] = useState<'NONE' | 'REQUEST' | 'RESET'>('NONE');
  const [resetPhone, setResetPhone] = useState('');
  const [resetChannel, setResetChannel] = useState<'EMAIL' | 'WHATSAPP' | 'BOTH'>('EMAIL');
  const [resetOtp, setResetOtp] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [previewOtpHint, setPreviewOtpHint] = useState<string | null>(null);

  // Phase 15: TOTP 2FA Verification Step
  const [pending2FA, setPending2FA] = useState<{
    email: string;
    result: { master_admin?: boolean; onboarded?: boolean; name?: string; email?: string };
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const routeAfterAuth = (result: { master_admin?: boolean; onboarded?: boolean }) => {
    if (returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//')) {
      navigate(returnTo, { replace: true });
      return;
    }
    if (result.master_admin && !result.onboarded) {
      navigate('/admin', { replace: true });
      return;
    }
    if (result.onboarded) {
      navigate('/dashboard', { replace: true });
      return;
    }
    const planQuery = selectedPlan ? `?plan=${encodeURIComponent(selectedPlan)}` : '';
    navigate(`/onboarding${planQuery}`, { replace: true });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = isSignup
        ? await registerWithEmail(name.trim(), email.trim(), password)
        : await loginWithEmail(email.trim(), password);

      if (!isSignup) {
        const twoFaRes = await fetch(`/api/v1/security-push/2fa/status?email=${encodeURIComponent(email.trim().toLowerCase())}`, { credentials: 'include' });
        if (twoFaRes.ok) {
          const twoFaData = await twoFaRes.json();
          if (twoFaData.enabled) {
            setPending2FA({ email: email.trim().toLowerCase(), result });
            setSubmitting(false);
            return;
          }
        }
      }

      toast.success(
        isSignup ? 'Account created! Let’s set up your restaurant.' : `Welcome back, ${result.name || result.email}.`
      );
      routeAfterAuth(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify2FA = async (e: FormEvent) => {
    e.preventDefault();
    if (!pending2FA) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/security-push/2fa/verify', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pending2FA.email, code: totpCode.trim() }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || 'Invalid 2FA code.');
      toast.success('2FA verified! Welcome back.');
      routeAfterAuth(pending2FA.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '2FA verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/security-push/forgot-password/request', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          phone: resetPhone.trim() || undefined,
          channel: resetChannel,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || 'Unable to send OTP.');
      setPreviewOtpHint(d.previewOtp || null);
      setForgotMode('RESET');
      toast.success('6-digit OTP sent! Enter it below to reset your password.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/security-push/forgot-password/reset', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          otp: resetOtp.trim(),
          newPassword: resetNewPassword,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || 'Password reset failed.');
      toast.success('Password reset successfully! You can now log in.');
      setForgotMode('NONE');
      setResetOtp('');
      setResetNewPassword('');
      setPreviewOtpHint(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      const result = await loginWithGoogle();
      toast.success(`Signed in with Google as ${result.email}.`);
      routeAfterAuth(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setGoogleBusy(false);
    }
  };

  const fillQuickCredentials = (presetEmail: string, presetPassword: string) => {
    setEmail(presetEmail);
    setPassword(presetPassword);
    setError(null);
  };

  return (
    <div className="min-h-[84vh] bg-[#F7F8F3] py-12 px-4 flex items-center justify-center">
      <div className="w-full max-w-[460px] space-y-6">
        <div className="rounded-2xl bg-white border border-[#101820]/12 p-7 sm:p-9 shadow-[0_14px_40px_rgba(16,24,32,0.06)] space-y-6">
          <div className="flex items-center justify-between gap-4">
            <Link to="/" aria-label="Zill Bill Home" className="inline-flex items-center">
              <img src={BRAND_ASSETS.logoPrimary} alt="Zill Bill" className="h-7 w-auto" />
            </Link>
            <span className="text-xs font-mono-tabular text-[#64748B]">
              {pending2FA
                ? '2FA Security Check'
                : forgotMode !== 'NONE'
                  ? 'Password Recovery'
                  : isSignup
                    ? '3-Day Free Trial'
                    : 'Workspace Login'}
            </span>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-red-700"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {pending2FA ? (
            <form onSubmit={handleVerify2FA} className="space-y-4">
              <div className="space-y-1.5">
                <div className="w-10 h-10 rounded-xl bg-[#101820] text-[#C8F546] flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h1 className="text-xl font-bold text-[#101820]">Two-Factor Authentication</h1>
                <p className="text-xs text-[#475569]">
                  Enter the 6-digit code from your Authenticator app (or a recovery code like <code>ZB-XXXX-XXXX</code>) for{' '}
                  <strong>{pending2FA.email}</strong>.
                </p>
              </div>
              <input
                type="text"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="w-full min-h-[44px] px-4 py-2 text-center font-mono text-lg tracking-widest bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
              />
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
              >
                <span>{submitting ? 'Verifying…' : 'Verify & Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPending2FA(null);
                  setTotpCode('');
                }}
                className="w-full text-xs text-[#64748B] hover:text-[#101820] cursor-pointer"
              >
                Back to login
              </button>
            </form>
          ) : forgotMode === 'REQUEST' ? (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="space-y-1">
                <h1 className="text-xl font-bold text-[#101820]">Reset your password</h1>
                <p className="text-xs text-[#475569]">
                  Receive a 6-digit security OTP via SMTP Email, Sendqon WhatsApp, or both.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#101820]">Work Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@restaurant.com"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#101820]">Delivery Channel</label>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  {(['EMAIL', 'WHATSAPP', 'BOTH'] as const).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setResetChannel(ch)}
                      className={`py-2 rounded-lg font-semibold border cursor-pointer ${
                        resetChannel === ch
                          ? 'bg-[#101820] text-[#C8F546] border-[#101820]'
                          : 'bg-[#F7F8F3] text-[#475569] border-[#101820]/12'
                      }`}
                    >
                      {ch}
                    </button>
                  ))}
                </div>
              </div>
              {(resetChannel === 'WHATSAPP' || resetChannel === 'BOTH') && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#101820] inline-flex items-center gap-1">
                    <MessageSquare className="w-3.5 h-3.5 text-emerald-600" /> WhatsApp Phone (Sendqon)
                  </label>
                  <input
                    type="tel"
                    required
                    value={resetPhone}
                    onChange={(e) => setResetPhone(e.target.value)}
                    placeholder="+923001234567"
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>{submitting ? 'Sending OTP…' : 'Send 6-Digit Reset OTP'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setForgotMode('NONE');
                  setError(null);
                }}
                className="w-full inline-flex items-center justify-center gap-1 text-xs font-semibold text-[#64748B] hover:text-[#101820] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Login
              </button>
            </form>
          ) : forgotMode === 'RESET' ? (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="space-y-1">
                <h1 className="text-xl font-bold text-[#101820]">Enter OTP & New Password</h1>
                <p className="text-xs text-[#475569]">
                  Enter the 6-digit code sent to <strong>{email}</strong>.
                </p>
              </div>
              {previewOtpHint && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Dry-Run Preview OTP: <strong className="font-mono">{previewOtpHint}</strong>
                </div>
              )}
              <input
                type="text"
                required
                value={resetOtp}
                onChange={(e) => setResetOtp(e.target.value)}
                placeholder="6-digit OTP"
                className="w-full min-h-[42px] px-3.5 py-2 font-mono text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
              />
              <input
                type="password"
                required
                minLength={8}
                value={resetNewPassword}
                onChange={(e) => setResetNewPassword(e.target.value)}
                placeholder="New password (min 8 chars)"
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
              />
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
              >
                <span>{submitting ? 'Updating…' : 'Update Password'}</span>
              </button>
              <button
                type="button"
                onClick={() => setForgotMode('NONE')}
                className="w-full text-xs text-[#64748B] hover:text-[#101820] cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : (
            <>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-bold text-[#101820]">
                  {isSignup ? 'Start your Zill Bill trial' : 'Log in to Zill Bill'}
                </h1>
                <p className="text-sm text-[#475569] leading-relaxed">
                  {isSignup
                    ? 'Create your restaurant owner account to provision your live POS, Kitchen KDS, Waiter, Pay & ERP workspace.'
                    : 'Sign in with your email and password or Google account to open your dashboard or Super Admin console.'}
                </p>
              </div>

              {/* Native Google Sign-In */}
              <button
                type="button"
                disabled={googleBusy || submitting}
                onClick={() => void handleGoogle()}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-3 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/18 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>{googleBusy ? 'Connecting Google…' : 'Continue with Google'}</span>
              </button>

              <div className="relative flex items-center justify-center">
                <div className="border-t border-[#101820]/10 w-full" />
                <span className="px-3 text-xs text-[#64748B] bg-white whitespace-nowrap">or with email</span>
                <div className="border-t border-[#101820]/10 w-full" />
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {isSignup && (
                  <div className="space-y-1.5">
                    <label htmlFor="auth-name" className="block text-xs font-semibold text-[#101820]">
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="auth-name"
                        type="text"
                        required
                        minLength={2}
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Asad Ahmad"
                        className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg focus:bg-white"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="auth-email" className="block text-xs font-semibold text-[#101820]">
                    Work Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="auth-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@restaurant.com"
                      className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg focus:bg-white"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="auth-password" className="block text-xs font-semibold text-[#101820]">
                      Password
                    </label>
                    {!isSignup && (
                      <button
                        type="button"
                        onClick={() => {
                          setForgotMode('REQUEST');
                          setError(null);
                        }}
                        className="text-xs font-semibold text-[#059669] hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={isSignup ? 8 : 1}
                      autoComplete={isSignup ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={isSignup ? 'At least 8 characters' : 'Enter your password'}
                      className="w-full min-h-[44px] pl-10 pr-11 py-2 text-sm bg-[#F7F8F3] border border-[#101820]/15 rounded-lg focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-[#64748B] hover:text-[#101820] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || googleBusy}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <span>
                    {submitting
                      ? isSignup
                        ? 'Creating Account…'
                        : 'Signing In…'
                      : isSignup
                        ? 'Create Account & Start Trial'
                        : 'Log in'}
                  </span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </form>

              <div className="pt-2 border-t border-[#101820]/10 text-center text-xs text-[#475569]">
                {isSignup ? (
                  <>
                    Already have a Zill Bill account?{' '}
                    <Link
                      to={returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login'}
                      className="font-semibold text-[#101820] hover:underline"
                    >
                      Log in
                    </Link>
                  </>
                ) : (
                  <>
                    New to Zill Bill?{' '}
                    <Link
                      to={selectedPlan ? `/signup?plan=${encodeURIComponent(selectedPlan)}` : '/signup'}
                      className="font-semibold text-[#101820] hover:underline"
                    >
                      Start your 3-day free trial
                    </Link>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {/* Helpful non-production quick credentials & live Demo Restaurant shortcut */}
        {!host.isProductionDomain && (
          <div className="rounded-xl bg-[#101820] text-white p-4 space-y-3 border border-white/10">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#C8F546] uppercase tracking-wider">
                Quick Access Accounts
              </span>
              <Link
                to="/t/rektrs/pos"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#C8F546] hover:underline"
              >
                <Store className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open Live Demo POS</span>
              </Link>
            </div>
            {!isSignup && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fillQuickCredentials('demo@rektrs.com', 'Demo@1234')}
                  className="text-left p-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-white">Demo Owner</div>
                  <div className="text-[11px] font-mono-tabular text-slate-300 truncate">demo@rektrs.com</div>
                </button>
                <button
                  type="button"
                  onClick={() => fillQuickCredentials('admin@zillbill.com', 'Admin@1234')}
                  className="text-left p-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-[#C8F546]">Super Admin</div>
                  <div className="text-[11px] font-mono-tabular text-slate-300 truncate">admin@zillbill.com</div>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
