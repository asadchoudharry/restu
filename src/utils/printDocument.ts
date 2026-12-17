/**
 * Zero-Chrome Isolated Document & Receipt Print Engine.
 * Prints ONLY the target document/receipt DOM element inside a clean hidden iframe
 * so sidebars, navbars, action buttons, and background app screens are NEVER printed.
 *
 * A4 documents use the tenant's editable A4 template (Print Centre ->
 * Templates -> A4 Document Templates): design, letterhead fields, header/footer
 * text, orientation, margin and accent colour. App.tsx publishes the saved
 * settings via setA4PrintSettings() on every context load, so every A4 print
 * in the system - old reports and new modules alike - follows one template.
 */

export type A4TemplateDesign = 'CLASSIC' | 'MODERN' | 'MINIMAL';

export interface A4PrintSettings {
  design: A4TemplateDesign;
  headerText: string;
  footerText: string;
  showLogo: boolean;
  showBusinessName: boolean;
  showAddressPhone: boolean;
  showNtnStrn: boolean;
  orientation: 'PORTRAIT' | 'LANDSCAPE';
  marginMm: number;
  accentColor: string;
  businessName: string;
  logoUrl: string;
  address: string;
  phone: string;
  ntn: string;
  strn: string;
}

export const DEFAULT_A4_PRINT_SETTINGS: A4PrintSettings = {
  design: 'MODERN',
  headerText: '',
  footerText: '',
  showLogo: true,
  showBusinessName: true,
  showAddressPhone: true,
  showNtnStrn: false,
  orientation: 'PORTRAIT',
  marginMm: 12,
  accentColor: '#047857',
  businessName: '',
  logoUrl: '',
  address: '',
  phone: '',
  ntn: '',
  strn: '',
};

const A4_SETTINGS_KEY = 'zb-a4-print-settings';

export function sanitizeA4PrintSettings(raw: unknown): A4PrintSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const accent = String(o.accentColor || '');
  return {
    design: (['CLASSIC', 'MODERN', 'MINIMAL'].includes(String(o.design))
      ? o.design
      : DEFAULT_A4_PRINT_SETTINGS.design) as A4TemplateDesign,
    headerText: String(o.headerText ?? '').slice(0, 300),
    footerText: String(o.footerText ?? '').slice(0, 300),
    showLogo: o.showLogo !== false,
    showBusinessName: o.showBusinessName !== false,
    showAddressPhone: o.showAddressPhone !== false,
    showNtnStrn: o.showNtnStrn === true,
    orientation: o.orientation === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT',
    marginMm: Math.max(6, Math.min(25, Math.round(Number(o.marginMm) || DEFAULT_A4_PRINT_SETTINGS.marginMm))),
    accentColor: /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : DEFAULT_A4_PRINT_SETTINGS.accentColor,
    businessName: String(o.businessName ?? '').slice(0, 120),
    logoUrl: String(o.logoUrl ?? '').slice(0, 600_000),
    address: String(o.address ?? '').slice(0, 200),
    phone: String(o.phone ?? '').slice(0, 60),
    ntn: String(o.ntn ?? '').slice(0, 40),
    strn: String(o.strn ?? '').slice(0, 40),
  };
}

export function setA4PrintSettings(settings: Partial<A4PrintSettings>): void {
  try {
    localStorage.setItem(A4_SETTINGS_KEY, JSON.stringify(sanitizeA4PrintSettings(settings)));
  } catch { /* storage unavailable */ }
}

export function getA4PrintSettings(): A4PrintSettings {
  try {
    const raw = localStorage.getItem(A4_SETTINGS_KEY);
    if (raw) return sanitizeA4PrintSettings(JSON.parse(raw));
  } catch { /* fall through */ }
  return { ...DEFAULT_A4_PRINT_SETTINGS };
}

export function escapePrintHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildA4LetterheadHtml(s: A4PrintSettings, title?: string, subtitle?: string): string {
  const identityLines: string[] = [];
  if (s.showAddressPhone && (s.address || s.phone)) identityLines.push([s.address, s.phone].filter(Boolean).join(' · '));
  if (s.showNtnStrn && (s.ntn || s.strn)) identityLines.push([s.ntn ? `NTN ${s.ntn}` : '', s.strn ? `STRN ${s.strn}` : ''].filter(Boolean).join(' · '));
  if (s.headerText.trim()) identityLines.push(s.headerText.trim());
  const logo = s.showLogo && s.logoUrl
    ? `<img src="${escapePrintHtml(s.logoUrl)}" alt="" style="height:44px;width:auto;max-width:140px;object-fit:contain;" />` : '';
  const name = s.showBusinessName && s.businessName
    ? `<div style="font-size:${s.design === 'MINIMAL' ? '17px' : '20px'};font-weight:800;color:#0f172a;line-height:1.15;">${escapePrintHtml(s.businessName)}</div>` : '';
  const titleHtml = title
    ? `<div style="text-align:right;"><div style="font-size:15px;font-weight:800;color:${s.accentColor};text-transform:uppercase;letter-spacing:.02em;">${escapePrintHtml(title)}</div>${subtitle ? `<div style="font-size:11px;color:#475569;margin-top:2px;white-space:pre-line;">${escapePrintHtml(subtitle)}</div>` : ''}</div>` : '';
  const rule = s.design === 'MINIMAL' ? 'border-bottom:1px solid #e2e8f0;'
    : s.design === 'CLASSIC' ? `border-bottom:3px double ${s.accentColor};`
    : `border-bottom:3px solid ${s.accentColor};`;
  return `<div data-a4-letterhead="true" style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding-bottom:10px;margin-bottom:14px;${rule}"><div style="display:flex;align-items:center;gap:12px;min-width:0;">${logo}<div>${name}${identityLines.map((l) => `<div style="font-size:11px;color:#475569;margin-top:2px;white-space:pre-line;">${escapePrintHtml(l)}</div>`).join('')}</div></div>${titleHtml}</div>`;
}

export function buildA4FooterHtml(s: A4PrintSettings): string {
  const generated = new Date().toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });
  const left = s.footerText.trim() || (s.businessName ? `Generated by ${s.businessName}` : 'Generated document');
  return `<div data-a4-footer="true" style="margin-top:18px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;gap:12px;font-size:10px;color:#64748b;"><span style="white-space:pre-line;">${escapePrintHtml(left)}</span><span>${escapePrintHtml(generated)}</span></div>`;
}

function a4PageCss(s: A4PrintSettings, orientation: 'PORTRAIT' | 'LANDSCAPE'): string {
  return `
    @page { size: A4 ${orientation.toLowerCase()}; margin: ${s.marginMm}mm; }
    html, body { width: 100%; margin: 0; padding: 0; background: #fff !important; color: #0f172a !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-family: Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    * { box-shadow: none !important; }
    table { page-break-inside: auto; border-collapse: collapse; width: 100%; }
    tr { page-break-inside: avoid; page-break-after: auto; }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    .no-print { display: none !important; }
    .overflow-y-auto, .overflow-x-auto, .overflow-auto { overflow: visible !important; max-height: none !important; }
    .print-a4-content { background: #fff !important; }
    h1, h2, h3 { page-break-after: avoid; }
    img { max-width: 100%; }
  `;
}

function openPrintIframe(title: string, pageCss: string, bodyHtml: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed'; iframe.style.right = '0'; iframe.style.bottom = '0';
  iframe.style.width = '0'; iframe.style.height = '0'; iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);
  const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!iframeDoc || !iframe.contentWindow) { document.body.removeChild(iframe); return false; }
  const styleNodes: string[] = [];
  document.querySelectorAll('link[rel="stylesheet"], style').forEach((node) => { styleNodes.push(node.outerHTML); });
  iframeDoc.open();
  iframeDoc.write(`<!doctype html><html><head><meta charset="utf-8" /><base href="${window.location.origin}/" /><title>${escapePrintHtml(title)}</title>${styleNodes.join('\n')}<style>${pageCss}</style></head><body>${bodyHtml}</body></html>`);
  iframeDoc.close();
  const triggerPrint = () => {
    try { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); }
    finally { window.setTimeout(() => { if (iframe.parentNode) iframe.parentNode.removeChild(iframe); }, 1000); }
  };
  const imgs = Array.from(iframeDoc.querySelectorAll('img'));
  if (imgs.length === 0) { window.setTimeout(triggerPrint, 120); }
  else {
    let remaining = imgs.length; let done = false;
    const finish = () => { if (done) return; done = true; window.setTimeout(triggerPrint, 120); };
    const onImgDone = () => { remaining -= 1; if (remaining <= 0) finish(); };
    imgs.forEach((img) => {
      if (img.complete) onImgDone();
      else { img.addEventListener('load', onImgDone, { once: true }); img.addEventListener('error', onImgDone, { once: true }); }
    });
    window.setTimeout(finish, 1500);
  }
  return true;
}

export function printElementInIsolation(
  element: HTMLElement | null,
  options: {
    title?: string;
    pageSize?: 'A4' | '80mm';
    letterhead?: boolean;
    footer?: boolean;
    subtitle?: string;
    orientation?: 'PORTRAIT' | 'LANDSCAPE';
  } = {}
): boolean {
  if (!element || typeof window === 'undefined' || typeof document === 'undefined') return false;
  const pageSize = options.pageSize || 'A4';
  const docTitle = (options.title || 'Zill Bill Document').replace(/[<>]/g, '');
  const cloned = element.cloneNode(true) as HTMLElement;
  cloned.querySelectorAll('.no-print, [data-no-print="true"]').forEach((el) => el.remove());
  cloned.querySelectorAll('button, input, select, textarea').forEach((el) => {
    if (!el.closest('[data-a4-keep-controls="true"]')) el.remove();
  });
  if (pageSize === '80mm') {
    const pageCss = `@page { size: 80mm auto; margin: 2mm; } html, body { width: 76mm; margin: 0 auto; padding: 0; background: #fff !important; color: #000 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; } * { box-shadow: none !important; }`;
    return openPrintIframe(docTitle, pageCss, `<div id="zb-isolated-print-root">${cloned.outerHTML}</div>`);
  }
  const s = getA4PrintSettings();
  const orientation = options.orientation || s.orientation;
  const alreadyBranded = Boolean(cloned.querySelector('[data-a4-letterhead="true"]'));
  const header = options.letterhead && !alreadyBranded ? buildA4LetterheadHtml(s, docTitle, options.subtitle) : '';
  const footer = options.footer ? buildA4FooterHtml(s) : '';
  return openPrintIframe(docTitle, a4PageCss(s, orientation), `<div id="zb-isolated-print-root">${header}${cloned.outerHTML}${footer}</div>`);
}

export interface A4TableDocument {
  title: string;
  subtitle?: string;
  meta?: Array<[string, string]>;
  columns: Array<{ label: string; align?: 'left' | 'right' | 'center' }>;
  rows: Array<Array<string | number>>;
  totals?: Array<[string, string]>;
  notes?: string;
  orientation?: 'PORTRAIT' | 'LANDSCAPE';
  emptyText?: string;
}

export function printA4TableDocument(doc: A4TableDocument): boolean {
  const s = getA4PrintSettings();
  const orientation = doc.orientation || s.orientation;
  const align = (a?: string) => (a === 'right' ? 'right' : a === 'center' ? 'center' : 'left');
  const headBg = s.design === 'MINIMAL' ? '#f8fafc' : s.accentColor;
  const headColor = s.design === 'MINIMAL' ? '#0f172a' : '#ffffff';
  const meta = (doc.meta || []).filter(([, v]) => String(v ?? '').trim() !== '');
  const body = `<div id="zb-isolated-print-root">
    ${buildA4LetterheadHtml(s, doc.title, doc.subtitle)}
    ${meta.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px 28px;margin-bottom:12px;">${meta.map(([k, v]) => `<div style="font-size:11px;"><span style="color:#64748b;font-weight:700;text-transform:uppercase;letter-spacing:.03em;">${escapePrintHtml(k)}:</span> <span style="font-weight:700;color:#0f172a;">${escapePrintHtml(v)}</span></div>`).join('')}</div>` : ''}
    <table><thead><tr>${doc.columns.map((c) => `<th style="text-align:${align(c.align)};background:${headBg};color:${headColor};font-size:11px;font-weight:800;padding:7px 8px;border:1px solid ${s.design === 'MINIMAL' ? '#e2e8f0' : headBg};">${escapePrintHtml(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${doc.rows.length
      ? doc.rows.map((row, i) => `<tr style="background:${i % 2 ? '#f8fafc' : '#ffffff'};">${row.map((cell, j) => `<td style="text-align:${align(doc.columns[j]?.align)};font-size:11.5px;color:#1e293b;padding:6px 8px;border:1px solid #e2e8f0;vertical-align:top;">${escapePrintHtml(cell)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${doc.columns.length}" style="text-align:center;font-size:12px;color:#64748b;padding:18px;border:1px solid #e2e8f0;">${escapePrintHtml(doc.emptyText || 'No records to print.')}</td></tr>`}
    </tbody></table>
    ${(doc.totals || []).length ? `<div style="margin-top:12px;margin-left:auto;width:fit-content;min-width:260px;">${(doc.totals || []).map(([k, v], i, arr) => `<div style="display:flex;justify-content:space-between;gap:32px;font-size:${i === arr.length - 1 ? '13px' : '11.5px'};font-weight:${i === arr.length - 1 ? '800' : '600'};color:#0f172a;padding:4px 0;${i === arr.length - 1 ? `border-top:2px solid ${s.accentColor};` : ''}"><span>${escapePrintHtml(k)}</span><span>${escapePrintHtml(v)}</span></div>`).join('')}</div>` : ''}
    ${doc.notes ? `<div style="margin-top:14px;font-size:11px;color:#475569;white-space:pre-line;">${escapePrintHtml(doc.notes)}</div>` : ''}
    ${buildA4FooterHtml(s)}
  </div>`;
  return openPrintIframe(doc.title, a4PageCss(s, orientation), body);
}
