import { useEffect, useState } from 'react';
import { KeyRound, Mail, Save, ShieldCheck, UserRound } from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useAuth } from '@zb/context/AuthContext';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

export function AdminProfilePage() {
  const { session, refreshSession } = useAuth();
  const { toast } = useFeedback();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(session.name || '');
    setEmail(session.email || '');
  }, [session.name, session.email]);

  async function save() {
    if (next && next !== confirm) { toast.error('New passwords do not match.'); return; }
    if (next && next.length < 8) { toast.error('New password must be at least 8 characters.'); return; }
    setSaving(true);
    try {
      const res = await fetch('/api/v1/auth/profile', {
        method: 'PATCH', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), currentPassword: current, newPassword: next || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Profile could not be saved.');
      setCurrent(''); setNext(''); setConfirm('');
      await refreshSession();
      toast.success('Profile saved.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Profile could not be saved.');
    } finally { setSaving(false); }
  }

  const input = 'w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 py-2.5 text-sm text-[#101820] outline-none focus:border-[#101820]/40 focus:ring-2 focus:ring-[#C8F546]/50';
  return (
    <AdminLayout title="My Profile" subtitle="Edit your Super Admin name, login email and password.">
      <div className="grid gap-5 lg:grid-cols-[320px_1fr] items-start">
        <section className="rounded-2xl bg-[#101820] text-white p-6 space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#C8F546] text-[#101820] flex items-center justify-center"><UserRound className="w-7 h-7" /></div>
          <div><h2 className="text-lg font-bold">{session.name || 'Master Admin'}</h2><p className="text-sm text-slate-300 break-all">{session.email}</p></div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C8F546]/15 text-[#C8F546] px-3 py-1 text-xs font-semibold"><ShieldCheck className="w-3.5 h-3.5" />{session.admin_role || 'MASTER_ADMIN'}</span>
          <p className="text-xs leading-relaxed text-slate-400">Your current password is required to change your login email or password. Your session refreshes automatically after saving.</p>
        </section>
        <section className="rounded-2xl bg-white border border-[#101820]/10 p-5 sm:p-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm font-semibold">Full name<input className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
            <label className="space-y-1.5 text-sm font-semibold"><span className="inline-flex items-center gap-1.5"><Mail className="w-4 h-4" />Login email</span><input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
          </div>
          <div className="border-t border-[#101820]/10 pt-5 space-y-4">
            <h3 className="font-bold inline-flex items-center gap-2"><KeyRound className="w-4 h-4" />Change password</h3>
            <label className="block space-y-1.5 text-sm font-semibold">Current password<input className={input} type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" placeholder="Required for email/password change" /></label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-semibold">New password<input className={input} type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" placeholder="Leave blank to keep current" /></label>
              <label className="space-y-1.5 text-sm font-semibold">Confirm new password<input className={input} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></label>
            </div>
          </div>
          <button type="button" disabled={saving} onClick={() => void save()} className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#C8F546] px-5 py-2.5 text-sm font-bold text-[#101820] disabled:opacity-60 cursor-pointer"><Save className="w-4 h-4" />{saving ? 'Saving…' : 'Save profile'}</button>
        </section>
      </div>
    </AdminLayout>
  );
}
