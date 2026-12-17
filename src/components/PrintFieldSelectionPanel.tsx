import React, { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { PrintCustomField, PrintFieldSelection, SystemContextPayload } from '../types/rektrs.ts';
import { DEFAULT_PRINT_FIELDS, buildPrintTemplatePreviews, hardwareHub, type ReceiptBranding } from '../lib/hardware-hub.ts';

const FIELD_GROUPS: Array<{ title: string; fields: Array<[keyof PrintFieldSelection, string]> }> = [
  {
    title: 'Header fields',
    fields: [
      ['businessName', 'Restaurant / business name'],
      ['logo', 'Logo (prints on receipt & pre-bill)'],
      ['branch', 'Branch name'],
      ['address', 'Address'],
      ['phone', 'Phone number'],
      ['ntn', 'NTN'],
      ['strn', 'STRN'],
      ['posId', 'POS ID'],
      ['fiscalProvider', 'Fiscal provider line (PRA/FBR)'],
    ],
  },
  {
    title: 'Order fields',
    fields: [
      ['orderNumber', 'Order number'],
      ['channel', 'Channel (Dine-In / Takeaway)'],
      ['dateTime', 'Date & time'],
      ['table', 'Table / Counter'],
      ['guest', 'Guest name'],
      ['itemModifiers', 'Item modifiers'],
      ['itemNotes', 'Item notes'],
    ],
  },
  {
    title: 'Totals & footer fields',
    fields: [
      ['subtotal', 'Subtotal'],
      ['discount', 'Discount'],
      ['serviceCharge', 'Service charge'],
      ['tax', 'Tax line'],
      ['deliveryFee', 'Delivery fee'],
      ['tip', 'Tip'],
      ['tenders', 'Paid / tender lines'],
      ['change', 'Change returned'],
      ['fiscalInvoice', 'Fiscal invoice number'],
      ['footer', 'Footer message'],
    ],
  },
];

const CustomFieldEditor: React.FC<{
  title: string;
  hint: string;
  fields: PrintCustomField[];
  onChange: (next: PrintCustomField[]) => void;
}> = ({ title, hint, fields, onChange }) => (
  <div className="space-y-2">
    <div className="flex items-center justify-between gap-2">
      <div>
        <p className="text-xs font-bold text-slate-800">{title}</p>
        <p className="text-[11px] text-slate-500">{hint}</p>
      </div>
      <button
        type="button"
        onClick={() =>
          onChange([...fields, { id: `cf-${Date.now()}`, label: '', value: '', showLabel: true }])
        }
        className="inline-flex items-center gap-1 h-8 px-2.5 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold rounded-lg cursor-pointer"
      >
        <Plus className="w-3 h-3" /> Add field
      </button>
    </div>
    {fields.length === 0 && (
      <p className="text-[11px] text-slate-400">No custom fields yet. Use Add field to add your own line.</p>
    )}
    {fields.map((f) => (
      <div key={f.id} className="flex flex-wrap items-center gap-2">
        <input
          value={f.label}
          onChange={(e) => onChange(fields.map((x) => (x.id === f.id ? { ...x, label: e.target.value } : x)))}
          placeholder="Label (e.g. WhatsApp)"
          className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs w-36"
        />
        <input
          value={f.value}
          onChange={(e) => onChange(fields.map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x)))}
          placeholder="Value (e.g. 0300-1234567)"
          className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs flex-1 min-w-[160px]"
        />
        <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={f.showLabel}
            onChange={(e) => onChange(fields.map((x) => (x.id === f.id ? { ...x, showLabel: e.target.checked } : x)))}
            className="accent-emerald-600"
          />
          Label print karein
        </label>
        <button
          type="button"
          aria-label="Remove custom field"
          onClick={() => onChange(fields.filter((x) => x.id !== f.id))}
          className="inline-flex items-center gap-1 h-8 px-2 border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold rounded-lg cursor-pointer"
        >
          <Trash2 className="w-3 h-3" /> Remove
        </button>
      </div>
    ))}
  </div>
);

/**
 * Print Station field selection: konsi system field bill par aye / na aye,
 * header/footer mein custom fields add/remove. Server par save hota hai,
 * POS receipt + pre-bill + preview sab par yehi selection lagti hai.
 */
export const PrintFieldSelectionPanel: React.FC<{
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  notify: (msg: string) => void;
}> = ({ ctx, onRefresh, notify }) => {
  const profile = ctx.businessProfile;
  const [fields, setFields] = useState<PrintFieldSelection>({
    ...DEFAULT_PRINT_FIELDS,
    ...(profile?.printFields || {}),
  });
  const [phone, setPhone] = useState(profile?.phone || '');
  const [address, setAddress] = useState(profile?.address || '');
  const [headerFields, setHeaderFields] = useState<PrintCustomField[]>(profile?.customHeaderFields || []);
  const [footerFields, setFooterFields] = useState<PrintCustomField[]>(profile?.customFooterFields || []);
  const [saving, setSaving] = useState(false);
  const [template, setTemplate] = useState<'CLASSIC' | 'CENTERED' | 'MINIMAL'>(
    profile?.receiptTemplateDesign || 'CENTERED'
  );
  const [paperWidth, setPaperWidth] = useState<'80mm' | '72mm' | '58mm'>(
    hardwareHub.getState().printerPaperWidth
  );

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/v1/business/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(profile || {}),
          phone,
          address,
          printFields: fields,
          customHeaderFields: headerFields,
          customFooterFields: footerFields,
          receiptTemplateDesign: template,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.message || data.error || 'Could not save print fields (admin login required).');
        return;
      }
      // Isi terminal par foran apply — agli receipt nayi selection se print hogi.
      hardwareHub.setReceiptBranding({
        businessName: profile?.businessName || ctx.branchName,
        header: profile?.receiptHeader || '',
        footer: profile?.receiptFooter || '',
        logoUrl: profile?.logoDataUrl || '',
        template,
        phone,
        address,
        ntn: profile?.ntn || '',
        strn: profile?.strn || '',
        posId: profile?.posRegistrationId || '',
        printFields: fields,
        customHeaderFields: headerFields,
        customFooterFields: footerFields,
      });
      if (data.context) onRefresh(data.context);
      notify('Print field selection saved — ab har receipt isi selection se print hogi.');
    } catch {
      notify('Could not save print fields — server unreachable.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 min-w-0">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Print Centre — Bill Fields &amp; Custom Fields</h3>
        <p className="text-xs text-slate-500 mt-0.5">
          Jo field tick hai wohi bill par ayegi, jo untick hai woh nahi ayegi (POS ID, NTN waghera bhi).
          Header/footer mein apni custom lines add/remove karein. Save karte hi POS receipt, pre-bill aur
          preview sab par yehi selection lagegi — server par save rehti hai, refresh ke baad bhi.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Restaurant phone (bill header)</label>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0300-1234567"
            className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Restaurant address (bill header)</label>
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Restaurant address"
            className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
          />
        </div>
      </div>

      {FIELD_GROUPS.map((group) => (
        <div key={group.title} className="space-y-2">
          <p className="text-[11px] font-bold uppercase text-slate-500">{group.title}</p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {group.fields.map(([key, label]) => (
              <label
                key={key}
                className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={fields[key]}
                  onChange={(e) => setFields({ ...fields, [key]: e.target.checked })}
                  className="accent-emerald-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      ))}

      <CustomFieldEditor
        title="Custom header fields"
        hint="Bill ke upar apni lines — maslan WhatsApp number, timing, branch code."
        fields={headerFields}
        onChange={setHeaderFields}
      />
      <CustomFieldEditor
        title="Custom footer fields"
        hint="Bill ke neeche apni lines — maslan Wi-Fi password, review link, offer."
        fields={footerFields}
        onChange={setFooterFields}
      />


      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-slate-800">Print templates — every design, as it prints</p>
          <div className="flex items-center gap-2">
            <select
              value={template}
              onChange={(e) => setTemplate(e.target.value as 'CLASSIC' | 'CENTERED' | 'MINIMAL')}
              className="h-9 px-2 border border-slate-300 rounded-lg text-xs font-semibold"
              aria-label="Receipt design template"
            >
              <option value="CENTERED">Centered</option>
              <option value="CLASSIC">Classic</option>
              <option value="MINIMAL">Minimal</option>
            </select>
            <select
              value={paperWidth}
              onChange={(e) => setPaperWidth(e.target.value as '80mm' | '72mm' | '58mm')}
              className="h-9 px-2 border border-slate-300 rounded-lg text-xs font-semibold"
              aria-label="Paper width"
            >
              <option value="80mm">80mm</option>
              <option value="72mm">72mm print (80mm roll)</option>
              <option value="58mm">58mm</option>
            </select>
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          Receipt and pre-bill use one design — same logo, header and footer. Change any field above and
          the previews update; save to apply on paper.
        </p>
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {buildPrintTemplatePreviews(
            {
              businessName: profile?.businessName || ctx.branchName,
              header: profile?.receiptHeader || '',
              footer: profile?.receiptFooter || '',
              logoUrl: profile?.logoDataUrl || '',
              template,
              phone,
              address,
              ntn: profile?.ntn || '',
              strn: profile?.strn || '',
              posId: profile?.posRegistrationId || '',
              printFields: fields,
              customHeaderFields: headerFields,
              customFooterFields: footerFields,
            } as ReceiptBranding,
            ctx.branchName,
            paperWidth
          ).map((tpl) => (
            <div key={tpl.id} className="border border-slate-200 rounded-xl bg-slate-50 p-3 space-y-2">
              <p className="text-[11px] font-bold uppercase text-slate-600">{tpl.title}</p>
              <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
                {tpl.hasLogo && profile?.logoDataUrl && (
                  <img
                    src={profile.logoDataUrl}
                    alt="Receipt logo"
                    className="h-10 max-w-[130px] object-contain mx-auto mb-1"
                  />
                )}
                <pre className="font-mono text-[10px] leading-snug text-slate-900 whitespace-pre-wrap break-words">
                  {tpl.textPreview}
                </pre>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="min-h-[42px] inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'Saving…' : 'Save Print Fields'}</span>
        </button>
      </div>
    </div>
  );
};
