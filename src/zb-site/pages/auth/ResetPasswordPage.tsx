import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/auth/reset-with-token', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Password reset failed.');
      setDone(true);
      setTimeout(() => navigate('/login', { replace: true }), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center px-4 py-12">
      <h1 className="text-2xl font-bold text-[#101820]">Set a new password</h1>
      <p className="mt-2 text-sm text-slate-600">
        This one-time link lets you set a new password for your Zill Bill account.
      </p>
      {done ? (
        <p className="mt-6 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Password updated. Taking you to sign in…
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="reset-new" className="block text-xs font-semibold text-[#101820]">
              New password
            </label>
            <input
              id="reset-new"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              required
            />
          </div>
          <div>
            <label htmlFor="reset-confirm" className="block text-xs font-semibold text-[#101820]">
              Confirm new password
            </label>
            <input
              id="reset-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Repeat the new password"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              required
            />
          </div>
          {error ? (
            <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
          ) : null}
          <button
            type="submit"
            disabled={submitting || !token}
            className="w-full rounded-lg bg-[#101820] px-4 py-3 text-sm font-semibold text-[#C8F546] disabled:opacity-50"
          >
            {submitting ? 'Updating…' : 'Set new password'}
          </button>
          {!token ? (
            <p className="text-sm text-red-700">This reset link is missing its token.</p>
          ) : null}
        </form>
      )}
      <p className="mt-6 text-sm text-slate-600">
        <Link to="/login" className="font-semibold underline">
          Back to sign in
        </Link>
      </p>
    </main>
  );
}
