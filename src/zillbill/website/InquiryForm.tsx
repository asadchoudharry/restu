import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { ApiError, zillBillApi } from '../lib/api';
import { useZillBill } from '../context/ZillBillContext';
import type { InquirySubmission } from '../types';

const BUSINESS_TYPES = [
  'Dine-In Restaurant',
  'Quick Service / Takeaway',
  'Cafe / Bakery',
  'Cloud Kitchen',
  'Multi-Branch Group',
  'Hotel / Hospitality',
  'Other',
];

const MODULE_OPTIONS = [
  'Zill Bill POS',
  'Zill Bill Kitchen',
  'Zill Bill Connect',
  'Zill Bill Pay',
  'Zill Bill Insights',
  'Sendqon Integration',
];

export function InquiryForm({
  inquiryType,
  sourcePath,
  defaultPlan,
  submitLabel = 'Submit Demo Request',
}: {
  inquiryType: InquirySubmission['inquiryType'];
  sourcePath: string;
  defaultPlan?: string;
  submitLabel?: string;
}) {
  const { notify } = useZillBill();
  const [fullName, setFullName] = useState('');
  const [workEmail, setWorkEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [cityCountry, setCityCountry] = useState('Lahore, Pakistan');
  const [businessType, setBusinessType] = useState(BUSINESS_TYPES[0]);
  const [branchCount, setBranchCount] = useState('1');
  const [selectedPlan, setSelectedPlan] = useState(defaultPlan || 'growth');
  const [selectedModules, setSelectedModules] = useState<string[]>(['Zill Bill POS', 'Zill Bill Pay']);
  const [message, setMessage] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [referenceId, setReferenceId] = useState<string | null>(null);

  const toggleModule = (mod: string) => {
    setSelectedModules((prev) =>
      prev.includes(mod) ? prev.filter((item) => item !== mod) : [...prev, mod]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setFormError(null);

    const localErrors: Record<string, string> = {};
    if (fullName.trim().length < 2) localErrors.fullName = 'Please enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail.trim())) {
      localErrors.workEmail = 'Please enter a valid business email address.';
    }
    if (phone.trim().length < 7) localErrors.phone = 'Please enter a reachable phone number.';
    if (businessName.trim().length < 2) localErrors.businessName = 'Please enter your restaurant name.';
    if (cityCountry.trim().length < 2) localErrors.cityCountry = 'Please enter your city and country.';
    const countNum = Number.parseInt(branchCount, 10);
    if (!Number.isFinite(countNum) || countNum < 1 || countNum > 500) {
      localErrors.branchCount = 'Enter a branch count between 1 and 500.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setSubmitting(true);
    try {
      const resp = await zillBillApi.submitInquiry({
        inquiryType,
        fullName: fullName.trim(),
        workEmail: workEmail.trim(),
        phone: phone.trim(),
        businessName: businessName.trim(),
        cityCountry: cityCountry.trim(),
        businessType,
        branchCount: countNum,
        selectedPlan,
        selectedModules,
        message: message.trim() || undefined,
        sourcePath,
      });

      setReferenceId(resp.referenceId || 'ZB-RECEIVED');
      notify('Your request has been received.', 'success');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fieldErrors) setFieldErrors(err.fieldErrors);
        if (err.status === 429 && err.retryAfterSeconds) {
          setFormError(`Rate limit reached. Please wait ${err.retryAfterSeconds} seconds before trying again.`);
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('Could not submit your inquiry. Please try again.');
      }
      notify('Please check the form and try again.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (referenceId) {
    return (
      <div className="rounded-2xl border border-[#101820]/12 bg-white p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="h-6 w-6 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h3 className="text-xl font-bold text-[#101820]">Request received</h3>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">
              Thank you, {fullName}. Our team has logged your inquiry for <strong className="text-[#101820]">{businessName}</strong> and will reach out on {phone} or {workEmail}.
            </p>
            <p className="mt-4 text-xs text-[#64748B]">
              Reference ID: <span className="font-mono-tabular font-semibold text-[#101820]">{referenceId}</span>
            </p>
            <button
              type="button"
              onClick={() => {
                setReferenceId(null);
                setMessage('');
              }}
              className="mt-6 min-h-[44px] px-4 py-2 rounded-lg border border-[#101820]/15 bg-[#F7F8F3] text-sm font-semibold text-[#101820] hover:bg-[#101820]/[0.06]"
            >
              Submit another inquiry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="rounded-2xl border border-[#101820]/12 bg-white p-6 sm:p-8 space-y-5">
      {formError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {formError}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="inq-fullName" className="block text-xs font-semibold text-[#101820] mb-1.5">
            Full name *
          </label>
          <input
            id="inq-fullName"
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Your full name"
            className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 text-sm text-[#101820]"
          />
          {fieldErrors.fullName && <p className="mt-1 text-xs text-red-700">{fieldErrors.fullName}</p>}
        </div>

        <div>
          <label htmlFor="inq-workEmail" className="block text-xs font-semibold text-[#101820] mb-1.5">
            Business email *
          </label>
          <input
            id="inq-workEmail"
            type="email"
            required
            value={workEmail}
            onChange={(e) => setWorkEmail(e.target.value)}
            placeholder="you@restaurant.com"
            className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 text-sm text-[#101820]"
          />
          {fieldErrors.workEmail && <p className="mt-1 text-xs text-red-700">{fieldErrors.workEmail}</p>}
        </div>

        <div>
          <label htmlFor="inq-phone" className="block text-xs font-semibold text-[#101820] mb-1.5">
            Phone number *
          </label>
          <input
            id="inq-phone"
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+92 300 0000000"
            className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 text-sm text-[#101820]"
          />
          {fieldErrors.phone && <p className="mt-1 text-xs text-red-700">{fieldErrors.phone}</p>}
        </div>

        <div>
          <label htmlFor="inq-businessName" className="block text-xs font-semibold text-[#101820] mb-1.5">
            Restaurant or group name *
          </label>
          <input
            id="inq-businessName"
            type="text"
            required
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder="Restaurant name"
            className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 text-sm text-[#101820]"
          />
          {fieldErrors.businessName && <p className="mt-1 text-xs text-red-700">{fieldErrors.businessName}</p>}
        </div>

        <div>
          <label htmlFor="inq-businessType" className="block text-xs font-semibold text-[#101820] mb-1.5">
            Business type *
          </label>
          <select
            id="inq-businessType"
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 text-sm text-[#101820]"
          >
            {BUSINESS_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          {fieldErrors.businessType && <p className="mt-1 text-xs text-red-700">{fieldErrors.businessType}</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="inq-branches" className="block text-xs font-semibold text-[#101820] mb-1.5">
              Locations *
            </label>
            <input
              id="inq-branches"
              type="number"
              min={1}
              max={500}
              value={branchCount}
              onChange={(e) => setBranchCount(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 text-sm font-mono-tabular text-[#101820]"
            />
            {fieldErrors.branchCount && <p className="mt-1 text-xs text-red-700">{fieldErrors.branchCount}</p>}
          </div>
          <div>
            <label htmlFor="inq-plan" className="block text-xs font-semibold text-[#101820] mb-1.5">
              Plan interest
            </label>
            <select
              id="inq-plan"
              value={selectedPlan}
              onChange={(e) => setSelectedPlan(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3 text-sm text-[#101820]"
            >
              <option value="starter">Starter</option>
              <option value="growth">Growth</option>
              <option value="pro">Pro</option>
              <option value="enterprise">Enterprise (4+ branches)</option>
            </select>
          </div>
        </div>
      </div>

      <div>
        <label htmlFor="inq-cityCountry" className="block text-xs font-semibold text-[#101820] mb-1.5">
          City & country *
        </label>
        <input
          id="inq-cityCountry"
          type="text"
          required
          value={cityCountry}
          onChange={(e) => setCityCountry(e.target.value)}
          placeholder="e.g. Lahore, Pakistan"
          className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3.5 text-sm text-[#101820]"
        />
        {fieldErrors.cityCountry && <p className="mt-1 text-xs text-red-700">{fieldErrors.cityCountry}</p>}
      </div>

      <div>
        <span className="block text-xs font-semibold text-[#101820] mb-2">Products & integrations of interest</span>
        <div className="flex flex-wrap gap-2">
          {MODULE_OPTIONS.map((mod) => {
            const active = selectedModules.includes(mod);
            return (
              <button
                key={mod}
                type="button"
                onClick={() => toggleModule(mod)}
                aria-pressed={active}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#101820] bg-[#101820] text-[#F7F8F3]'
                    : 'border-[#101820]/15 bg-[#F7F8F3] text-[#101820] hover:bg-[#101820]/[0.06]'
                }`}
              >
                {mod}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label htmlFor="inq-message" className="block text-xs font-semibold text-[#101820] mb-1.5">
          Notes or rollout timeline (optional)
        </label>
        <textarea
          id="inq-message"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Tell us about your dining room, kitchen setup, or target launch date."
          className="w-full rounded-lg border border-[#101820]/15 bg-white px-3.5 py-2.5 text-sm text-[#101820]"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full min-h-[48px] rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] transition-colors disabled:opacity-60"
      >
        {submitting ? 'Submitting...' : submitLabel}
      </button>
    </form>
  );
}
