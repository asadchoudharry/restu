import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Code2,
  Eye,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Send,
  Server,
} from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  hasPassword?: boolean;
  fromName: string;
  fromEmail: string;
  replyTo?: string;
  enabled: boolean;
  lastVerifiedAt?: string;
}

interface EmailLog {
  id: string;
  to: string;
  subject: string;
  templateKey?: string;
  status: string;
  error?: string;
  sentAt: string;
}

interface HtmlEmailTemplate {
  id: string;
  key: string;
  name: string;
  subject: string;
  category: 'ONBOARDING' | 'BILLING' | 'PRICING' | 'SECURITY' | 'MARKETING';
  htmlBody: string;
  variables: string[];
  updatedAt: string;
}

interface SendqonConfig {
  apiBaseUrl: string;
  apiKey: string;
  hasApiKey?: boolean;
  whatsappAccountId: string;
  enabled: boolean;
  lastTestedAt?: string;
}

interface BroadcastRecord {
  id: string;
  type: 'PRICE_CHANGE' | 'FEATURE_UPDATE' | 'MAINTENANCE' | 'SYSTEM_ADVISORY';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  body: string;
  targetPlans: string[];
  channels: { dashboard: boolean; email: boolean; whatsapp: boolean };
  createdBy: string;
  createdAt: string;
}

type CommsTab = 'smtp' | 'templates' | 'sendqon' | 'broadcasts';

const SAMPLE_PREVIEW_VARS: Record<string, string> = {
  restaurant_name: 'Karachi Spice Bistro',
  owner_name: 'Bilal Ahmed',
  workspace_url: 'https://karachispice.zillbill.com',
  invoice_no: 'INV-2026-0194',
  amount_pkr: '19,500',
  due_date: '2026-12-28',
  plan_name: 'Growth Plan',
  old_price_pkr: '19,500',
  new_price_pkr: '22,000',
  effective_date: '2027-01-01',
  otp_code: '482910',
  tenant_url: 'https://karachispice.zillbill.com',
  verify_url: 'https://zillbill.com/verify-email?token=sample',
  expires_minutes: '30',
  invoice_number: 'INV-2026-0194',
  billing_url: 'https://karachispice.zillbill.com/dashboard/billing',
  paid_date: '2026-12-15',
  next_due_date: '2027-01-15',
  trial_end_date: '2026-12-22',
  renewed_until: '2027-01-15',
  demo_date: '2026-12-18',
  demo_time: '4:00 PM PKT',
  demo_link: 'https://zillbill.com/demo/sample',
  maintenance_date: '2026-12-20',
  maintenance_window: '2:00 AM – 4:00 AM PKT',
  feature_name: 'Smart Rider Dispatch',
  feature_summary: 'Orders now assign themselves to the nearest free rider, with live tracking for your customers.',
  month_name: 'December 2026',
  sales_pkr: '1,284,500',
  orders_count: '3,912',
  top_dish: 'Chicken Karahi (Half)',
  offer_text: 'Reactivate this month and get your first month at half price.',
  offer_url: 'https://zillbill.com/get-started',
  referral_url: 'https://zillbill.com/refer/sample',
  reward_text: 'You both get one month free when they go live.',
};

function interpolatePreview(html: string, vars: Record<string, string>): string {
  return html.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, k) => vars[k] ?? `{{${k}}}`);
}

export function AdminCommsAndEmailPage() {
  const { toast } = useFeedback();
  const [tab, setTab] = useState<CommsTab>('smtp');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // SMTP
  const [smtp, setSmtp] = useState<SmtpSettings>({
    host: 'smtp.mailgun.org',
    port: 587,
    secure: false,
    username: '',
    password: '',
    fromName: 'Zill Bill Restaurant OS',
    fromEmail: 'noreply@zillbill.com',
    replyTo: 'support@zillbill.com',
    enabled: false,
  });
  const [testEmailTo, setTestEmailTo] = useState('owner@zillbill.com');
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([]);

  // Templates
  const [templates, setTemplates] = useState<HtmlEmailTemplate[]>([]);
  const [selectedTplId, setSelectedTplId] = useState<string>('');
  const [tplName, setTplName] = useState('');
  const [tplSubject, setTplSubject] = useState('');
  const [tplCategory, setTplCategory] = useState<HtmlEmailTemplate['category']>('ONBOARDING');
  const [tplHtml, setTplHtml] = useState('');
  const [sendTplTo, setSendTplTo] = useState('owner@zillbill.com');
  const [creatingNewTpl, setCreatingNewTpl] = useState(false);

  // Sendqon
  const [sendqon, setSendqon] = useState<SendqonConfig>({
    apiBaseUrl: 'https://sendqon.rektrs.com/api/v1',
    apiKey: '',
    whatsappAccountId: '',
    enabled: false,
  });

  // Broadcasts
  const [broadcasts, setBroadcasts] = useState<BroadcastRecord[]>([]);
  const [bcType, setBcType] = useState<BroadcastRecord['type']>('PRICE_CHANGE');
  const [bcSeverity, setBcSeverity] = useState<BroadcastRecord['severity']>('WARNING');
  const [bcTitle, setBcTitle] = useState('');
  const [bcBody, setBcBody] = useState('');
  const [bcDashboard, setBcDashboard] = useState(true);
  const [bcEmail, setBcEmail] = useState(true);
  const [bcWhatsapp, setBcWhatsapp] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [smtpRes, tplRes, sqRes, bcRes] = await Promise.all([
        fetch('/api/v1/super-admin/smtp', {credentials: 'include' }),
        fetch('/api/v1/super-admin/email-templates', {credentials: 'include' }),
        fetch('/api/v1/super-admin/sendqon', {credentials: 'include' }),
        fetch('/api/v1/super-admin/broadcasts', {credentials: 'include' }),
      ]);
      const failed = [smtpRes, tplRes, sqRes, bcRes].find((r) => !r.ok);
      if (failed) { const d = await failed.clone().json().catch(() => ({})); throw new Error(d.message || `Comms could not load (${failed.status}). Sign in again as master admin.`); }
      setLoadError(null);
      if (smtpRes.ok) {
        const d = await smtpRes.json();
        if (d.smtp) setSmtp(d.smtp);
        setEmailLogs(d.emailLogs || []);
      }
      if (tplRes.ok) {
        const d = await tplRes.json();
        const list: HtmlEmailTemplate[] = d.templates || [];
        setTemplates(list);
        if (list.length > 0 && !selectedTplId) {
          setSelectedTplId(list[0].id);
          setTplName(list[0].name);
          setTplSubject(list[0].subject);
          setTplCategory(list[0].category);
          setTplHtml(list[0].htmlBody);
        }
      }
      if (sqRes.ok) {
        const d = await sqRes.json();
        if (d.sendqon) setSendqon(d.sendqon);
      }
      if (bcRes.ok) {
        const d = await bcRes.json();
        setBroadcasts(d.broadcasts || []);
      }
    } catch (err) { setLoadError(err instanceof Error ? err.message : 'Comms could not load.'); } finally {
      setLoading(false);
    }
  }, [selectedTplId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectTemplate = (t: HtmlEmailTemplate) => {
    setCreatingNewTpl(false);
    setSelectedTplId(t.id);
    setTplName(t.name);
    setTplSubject(t.subject);
    setTplCategory(t.category);
    setTplHtml(t.htmlBody);
  };

  const handleSaveSmtp = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/v1/super-admin/smtp', {credentials: 'include', 
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(smtp),
      });
      if (!res.ok) throw new Error('Failed to save SMTP');
      const d = await res.json();
      setSmtp(d.smtp);
      toast.success('SMTP configuration saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'SMTP save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleTestSmtp = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/v1/super-admin/smtp/test', {credentials: 'include', 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: testEmailTo }),
      });
      const d = await res.json();
      if (d.log) setEmailLogs((prev) => [d.log, ...prev]);
      toast.success(`Test email dispatched (${d.result?.status || 'LOGGED'}).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'SMTP test failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!tplName.trim() || !tplSubject.trim() || !tplHtml.trim()) {
      toast.error('Template name, subject, and HTML body are required.');
      return;
    }
    setSaving(true);
    try {
      const url = creatingNewTpl
        ? '/api/v1/super-admin/email-templates'
        : `/api/v1/super-admin/email-templates/${selectedTplId}`;
      const method = creatingNewTpl ? 'POST' : 'PUT';
      const res = await fetch(url, {credentials: 'include', 
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: tplName,
          subject: tplSubject,
          category: tplCategory,
          htmlBody: tplHtml,
        }),
      });
      if (!res.ok) throw new Error('Failed to save template');
      const d = await res.json();
      setTemplates(d.templates || []);
      if (d.template) {
        setSelectedTplId(d.template.id);
        setCreatingNewTpl(false);
      }
      toast.success('HTML email template saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Template save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTemplate = async () => {
    if (!selectedTplId || !sendTplTo.trim()) {
      toast.error('Select a template and enter recipient email.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/super-admin/email-templates/${selectedTplId}/send`, {credentials: 'include', 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: sendTplTo.trim(), variables: SAMPLE_PREVIEW_VARS }),
      });
      const d = await res.json();
      if (d.log) setEmailLogs((prev) => [d.log, ...prev]);
      toast.success(`Email sent to ${sendTplTo} (${d.result?.status || 'DONE'}).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send email');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSendqon = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/v1/super-admin/sendqon', {credentials: 'include', 
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sendqon),
      });
      if (!res.ok) throw new Error('Failed to save Sendqon settings');
      const d = await res.json();
      setSendqon(d.sendqon);
      toast.success('Platform Sendqon WhatsApp & SMS gateway saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sendqon save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSendBroadcast = async () => {
    if (!bcTitle.trim() || !bcBody.trim()) {
      toast.error('Broadcast title and message body are required.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/v1/super-admin/broadcasts', {credentials: 'include', 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: bcType,
          severity: bcSeverity,
          title: bcTitle,
          body: bcBody,
          targetPlans: ['ALL'],
          channels: { dashboard: bcDashboard, email: bcEmail, whatsapp: bcWhatsapp },
        }),
      });
      if (!res.ok) throw new Error('Failed to publish broadcast');
      const d = await res.json();
      setBroadcasts(d.broadcasts || []);
      setBcTitle('');
      setBcBody('');
      toast.success('Tenant broadcast published across selected channels.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Broadcast failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout
      title="Comms, SMTP & HTML Email Studio"
      subtitle="Configure platform SMTP, design & preview HTML email templates, connect Sendqon WhatsApp, and broadcast price or system alerts to tenants."
      action={
        <button
          type="button"
          onClick={() => void loadAll()}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      }
    >
      {loadError && <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3"><span>{loadError}</span><button type="button" onClick={() => void loadAll()} className="px-3 py-1.5 rounded-lg bg-white border border-red-200 font-semibold cursor-pointer">Retry</button></div>}
      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {(
          [
            { id: 'smtp', label: 'SMTP Settings & Logs', icon: Server },
            { id: 'templates', label: 'HTML Email Templates & Preview', icon: Code2 },
            { id: 'sendqon', label: 'Platform Sendqon Gateway', icon: MessageSquare },
            { id: 'broadcasts', label: 'Tenant Broadcasts & Price Alerts', icon: Bell },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#101820] text-[#C8F546] border-[#101820]'
                  : 'bg-white text-[#475569] border-[#101820]/12 hover:bg-[#F7F8F3]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-64 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
      ) : tab === 'smtp' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl bg-white border border-[#101820]/12 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#101820]">Outbound SMTP Server (Nodemailer)</h2>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#101820] cursor-pointer">
                <input
                  type="checkbox"
                  checked={smtp.enabled}
                  onChange={(e) => setSmtp({ ...smtp, enabled: e.target.checked })}
                  className="rounded"
                />
                <span>Enable Live SMTP Delivery</span>
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">SMTP Host</label>
                <input
                  value={smtp.host}
                  onChange={(e) => setSmtp({ ...smtp, host: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
                  placeholder="smtp.mailgun.org"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">Port</label>
                  <input
                    type="number"
                    value={smtp.port}
                    onChange={(e) => setSmtp({ ...smtp, port: Number(e.target.value) || 587 })}
                    className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#475569] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smtp.secure}
                      onChange={(e) => setSmtp({ ...smtp, secure: e.target.checked })}
                    />
                    <span>SSL/TLS (465)</span>
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">SMTP Username</label>
                <input
                  value={smtp.username}
                  onChange={(e) => setSmtp({ ...smtp, username: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
                  placeholder="postmaster@zillbill.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">SMTP Password / App Key</label>
                <input
                  type="password"
                  value={smtp.password}
                  onChange={(e) => setSmtp({ ...smtp, password: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
                  placeholder="••••••••••••"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">From Name</label>
                <input
                  value={smtp.fromName}
                  onChange={(e) => setSmtp({ ...smtp, fromName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">From Email</label>
                <input
                  value={smtp.fromEmail}
                  onChange={(e) => setSmtp({ ...smtp, fromEmail: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#101820]/10">
              <div className="flex items-center gap-2">
                <input
                  value={testEmailTo}
                  onChange={(e) => setTestEmailTo(e.target.value)}
                  className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg w-56"
                  placeholder="test@restaurant.pk"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleTestSmtp()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/15 rounded-lg cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Test Email</span>
                </button>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveSmtp()}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save SMTP Settings</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#101820] flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#059669]" />
              <span>Recent Email Delivery Logs</span>
            </h3>
            {emailLogs.length === 0 ? (
              <p className="text-xs text-[#64748B]">No emails dispatched yet. Send a test email to verify delivery.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {emailLogs.map((log) => (
                  <div key={log.id} className="p-3 rounded-xl bg-[#F7F8F3] border border-[#101820]/8 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#101820] truncate">{log.to}</span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono-tabular text-[10px] font-bold ${
                          log.status === 'SENT_SMTP'
                            ? 'bg-emerald-100 text-emerald-800'
                            : log.status === 'DRY_RUN_LOGGED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {log.status}
                      </span>
                    </div>
                    <div className="text-[#475569] truncate">{log.subject}</div>
                    {log.error && <div className="text-red-600 text-[11px]">{log.error}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : tab === 'templates' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left list */}
          <div className="xl:col-span-3 rounded-2xl bg-white border border-[#101820]/12 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">Templates ({templates.length})</h3>
              <button
                type="button"
                onClick={() => {
                  setCreatingNewTpl(true);
                  setSelectedTplId('');
                  setTplName('New Custom Campaign');
                  setTplSubject('Update from Zill Bill for {{restaurant_name}}');
                  setTplCategory('MARKETING');
                  setTplHtml(
                    '<div style="font-family:Arial,sans-serif;padding:24px;background:#ffffff;border-radius:12px;"><h2>Hello {{owner_name}},</h2><p>Your Zill Bill update is live.</p></div>'
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#C8F546] text-[#101820] rounded-lg cursor-pointer"
              >
                <Plus className="w-3 h-3" /> New
              </button>
            </div>
            <div className="space-y-1.5">
              {templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTemplate(t)}
                  className={`w-full text-left p-3 rounded-xl border text-xs transition-colors cursor-pointer ${
                    !creatingNewTpl && selectedTplId === t.id
                      ? 'bg-[#101820] text-white border-[#101820]'
                      : 'bg-[#F7F8F3] text-[#101820] border-[#101820]/10 hover:bg-[#EAECE3]'
                  }`}
                >
                  <div className="font-bold truncate">{t.name}</div>
                  <div className={`text-[10px] mt-0.5 ${!creatingNewTpl && selectedTplId === t.id ? 'text-[#C8F546]' : 'text-[#64748B]'}`}>
                    {t.category} · {t.key}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Middle HTML Editor */}
          <div className="xl:col-span-5 rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">Template Name</label>
                <input
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">Category</label>
                <select
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value as HtmlEmailTemplate['category'])}
                  className="w-full px-3 py-2 text-xs border border-[#101820]/15 rounded-lg bg-white"
                >
                  <option value="ONBOARDING">ONBOARDING</option>
                  <option value="BILLING">BILLING</option>
                  <option value="PRICING">PRICING</option>
                  <option value="SECURITY">SECURITY</option>
                  <option value="MARKETING">MARKETING</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1">Subject Line</label>
              <input
                value={tplSubject}
                onChange={(e) => setTplSubject(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1">HTML Source (supports {'{{variable}}'})</label>
              <textarea
                rows={12}
                value={tplHtml}
                onChange={(e) => setTplHtml(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-[#101820]/15 rounded-lg bg-[#0F172A] text-emerald-300"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveTemplate()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{creatingNewTpl ? 'Create Template' : 'Save Template'}</span>
              </button>
              {!creatingNewTpl && (
                <div className="flex items-center gap-2">
                  <input
                    value={sendTplTo}
                    onChange={(e) => setSendTplTo(e.target.value)}
                    className="px-2.5 py-2 text-xs border border-[#101820]/15 rounded-lg w-44"
                    placeholder="recipient@domain.com"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSendTemplate()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#101820] text-[#C8F546] rounded-lg cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send via SMTP</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Live Preview */}
          <div className="xl:col-span-4 rounded-2xl bg-white border border-[#101820]/12 p-4 flex flex-col space-y-2">
            <div className="flex items-center justify-between border-b border-[#101820]/10 pb-2">
              <span className="text-xs font-bold text-[#101820] inline-flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-[#059669]" /> Live HTML Preview
              </span>
              <span className="text-[11px] text-[#64748B] truncate max-w-[200px]">
                {interpolatePreview(tplSubject, SAMPLE_PREVIEW_VARS)}
              </span>
            </div>
            <iframe
              title="HTML Email Live Preview"
              sandbox=""
              srcDoc={interpolatePreview(tplHtml, SAMPLE_PREVIEW_VARS)}
              className="w-full flex-1 min-h-[380px] rounded-xl border border-[#101820]/10 bg-[#F7F8F3]"
            />
          </div>
        </div>
      ) : tab === 'sendqon' ? (
        <div className="max-w-2xl rounded-2xl bg-white border border-[#101820]/12 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#101820]">Platform-Level Sendqon Gateway</h2>
              <p className="text-xs text-[#64748B]">
                Powers Super Admin WhatsApp broadcasts, tenant onboarding alerts, password OTPs, and SLA incident alerts.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={sendqon.enabled}
                onChange={(e) => setSendqon({ ...sendqon, enabled: e.target.checked })}
              />
              <span>Enabled</span>
            </label>
          </div>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1">Sendqon API Base URL</label>
              <input
                value={sendqon.apiBaseUrl}
                onChange={(e) => setSendqon({ ...sendqon, apiBaseUrl: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1">Master API Key (X-API-Key)</label>
              <input
                type="password"
                value={sendqon.apiKey}
                onChange={(e) => setSendqon({ ...sendqon, apiKey: e.target.value })}
                placeholder="sq_live_..."
                className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1">WhatsApp Account / Channel ID</label>
              <input
                value={sendqon.whatsappAccountId}
                onChange={(e) => setSendqon({ ...sendqon, whatsappAccountId: e.target.value })}
                placeholder="wa_zillbill_platform"
                className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
              />
            </div>
          </div>
          <div className="flex items-center justify-between pt-3 border-t border-[#101820]/10">
            <span className="text-xs text-[#64748B]">
              {sendqon.lastTestedAt ? `Last updated: ${new Date(sendqon.lastTestedAt).toLocaleString()}` : 'Not configured yet'}
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveSendqon()}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Save Sendqon Gateway</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-2xl bg-white border border-[#101820]/12 p-6 space-y-4">
            <h2 className="text-base font-bold text-[#101820]">Publish Tenant Notification / Price Alert</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">Notification Type</label>
                <select
                  value={bcType}
                  onChange={(e) => setBcType(e.target.value as BroadcastRecord['type'])}
                  className="w-full px-3 py-2 text-xs border border-[#101820]/15 rounded-lg bg-white"
                >
                  <option value="PRICE_CHANGE">PRICE_CHANGE</option>
                  <option value="FEATURE_UPDATE">FEATURE_UPDATE</option>
                  <option value="MAINTENANCE">MAINTENANCE</option>
                  <option value="SYSTEM_ADVISORY">SYSTEM_ADVISORY</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#475569] mb-1">Severity</label>
                <select
                  value={bcSeverity}
                  onChange={(e) => setBcSeverity(e.target.value as BroadcastRecord['severity'])}
                  className="w-full px-3 py-2 text-xs border border-[#101820]/15 rounded-lg bg-white"
                >
                  <option value="INFO">INFO</option>
                  <option value="WARNING">WARNING</option>
                  <option value="CRITICAL">CRITICAL</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1">Title</label>
              <input
                value={bcTitle}
                onChange={(e) => setBcTitle(e.target.value)}
                placeholder="e.g., Upcoming Plan Pricing Update (Effective Jan 1)"
                className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569] mb-1">Message Body</label>
              <textarea
                rows={4}
                value={bcBody}
                onChange={(e) => setBcBody(e.target.value)}
                placeholder="Write clear details for all restaurant owners..."
                className="w-full px-3 py-2 text-sm border border-[#101820]/15 rounded-lg"
              />
            </div>
            <div className="flex flex-wrap gap-4 text-xs font-semibold text-[#475569]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={bcDashboard} onChange={(e) => setBcDashboard(e.target.checked)} />
                <span>Tenant Dashboard Banner</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={bcEmail} onChange={(e) => setBcEmail(e.target.checked)} />
                <span>SMTP Email</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={bcWhatsapp} onChange={(e) => setBcWhatsapp(e.target.checked)} />
                <span>Sendqon WhatsApp</span>
              </label>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSendBroadcast()}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-[#101820] text-[#C8F546] rounded-lg cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              <span>Publish Broadcast to Tenants</span>
            </button>
          </div>

          <div className="lg:col-span-7 rounded-2xl bg-white border border-[#101820]/12 p-6 space-y-3">
            <h3 className="text-sm font-bold text-[#101820]">Active Broadcast History ({broadcasts.length})</h3>
            <div className="space-y-3 max-h-[460px] overflow-y-auto">
              {broadcasts.map((bc) => (
                <div key={bc.id} className="p-4 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#101820]">{bc.title}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        bc.type === 'PRICE_CHANGE'
                          ? 'bg-amber-100 text-amber-800'
                          : bc.severity === 'CRITICAL'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {bc.type}
                    </span>
                  </div>
                  <p className="text-xs text-[#475569] leading-relaxed">{bc.body}</p>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#64748B] pt-1">
                    <span>Channels: {[bc.channels.dashboard && 'Dashboard', bc.channels.email && 'Email', bc.channels.whatsapp && 'WhatsApp'].filter(Boolean).join(', ')}</span>
                    <span>·</span>
                    <span>{new Date(bc.createdAt).toLocaleString()}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
