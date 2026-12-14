import { useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Copy, Loader2, Mail } from 'lucide-react';

export type InquiryType = 'demo' | 'pricing' | 'enterprise' | 'contact' | 'partner' | 'support';

interface InquiryFormProps {
  inquiryType: InquiryType;
  defaultPlan?: string;
  defaultModules?: string[];
  submitLabel?: string;
  compact?: boolean;
  darkSurface?: boolean;
}

interface SubmissionResult {
  deliveryMode: 'webhook' | 'email_handoff';
  referenceId: string;
  contactEmail: string | null;
  message: string;
  summaryText: string;
  mailtoHref: string | null;
}

const BUSINESS_TYPES = [
  'Full-Service Restaurant',
  'Café / Coffee Shop',
  'Quick-Service Restaurant (QSR)',
  'Fine Dining',
  'Cloud / Dark Kitchen',
  'Bakery / Dessert Shop',
  'Food Court / Kiosk',
  'Multi-Branch Chain / Franchise',
  'Catering / Banquet',
  'Partner / Technology Vendor',
];

const BRANCH_OPTIONS = ['1 branch', '2–5 branches', '6–15 branches', '16+ branches / franchise'];

export function InquiryForm({
  inquiryType,
  defaultPlan = '',
  defaultModules = [],
  submitLabel = 'Book a Demo',
  compact = false,
  darkSurface = false,
}: InquiryFormProps) {
  const { pathname, search } = useLocation();
  const urlParams = new URLSearchParams(search);
  const roiBrief = urlParams.get('roi') || '';
  const rawBranches = Number(urlParams.get('branches') || '0');
  const initialBranchLabel =
    rawBranches >= 16
      ? '16+ branches / franchise'
      : rawBranches >= 6
      ? '6–15 branches'
      : rawBranches >= 2
      ? '2–5 branches'
      : inquiryType === 'enterprise'
      ? '6–15 branches'
      : '1 branch';

  const [fullName, setFullName] = useState('');
  const [workEmail, setWorkEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [cityCountry, setCityCountry] = useState('');
  const [businessType, setBusinessType] = useState(
    inquiryType === 'partner' ? 'Partner / Technology Vendor' : 'Full-Service Restaurant'
  );
  const [branchCount, setBranchCount] = useState(initialBranchLabel);
  const [message, setMessage] = useState(roiBrief ? `ROI Estimate: ${roiBrief}` : '');
  const [companyWebsiteTrap, setCompanyWebsiteTrap] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [copied, setCopied] = useState(false);

  const buildSummaryText = (refId: string) => {
    const lines = [
      `Reference: ${refId}`,
      `Inquiry Type: ${inquiryType.toUpperCase()}`,
      `Name: ${fullName.trim()}`,
      `Email: ${workEmail.trim()}`,
      phone.trim() ? `Phone: ${phone.trim()}` : null,
      `Restaurant / Company: ${businessName.trim()}`,
      cityCountry.trim() ? `City / Country: ${cityCountry.trim()}` : null,
      `Business Type: ${businessType}`,
      `Locations: ${branchCount}`,
      defaultPlan ? `Requested Tier: ${defaultPlan}` : null,
      defaultModules.length > 0 ? `Selected Modules: ${defaultModules.join(', ')}` : null,
      message.trim() ? `Notes: ${message.trim()}` : null,
    ].filter(Boolean);
    return lines.join('\n');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const errors: Record<string, string> = {};
    if (fullName.trim().length < 2) errors.fullName = 'Enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(workEmail.trim())) {
      errors.workEmail = 'Enter a valid email address.';
    }
    if (businessName.trim().length < 2) {
      errors.businessName = 'Enter your restaurant or company name.';
    }
    if (phone.trim() && !/^[+\d\s\-()]{7,30}$/.test(phone.trim())) {
      errors.phone = 'Enter a valid phone number.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const response = await fetch('/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inquiryType,
          fullName,
          workEmail,
          phone,
          businessName,
          cityCountry,
          businessType,
          branchCount,
          selectedPlan: defaultPlan,
          selectedModules: defaultModules,
          message,
          sourcePath: pathname,
          companyWebsiteTrap,
        }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        fieldErrors?: Record<string, string>;
        deliveryMode?: 'webhook' | 'email_handoff';
        referenceId?: string;
        contactEmail?: string | null;
        message?: string;
      };

      if (!response.ok) {
        if (data.fieldErrors) setFieldErrors(data.fieldErrors);
        if (data.deliveryMode === 'email_handoff' && data.referenceId) {
          const summaryText = buildSummaryText(data.referenceId);
          const subject = encodeURIComponent(`Zill Bill ${inquiryType} inquiry — ${businessName.trim()} (${data.referenceId})`);
          const body = encodeURIComponent(summaryText);
          setResult({
            deliveryMode: 'email_handoff',
            referenceId: data.referenceId,
            contactEmail: data.contactEmail ?? null,
            message: data.error || 'Use the structured email handoff below to complete your request.',
            summaryText,
            mailtoHref: data.contactEmail ? `mailto:${data.contactEmail}?subject=${subject}&body=${body}` : null,
          });
        } else {
          setFormError(data.error || 'Could not process your request right now.');
        }
        return;
      }

      const refId = data.referenceId || 'ZB-READY';
      const summaryText = buildSummaryText(refId);
      const subject = encodeURIComponent(`Zill Bill ${inquiryType} inquiry — ${businessName.trim()} (${refId})`);
      const body = encodeURIComponent(summaryText);

      setResult({
        deliveryMode: data.deliveryMode || 'email_handoff',
        referenceId: refId,
        contactEmail: data.contactEmail ?? null,
        message: data.message || 'Your request has been prepared.',
        summaryText,
        mailtoHref: data.contactEmail ? `mailto:${data.contactEmail}?subject=${subject}&body=${body}` : null,
      });
    } catch {
      setFormError('Network error while validating your request. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopySummary = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.summaryText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  };

  if (result) {
    return (
      <div
        role="status"
        className={`rounded-xl p-6 border ${
          darkSurface
            ? 'bg-[#17222D] border-white/15 text-white'
            : 'bg-[#FFFFFF] border-[#101820]/15 text-[#101820]'
        }`}
      >
        <div className="flex items-start gap-3">
          {result.deliveryMode === 'webhook' ? (
            <CheckCircle2 className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <Mail className="w-5 h-5 text-[#101820] dark:text-[#C8F546] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="space-y-2 flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold">
                {result.deliveryMode === 'webhook'
                  ? 'Inquiry received'
                  : 'Your inquiry brief is ready'}
              </h3>
              <span className="font-mono-tabular text-xs opacity-75">{result.referenceId}</span>
            </div>
            <p className={`text-sm leading-relaxed ${darkSurface ? 'text-slate-300' : 'text-[#475569]'}`}>
              {result.message}
            </p>
          </div>
        </div>

        <pre
          className={`mt-4 p-4 rounded-lg text-xs font-mono-tabular whitespace-pre-wrap overflow-x-auto border ${
            darkSurface
              ? 'bg-[#101820] border-white/10 text-slate-200'
              : 'bg-[#F7F8F3] border-[#101820]/10 text-[#101820]'
          }`}
        >
          {result.summaryText}
        </pre>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {result.mailtoHref && (
            <a
              href={result.mailtoHref}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63] transition-colors"
            >
              <Mail className="w-4 h-4" aria-hidden="true" />
              <span>Open in Email Client</span>
            </a>
          )}
          <button
            type="button"
            onClick={handleCopySummary}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border transition-colors cursor-pointer ${
              darkSurface
                ? 'border-white/20 text-white hover:bg-white/10'
                : 'border-[#101820]/15 text-[#101820] hover:bg-[#F7F8F3]'
            }`}
          >
            <Copy className="w-4 h-4" aria-hidden="true" />
            <span>{copied ? 'Copied summary' : 'Copy inquiry brief'}</span>
          </button>
          <button
            type="button"
            onClick={() => setResult(null)}
            className={`text-xs font-medium underline ml-auto cursor-pointer ${
              darkSurface ? 'text-slate-300 hover:text-white' : 'text-[#64748B] hover:text-[#101820]'
            }`}
          >
            Edit details
          </button>
        </div>
      </div>
    );
  }

  const inputBase = darkSurface
    ? 'w-full rounded-lg px-3.5 py-2.5 text-sm bg-[#101820] text-white placeholder:text-slate-400 border border-white/15 focus:border-[#C8F546] focus:outline-none transition-colors'
    : 'w-full rounded-lg px-3.5 py-2.5 text-sm bg-white text-[#101820] placeholder:text-[#64748B] border border-[#101820]/18 focus:border-[#101820] focus:outline-none transition-colors';

  const labelBase = darkSurface
    ? 'block text-xs font-medium text-slate-200 mb-1.5'
    : 'block text-xs font-medium text-[#101820] mb-1.5';

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {/* Honeypot anti-spam field */}
      <div className="sr-only" aria-hidden="true">
        <label htmlFor={`trap-${inquiryType}`}>Leave this field blank</label>
        <input
          id={`trap-${inquiryType}`}
          name="companyWebsiteTrap"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={companyWebsiteTrap}
          onChange={(e) => setCompanyWebsiteTrap(e.target.value)}
        />
      </div>

      {(defaultPlan || defaultModules.length > 0) && (
        <div
          className={`p-3.5 rounded-lg text-xs border ${
            darkSurface
              ? 'bg-white/5 border-white/15 text-slate-200'
              : 'bg-[#F7F8F3] border-[#101820]/12 text-[#101820]'
          }`}
        >
          <div className="font-semibold">Attached configuration summary</div>
          <div className="mt-1 opacity-85">
            {defaultPlan ? `Tier: ${defaultPlan}` : 'Custom modular stack'}
            {defaultModules.length > 0 ? ` · Modules: ${defaultModules.join(', ')}` : ''}
          </div>
        </div>
      )}

      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-900 text-xs"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`name-${inquiryType}`} className={labelBase}>
            Full name *
          </label>
          <input
            id={`name-${inquiryType}`}
            type="text"
            required
            autoComplete="name"
            placeholder="Amina Malik"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            aria-invalid={Boolean(fieldErrors.fullName)}
            className={inputBase}
          />
          {fieldErrors.fullName && <p className="mt-1 text-xs text-red-500">{fieldErrors.fullName}</p>}
        </div>

        <div>
          <label htmlFor={`email-${inquiryType}`} className={labelBase}>
            Work email *
          </label>
          <input
            id={`email-${inquiryType}`}
            type="email"
            required
            autoComplete="email"
            placeholder="owner@yourrestaurant.com"
            value={workEmail}
            onChange={(e) => setWorkEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.workEmail)}
            className={inputBase}
          />
          {fieldErrors.workEmail && <p className="mt-1 text-xs text-red-500">{fieldErrors.workEmail}</p>}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`biz-${inquiryType}`} className={labelBase}>
            Restaurant or company name *
          </label>
          <input
            id={`biz-${inquiryType}`}
            type="text"
            required
            autoComplete="organization"
            placeholder="Your restaurant or group name"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            aria-invalid={Boolean(fieldErrors.businessName)}
            className={inputBase}
          />
          {fieldErrors.businessName && <p className="mt-1 text-xs text-red-500">{fieldErrors.businessName}</p>}
        </div>

        <div>
          <label htmlFor={`phone-${inquiryType}`} className={labelBase}>
            Phone / WhatsApp (optional)
          </label>
          <input
            id={`phone-${inquiryType}`}
            type="tel"
            autoComplete="tel"
            placeholder="+92 300 0000000"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-invalid={Boolean(fieldErrors.phone)}
            className={inputBase}
          />
          {fieldErrors.phone && <p className="mt-1 text-xs text-red-500">{fieldErrors.phone}</p>}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`type-${inquiryType}`} className={labelBase}>
            Restaurant format
          </label>
          <select
            id={`type-${inquiryType}`}
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value)}
            className={inputBase}
          >
            {BUSINESS_TYPES.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`branches-${inquiryType}`} className={labelBase}>
            Branch count
          </label>
          <select
            id={`branches-${inquiryType}`}
            value={branchCount}
            onChange={(e) => setBranchCount(e.target.value)}
            className={inputBase}
          >
            {BRANCH_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!compact && (
        <div>
          <label htmlFor={`city-${inquiryType}`} className={labelBase}>
            City & country
          </label>
          <input
            id={`city-${inquiryType}`}
            type="text"
            placeholder="Lahore, Pakistan"
            value={cityCountry}
            onChange={(e) => setCityCountry(e.target.value)}
            className={inputBase}
          />
        </div>
      )}

      <div>
        <label htmlFor={`msg-${inquiryType}`} className={labelBase}>
          Operational goals or questions (optional)
        </label>
        <textarea
          id={`msg-${inquiryType}`}
          rows={compact ? 2 : 4}
          placeholder="Tell us about your counters, kitchen stations, fiscal requirements, or rollout timeline..."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className={inputBase}
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-6 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] disabled:opacity-60 rounded-lg border border-[#101820]/15 transition-colors cursor-pointer"
      >
        {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
        <span>{submitting ? 'Validating request...' : submitLabel}</span>
      </button>

      <p className={`text-[11px] leading-relaxed ${darkSurface ? 'text-slate-400' : 'text-[#64748B]'}`}>
        We use your contact details solely to schedule your demonstration and prepare your tailored quote.
      </p>
    </form>
  );
}
