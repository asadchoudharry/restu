import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { safeLazy } from '../lib/safe-lazy.ts';
const SupplierRfqHub = safeLazy(() => import('./SupplierRfqHub.tsx').then((m) => ({ default: m.SupplierRfqHub })));
const ProcurementAndApHub = safeLazy(() => import('./ProcurementAndApHub.tsx').then((m) => ({ default: m.ProcurementAndApHub })));
const MarginContractAuditHub = safeLazy(() => import('./MarginContractAuditHub.tsx').then((m) => ({ default: m.MarginContractAuditHub })));
import { BookOpen, Contact, MessageCircle, PackagePlus, Plus, Printer, RotateCcw, Truck, Wallet } from 'lucide-react';
import { printA4TableDocument } from '../utils/printDocument.ts';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { PAKISTAN_BANK_CATALOG } from '../lib/pakistan-banks.ts';

interface Supplier { id: string; name: string; company?: string; contactPerson?: string; phone?: string; whatsapp?: string; email?: string; address?: string; city?: string; category?: string; paymentTermsDays: number; bankName?: string; accountTitle?: string; iban?: string; totals: { purchasedPaisa: number; returnedPaisa: number; paidPaisa: number; openBills: number; balanceDuePaisa: number }; }
interface LedgerEntry { date: string; type: string; reference: string; description: string; debitPaisa: number; creditPaisa: number; runningBalancePaisa: number; }
interface ContactRow { id: string; kind: 'SUPPLIER' | 'CUSTOMER'; name: string; company: string; contactPerson: string; phone: string; whatsapp: string; email: string; address: string; city: string; balancePaisa: number; balanceLabel: string; }

const inp = 'h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm w-full';
async function api(path: string, init?: RequestInit) {
  const res = await fetch(`/api/v1/procurement-ap${path}`, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'Request failed');
  return data;
}

export function BuyerCentreView({ ctx, mode, notify }: { ctx: SystemContextPayload; mode: 'BUYER' | 'CONTACTS'; notify: (m: string) => void }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [ledger, setLedger] = useState<{ entries: LedgerEntry[]; totals: Supplier['totals'] } | null>(null);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ name: '', company: '', contactPerson: '', phone: '', whatsapp: '', email: '', address: '', city: '', category: '', paymentTermsDays: '15', openingPkr: '', bankName: '', accountTitle: '', iban: '' });
  const [buy, setBuy] = useState({ ingredientId: '', qty: '', ratePkr: '', invoice: '', paidPkr: '' });
  const [ret, setRet] = useState({ ingredientId: '', qty: '', ratePkr: '', reason: '' });
  const [pos, setPos] = useState<Array<{ id: string; poNumber: string; supplierId?: string; supplierName: string; status: string; totalPaisa: number; expectedDate: string }>>([]);
  const [poForm, setPoForm] = useState({ ingredientId: '', qty: '', ratePkr: '', expectedDate: new Date().toISOString().slice(0, 10) });
  const [pay, setPay] = useState({ amountPkr: '', method: 'CASH', reference: '' });
  const [contactForm, setContactForm] = useState({ kind: 'CUSTOMER', name: '', phone: '', whatsapp: '', email: '', company: '', address: '', city: '' });
  const [buyerTab, setBuyerTab] = useState<'SUPPLIERS' | 'RFQ' | 'PROCUREMENT_AP' | 'RATE_AUDIT'>('SUPPLIERS');

  const load = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api('/suppliers'), api('/contacts')]);
      setSuppliers(s.suppliers || []); setContacts(c.contacts || []);
      api('/overview').then((o) => setPos(o.purchaseOrders || [])).catch(() => {});
      if (!selectedId && s.suppliers?.length) setSelectedId(s.suppliers[0].id);
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not load Buyer Centre'); }
  }, [selectedId, notify]);
  useEffect(() => { void load(); }, []); // eslint-disable-line
  useEffect(() => {
    if (!selectedId) { setLedger(null); return; }
    api(`/suppliers/${selectedId}/ledger`).then((d) => setLedger({ entries: d.entries, totals: d.totals })).catch(() => setLedger(null));
  }, [selectedId, suppliers]);

  const selected = suppliers.find((s) => s.id === selectedId);
  const act = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); notify(msg); await load(); } catch (e) { notify(e instanceof Error ? e.message : 'Failed'); } };

  if (mode === 'CONTACTS') {
    const rows = contacts.filter((c) => `${c.name} ${c.company} ${c.phone}`.toLowerCase().includes(search.toLowerCase()));
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2"><Contact className="w-4 h-4 text-emerald-700" /> Contacts — Customers &amp; Suppliers</h3>
          <span className="flex items-center gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, company or phone…" className="h-10 px-3 border border-slate-200 rounded-lg text-sm w-64" />
            <button type="button" className="h-10 px-3.5 bg-slate-900 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer" onClick={() => printA4TableDocument({
              title: 'Contacts', subtitle: 'Customers & Suppliers',
              columns: [{ label: 'Name' }, { label: 'Type' }, { label: 'Phone / WhatsApp' }, { label: 'Email' }, { label: 'Address' }, { label: 'Balance', align: 'right' }],
              rows: rows.map((c) => [c.company ? `${c.name} (${c.company})` : c.name, c.kind === 'SUPPLIER' ? 'Supplier' : 'Customer', [c.phone, c.whatsapp !== c.phone ? c.whatsapp : ''].filter(Boolean).join(' · ') || '—', c.email || '—', [c.address, c.city].filter(Boolean).join(', ') || '—', `${formatPKR(c.balancePaisa)} (${c.balanceLabel})`]),
              emptyText: 'No contacts to print.',
            })}><Printer className="w-4 h-4" /> Print A4</button>
          </span>
        </div>
        <div className="border border-slate-100 rounded-xl p-4 space-y-2">
          <p className="text-xs font-bold text-slate-700 flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Add Contact</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <select className={inp} value={contactForm.kind} onChange={(e) => setContactForm({ ...contactForm, kind: e.target.value })} aria-label="Contact type">
              <option value="CUSTOMER">Customer</option>
              <option value="SUPPLIER">Supplier</option>
            </select>
            <input className={inp} placeholder="Name *" value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} />
            <input className={inp} placeholder="Phone *" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} />
            <input className={inp} placeholder="WhatsApp" value={contactForm.whatsapp} onChange={(e) => setContactForm({ ...contactForm, whatsapp: e.target.value })} />
            <input className={inp} placeholder="Email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} />
            <input className={inp} placeholder="Company" value={contactForm.company} onChange={(e) => setContactForm({ ...contactForm, company: e.target.value })} />
            <input className={inp} placeholder="Address" value={contactForm.address} onChange={(e) => setContactForm({ ...contactForm, address: e.target.value })} />
            <input className={inp} placeholder="City" value={contactForm.city} onChange={(e) => setContactForm({ ...contactForm, city: e.target.value })} />
          </div>
          <button type="button" className="h-10 px-4 bg-emerald-700 text-white text-sm font-bold rounded-lg cursor-pointer" onClick={() => act(async () => {
            const r = await api('/contacts', { method: 'POST', body: JSON.stringify(contactForm) });
            if (Array.isArray(r.contacts)) setContacts(r.contacts);
            setContactForm({ kind: contactForm.kind, name: '', phone: '', whatsapp: '', email: '', company: '', address: '', city: '' });
          }, contactForm.kind === 'SUPPLIER' ? 'Supplier contact saved. They now appear in Buyer Centre with their ledger.' : 'Customer contact saved. They now appear in Contacts and Udhaar.')}>Save Contact</button>
        </div>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-2 pr-3">Name</th><th className="pr-3">Type</th><th className="pr-3">Phone / WhatsApp</th><th className="pr-3">Email</th><th className="pr-3">Address</th><th className="text-right">Balance</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map((c) => (
            <tr key={`${c.kind === 'SUPPLIER' ? 'Supplier' : 'Customer'}-${c.id}`}>
              <td className="py-2.5 pr-3"><p className="font-semibold text-slate-900">{c.name}</p>{c.company && <p className="text-xs text-slate-500">{c.company}{c.contactPerson ? ` · ${c.contactPerson}` : ''}</p>}</td>
              <td className="pr-3"><span className={`text-xs font-bold px-2 py-0.5 rounded-full ${c.kind === 'SUPPLIER' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>{c.kind === 'SUPPLIER' ? 'Supplier' : 'Customer'}</span></td>
              <td className="pr-3 font-mono-tabular">{c.phone || '—'}{c.whatsapp && c.whatsapp !== c.phone ? ` · ${c.whatsapp}` : ''}</td>
              <td className="pr-3">{c.email || '—'}</td><td className="pr-3">{[c.address, c.city].filter(Boolean).join(', ') || '—'}</td>
              <td className="text-right font-mono-tabular"><span className="font-bold">{formatPKR(c.balancePaisa)}</span><span className="block text-xs text-slate-500">{c.balanceLabel}</span></td>
            </tr>))}</tbody>
        </table>{!rows.length && <p className="text-sm text-slate-500 py-4">No contacts yet — add your first customer or supplier with the Add Contact form above.</p>}</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { id: 'SUPPLIERS' as const, label: 'Suppliers & Ledger' },
          { id: 'RFQ' as const, label: 'Supplier Portal & RFQ Bids' },
          { id: 'PROCUREMENT_AP' as const, label: 'POs, 3-Way Match & AP' },
          { id: 'RATE_AUDIT' as const, label: 'Vendor Rate Audit' },
        ].map((t) => (
          <button key={t.id} type="button" onClick={() => setBuyerTab(t.id)} className={`px-3.5 py-2 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${buyerTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{t.label}</button>
        ))}
      </div>
      {buyerTab === 'RFQ' && (<Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading…</div>}><SupplierRfqHub ctx={ctx} /></Suspense>)}
      {buyerTab === 'PROCUREMENT_AP' && (<Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading…</div>}><ProcurementAndApHub ctx={ctx} /></Suspense>)}
      {buyerTab === 'RATE_AUDIT' && (<Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading…</div>}><MarginContractAuditHub ctx={ctx} /></Suspense>)}
      {buyerTab === 'SUPPLIERS' && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2"><Truck className="w-4 h-4 text-emerald-700" /> Suppliers</h3>
          {suppliers.map((s) => (
            <button key={s.id} type="button" onClick={() => setSelectedId(s.id)} className={`w-full text-left p-3 border rounded-lg cursor-pointer ${s.id === selectedId ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200'}`}>
              <span className="flex items-center justify-between gap-2"><span className="font-semibold text-slate-900 text-sm">{s.name}</span><span className="font-mono-tabular text-sm font-bold text-amber-700">{formatPKR(s.totals.balanceDuePaisa)}</span></span>
              <span className="block text-xs text-slate-500">{[s.company, s.phone, s.city].filter(Boolean).join(' · ') || 'No contact details'} · {s.totals.openBills} open bills</span>
            </button>
          ))}
          {!suppliers.length && <p className="text-sm text-slate-500">No suppliers yet. Add your first supplier below, for example your drinks distributor. Every purchase, return and payment will then be recorded in their ledger.</p>}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <p className="text-xs font-bold text-slate-700 flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Add or update supplier</p>
            <input className={inp} placeholder="Supplier name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input className={inp} placeholder="Company" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              <input className={inp} placeholder="Contact person" value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} />
              <input className={inp} placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              <input className={inp} placeholder="WhatsApp" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} />
              <input className={inp} placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <input className={inp} placeholder="City" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              <input className={inp} placeholder="Category (Beverages, Meat…)" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
              <input className={inp} type="number" placeholder="Payment terms (days)" value={form.paymentTermsDays} onChange={(e) => setForm({ ...form, paymentTermsDays: e.target.value })} />
            </div>
            <input className={inp} placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <select className={inp} value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })}><option value="">Select bank / wallet</option>{[...new Set(PAKISTAN_BANK_CATALOG.map((b) => b.group))].map((group) => (<optgroup key={group} label={group}>{PAKISTAN_BANK_CATALOG.filter((b) => b.group === group).map((b) => (<option key={b.name} value={b.name}>{b.name}</option>))}</optgroup>))}</select>
              <input className={inp} placeholder="Account title" value={form.accountTitle} onChange={(e) => setForm({ ...form, accountTitle: e.target.value })} />
            </div>
            <input className={inp} placeholder="IBAN / account number" value={form.iban} onChange={(e) => setForm({ ...form, iban: e.target.value })} />
            <input className={inp} type="number" placeholder="Opening balance we owe (PKR)" value={form.openingPkr} onChange={(e) => setForm({ ...form, openingPkr: e.target.value })} />
            <button type="button" className="w-full h-10 bg-emerald-700 text-white text-sm font-bold rounded-lg cursor-pointer" onClick={() => act(async () => {
              const r = await api('/suppliers', { method: 'POST', body: JSON.stringify({ ...form, paymentTermsDays: Number(form.paymentTermsDays) || 15, openingBalancePaisa: Math.round((Number(form.openingPkr) || 0) * 100) }) });
              setSelectedId(r.supplier.id); setForm({ name: '', company: '', contactPerson: '', phone: '', whatsapp: '', email: '', address: '', city: '', category: '', paymentTermsDays: '15', openingPkr: '', bankName: '', accountTitle: '', iban: '' });
            }, 'Supplier saved. They now also appear in Contacts.')}>Save Supplier</button>
          </div>
        </div>

        <div className="lg:col-span-2 space-y-6">
          {selected && ledger ? (<>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[['Purchased', ledger.totals.purchasedPaisa], ['Returned', ledger.totals.returnedPaisa], ['Paid', ledger.totals.paidPaisa], ['Balance due', ledger.totals.balanceDuePaisa]].map(([label, v]) => (
                <div key={label as string} className="bg-white border border-slate-200 rounded-xl p-4"><p className="text-xs font-bold text-slate-500 uppercase">{label}</p><p className="font-mono-tabular font-bold text-slate-900">{formatPKR(v as number)}</p></div>
              ))}
              <div className="bg-white border border-slate-200 rounded-xl p-4"><p className="text-xs font-bold text-slate-500 uppercase">Open bills</p><p className="font-mono-tabular font-bold text-slate-900">{ledger.totals.openBills}</p></div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                <p className="text-sm font-bold flex items-center gap-1.5"><PackagePlus className="w-4 h-4 text-emerald-700" /> Record Purchase</p>
                <select className={inp} value={buy.ingredientId} onChange={(e) => setBuy({ ...buy, ingredientId: e.target.value })}><option value="">Select item…</option>{ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select>
                <div className="grid grid-cols-2 gap-2"><input className={inp} type="number" placeholder="Qty" value={buy.qty} onChange={(e) => setBuy({ ...buy, qty: e.target.value })} /><input className={inp} type="number" placeholder="Rate PKR/unit" value={buy.ratePkr} onChange={(e) => setBuy({ ...buy, ratePkr: e.target.value })} /></div>
                <input className={inp} placeholder="Supplier invoice no." value={buy.invoice} onChange={(e) => setBuy({ ...buy, invoice: e.target.value })} />
                <input className={inp} type="number" placeholder="Paid now (PKR, optional)" value={buy.paidPkr} onChange={(e) => setBuy({ ...buy, paidPkr: e.target.value })} />
                <button type="button" className="w-full h-10 bg-slate-900 text-white text-sm font-bold rounded-lg cursor-pointer" onClick={() => act(() => api(`/suppliers/${selected.id}/purchase`, { method: 'POST', body: JSON.stringify({ vendorInvoiceNumber: buy.invoice, paidPaisa: Math.round((Number(buy.paidPkr) || 0) * 100), lines: [{ ingredientId: buy.ingredientId, qty: Number(buy.qty), unitPricePaisa: Math.round(Number(buy.ratePkr) * 100) }] }) }), 'Purchase saved. Stock, bill and ledger updated.')}>Record Purchase</button>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                <p className="text-sm font-bold flex items-center gap-1.5"><RotateCcw className="w-4 h-4 text-amber-700" /> Record Return</p>
                <select className={inp} value={ret.ingredientId} onChange={(e) => setRet({ ...ret, ingredientId: e.target.value })}><option value="">Select item…</option>{ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select>
                <div className="grid grid-cols-2 gap-2"><input className={inp} type="number" placeholder="Qty" value={ret.qty} onChange={(e) => setRet({ ...ret, qty: e.target.value })} /><input className={inp} type="number" placeholder="Rate PKR/unit" value={ret.ratePkr} onChange={(e) => setRet({ ...ret, ratePkr: e.target.value })} /></div>
                <input className={inp} placeholder="Reason (expired, damaged…)" value={ret.reason} onChange={(e) => setRet({ ...ret, reason: e.target.value })} />
                <button type="button" className="w-full h-10 bg-amber-700 text-white text-sm font-bold rounded-lg cursor-pointer" onClick={() => act(() => api(`/suppliers/${selected.id}/returns`, { method: 'POST', body: JSON.stringify({ reason: ret.reason, lines: [{ ingredientId: ret.ingredientId, qty: Number(ret.qty), unitPricePaisa: Math.round(Number(ret.ratePkr) * 100) }] }) }), 'Return saved. Stock and ledger updated.')}>Record Return</button>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                <p className="text-sm font-bold flex items-center gap-1.5"><Wallet className="w-4 h-4 text-emerald-700" /> Record Payment</p>
                <input className={inp} type="number" placeholder="Amount PKR" value={pay.amountPkr} onChange={(e) => setPay({ ...pay, amountPkr: e.target.value })} />
                <select className={inp} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{['CASH', 'IBFT', 'RAAST', 'CHEQUE'].map((m) => <option key={m}>{m}</option>)}</select>
                <input className={inp} placeholder="Reference (optional)" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
                <p className="text-xs text-slate-500">Payments are applied to the oldest open bill first.</p>
                <button type="button" className="w-full h-10 bg-emerald-700 text-white text-sm font-bold rounded-lg cursor-pointer" onClick={() => act(() => api(`/suppliers/${selected.id}/payments`, { method: 'POST', body: JSON.stringify({ amountPaisa: Math.round(Number(pay.amountPkr) * 100), method: pay.method, reference: pay.reference }) }), 'Payment recorded. Outstanding balance updated.')}>Record Payment</button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <p className="text-sm font-bold flex items-center gap-1.5"><MessageCircle className="w-4 h-4 text-emerald-700" /> Purchase Order on WhatsApp</p>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                <select className={inp} value={poForm.ingredientId} onChange={(e) => setPoForm({ ...poForm, ingredientId: e.target.value })}><option value="">Select item…</option>{ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select>
                <input className={inp} type="number" placeholder="Qty" value={poForm.qty} onChange={(e) => setPoForm({ ...poForm, qty: e.target.value })} />
                <input className={inp} type="number" placeholder="Rate PKR/unit" value={poForm.ratePkr} onChange={(e) => setPoForm({ ...poForm, ratePkr: e.target.value })} />
                <input className={inp} type="date" value={poForm.expectedDate} onChange={(e) => setPoForm({ ...poForm, expectedDate: e.target.value })} />
                <button type="button" className="h-10 bg-emerald-700 text-white text-sm font-bold rounded-lg cursor-pointer" onClick={() => act(async () => {
                  const r = await api('/purchase-orders', { method: 'POST', body: JSON.stringify({ supplierName: selected.name, supplierPhone: selected.whatsapp || selected.phone, expectedDate: poForm.expectedDate, paymentTermsDays: selected.paymentTermsDays, lines: [{ ingredientId: poForm.ingredientId, orderedQty: Number(poForm.qty), unitPricePaisa: Math.round(Number(poForm.ratePkr) * 100) }] }) });
                  const w = await api(`/purchase-orders/${r.po.id}/whatsapp`);
                  window.open(w.whatsappUrl, '_blank');
                }, 'Purchase order created. WhatsApp is open — press Send to share it.')}>Create & Send on WhatsApp</button>
              </div>
              <div className="space-y-1.5">{pos.filter((po) => po.supplierId === selected.id || po.supplierName === selected.name).slice(0, 8).map((po) => (
                <div key={po.id} className="flex items-center justify-between gap-2 text-sm border border-slate-100 rounded-lg px-3 py-2">
                  <span><strong>{po.poNumber}</strong> · {po.status} · {po.expectedDate} · <span className="font-mono-tabular">{formatPKR(po.totalPaisa)}</span></span>
                  <button type="button" className="h-8 px-3 bg-emerald-600 text-white text-xs font-bold rounded-lg cursor-pointer" onClick={() => act(async () => { const w = await api(`/purchase-orders/${po.id}/whatsapp`); window.open(w.whatsappUrl, '_blank'); }, 'WhatsApp is open with the purchase order.')}>Send on WhatsApp</button>
                </div>))}</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2"><BookOpen className="w-4 h-4 text-emerald-700" /> {selected.name} — Ledger</h3>
                <button type="button" className="h-9 px-3.5 bg-slate-900 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 cursor-pointer" onClick={() => printA4TableDocument({
                  title: 'Supplier Ledger Statement', subtitle: selected.name,
                  meta: [['Supplier', selected.name], ['Company', selected.company || ''], ['Phone', selected.phone || ''], ['City', selected.city || ''], ['Open bills', String(ledger.totals.openBills)]],
                  columns: [{ label: 'Date' }, { label: 'Detail' }, { label: 'Ref' }, { label: 'Purchase (+)', align: 'right' }, { label: 'Paid/Return (−)', align: 'right' }, { label: 'Balance', align: 'right' }],
                  rows: ledger.entries.map((e) => [String(e.date).slice(0, 10), e.description, e.reference, e.debitPaisa ? formatPKR(e.debitPaisa) : '—', e.creditPaisa ? formatPKR(e.creditPaisa) : '—', formatPKR(e.runningBalancePaisa)]),
                  totals: [['Purchased', formatPKR(ledger.totals.purchasedPaisa)], ['Returned', formatPKR(ledger.totals.returnedPaisa)], ['Paid', formatPKR(ledger.totals.paidPaisa)], ['Balance due', formatPKR(ledger.totals.balanceDuePaisa)]],
                  emptyText: 'No ledger entries yet.',
                })}><Printer className="w-4 h-4" /> Print A4 Statement</button>
              </div>
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-2 px-4">Date</th><th className="pr-3">Detail</th><th className="pr-3">Ref</th><th className="pr-3 text-right">Purchase (+)</th><th className="pr-3 text-right">Paid/Return (−)</th><th className="px-4 text-right">Balance</th></tr></thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">{ledger.entries.map((e, i) => (
                  <tr key={i}><td className="py-2.5 px-4">{String(e.date).slice(0, 10)}</td><td className="pr-3 font-sans">{e.description}</td><td className="pr-3">{e.reference}</td>
                    <td className="pr-3 text-right">{e.debitPaisa ? formatPKR(e.debitPaisa) : '—'}</td><td className="pr-3 text-right text-emerald-700">{e.creditPaisa ? formatPKR(e.creditPaisa) : '—'}</td>
                    <td className="px-4 text-right font-bold">{formatPKR(e.runningBalancePaisa)}</td></tr>))}</tbody>
              </table>{!ledger.entries.length && <p className="text-sm text-slate-500 p-4">No entries yet. Record the first purchase to start this ledger.</p>}</div>
            </div>
          </>) : <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">Select or add a supplier to see the full account here: purchases, returns, payments and outstanding balance.</div>}
        </div>
      </div>
      )}
    </div>
  );
}
