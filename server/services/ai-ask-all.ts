// AI Business "ask anything" engine.
//
// Owner requirement (2026-12-18): a random question must be answered from the
// WHOLE tenant database, not only from a few pre-selected intents. Flow:
//   1. Build a sanitized digest of the entire tenant state: aggregates for
//      every domain (sales, menu/recipes, stock/warehouses, customers, staff,
//      tables, accounting, vendors/purchases, reservations, gift cards,
//      corporates, Z reports, feedback, riders, tax, profile) PLUS the actual
//      records that match the question's keywords, searched across every
//      collection in the tenant state (including nested enterprise state).
//   2. If the tenant (or platform) Gemini key is configured, Gemini answers
//      strictly from that digest, in the language of the question.
//   3. Without a key (or if Gemini fails), a deterministic local answer is
//      built from the same digest search so the owner still gets real data,
//      never a generic summary pretending to answer the question.
//
// Secrets never leave the server: PINs, passwords, tokens, API keys and CNICs
// are stripped from the digest; phone numbers are masked.

import type { RektrsDatabase } from '../seed.ts';
import { computeBiInsights } from './ai-bi-engine.ts';
import type { GeminiCreds } from './gemini-tenant.ts';

const SECRET_KEY = /(pin|password|passwd|token|secret|api[-_]?key|cnic|otp|credential|private)/i;
const PHONE_KEY = /(phone|mobile|whatsapp|contactnumber)/i;

function maskPhone(v: string): string {
  const s = String(v);
  return s.length > 4 ? `${s.slice(0, 3)}****${s.slice(-2)}` : '****';
}

/** Deep-sanitize a value for the digest: strip secrets, mask phones, cap size. */
export function sanitizeForAi(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth > 4) return '[nested]';
  if (Array.isArray(value)) return value.slice(0, 30).map((v) => sanitizeForAi(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) continue;
      if (PHONE_KEY.test(k) && typeof v === 'string' && v) { out[k] = maskPhone(v); continue; }
      out[k] = sanitizeForAi(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'what', 'which', 'who', 'when', 'where', 'how',
  'much', 'many', 'show', 'tell', 'give', 'me', 'my', 'our', 'of', 'in', 'on', 'for', 'to',
  'and', 'or', 'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'mein', 'par', 'batao', 'bata',
  'kitna', 'kitni', 'kitne', 'kya', 'kab', 'kahan', 'kaun', 'konsa', 'konsi', 'wala', 'wali',
  'please', 'zara', 'mujhe', 'mera', 'meri', 'hamara', 'total', 'list', 'detail', 'details',
]);

export function questionTokens(question: string): string[] {
  return [...new Set(
    question.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/)
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t))
  )].slice(0, 12);
}

export interface MatchedRecord { collection: string; score: number; record: unknown }

/** Search every collection in the tenant state for records matching the question. */
export function searchTenantRecords(db: RektrsDatabase, question: string, limit = 40): MatchedRecord[] {
  const tokens = questionTokens(question);
  if (!tokens.length) return [];
  const matches: MatchedRecord[] = [];
  const scan = (collection: string, rows: unknown) => {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const hay = JSON.stringify(sanitizeForAi(row)).toLowerCase();
      let score = 0;
      for (const t of tokens) if (hay.includes(t)) score += t.length >= 5 ? 2 : 1;
      // A record must match at least half the meaningful tokens (or 1 of 1-2).
      if (score > 0 && score >= Math.min(3, tokens.length)) {
        matches.push({ collection, score, record: sanitizeForAi(row) });
      }
    }
  };
  for (const [key, value] of Object.entries(db as unknown as Record<string, unknown>)) {
    if (Array.isArray(value)) scan(key, value);
    else if (value && typeof value === 'object') {
      for (const [subKey, subVal] of Object.entries(value as Record<string, unknown>)) {
        if (Array.isArray(subVal)) scan(`${key}.${subKey}`, subVal);
      }
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, limit);
}

const rs = (paisa: unknown) => Math.round(Number(paisa || 0) / 100);
const dayKey = (iso: unknown) => String(iso || '').slice(0, 10);

/** Aggregates across every domain of the tenant state (real data only). */
export function buildTenantDigest(db: RektrsDatabase, question: string) {
  const today = new Date().toISOString().slice(0, 10);
  const orders = db.orders || [];
  const paid = orders.filter((o: any) => o.status === 'PAID' || o.status === 'COMPLETED');
  const open = orders.filter((o: any) => ['HELD', 'FIRED', 'OPEN', 'PARKED'].includes(String(o.status)));
  const salesByDay = new Map<string, { orders: number; salesRs: number }>();
  const salesByChannel = new Map<string, { orders: number; salesRs: number }>();
  const salesByTable = new Map<string, { orders: number; salesRs: number }>();
  for (const o of paid as any[]) {
    const d = dayKey(o.createdAt || o.paidAt);
    const cur = salesByDay.get(d) || { orders: 0, salesRs: 0 };
    cur.orders += 1; cur.salesRs += rs(o.totalPaisa); salesByDay.set(d, cur);
    const ch = String(o.orderType || o.channel || o.type || 'UNKNOWN');
    const c = salesByChannel.get(ch) || { orders: 0, salesRs: 0 };
    c.orders += 1; c.salesRs += rs(o.totalPaisa); salesByChannel.set(ch, c);
    const tb = String(o.tableName || o.tableId || '-');
    const t = salesByTable.get(tb) || { orders: 0, salesRs: 0 };
    t.orders += 1; t.salesRs += rs(o.totalPaisa); salesByTable.set(tb, t);
  }
  const bi = computeBiInsights(db);
  const ingredients = (db.ingredients || []) as any[];
  const journals = (db.journals || []) as any[];
  const journalByAccount = new Map<string, { debitRs: number; creditRs: number }>();
  for (const j of journals) {
    for (const line of j.lines || j.entries || []) {
      const name = String(line.accountName || line.account || line.accountCode || '?');
      const cur = journalByAccount.get(name) || { debitRs: 0, creditRs: 0 };
      cur.debitRs += rs(line.debitPaisa ?? line.debit);
      cur.creditRs += rs(line.creditPaisa ?? line.credit);
      journalByAccount.set(name, cur);
    }
  }
  const ent: any = (db as any).enterprise || {};
  const digest = {
    generatedAt: new Date().toISOString(),
    today,
    currency: db.currency || 'PKR',
    note: 'All money values below are in Rupees (Rs) unless a field name ends with Paisa (divide by 100).',
    branch: db.branchName,
    businessProfile: sanitizeForAi((db as any).enterpriseProfile || {}),
    taxConfig: sanitizeForAi((db as any).taxConfig || {}),
    sales: {
      totalOrders: orders.length,
      paidOrders: paid.length,
      openOrders: open.map((o: any) => ({ number: o.orderNumber ?? o.id, table: o.tableName || o.tableId, status: o.status, totalRs: rs(o.totalPaisa), items: (o.items || []).map((i: any) => `${i.qty}x ${i.name}`) })),
      grossSalesRs: rs(bi.kpis.grossSalesPaisa),
      avgTicketRs: rs(bi.kpis.avgTicketPaisa),
      cashSalesRs: rs(bi.kpis.cashSalesPaisa),
      digitalSalesRs: rs(bi.kpis.digitalSalesPaisa),
      totalDiscountRs: rs(bi.kpis.totalDiscountPaisa),
      voidedOrders: bi.kpis.voidedOrders,
      salesByDay: [...salesByDay.entries()].sort().slice(-31).map(([date, v]) => ({ date, ...v })),
      salesByChannel: [...salesByChannel.entries()].map(([channel, v]) => ({ channel, ...v })),
      salesByTableTop: [...salesByTable.entries()].sort((a, b) => b[1].salesRs - a[1].salesRs).slice(0, 15).map(([table, v]) => ({ table, ...v })),
      topItems: bi.topItems.map((t) => ({ name: t.name, qtySold: t.qtySold, revenueRs: rs(t.revenuePaisa) })),
      recentPaidOrders: (paid as any[]).slice(-25).map((o) => ({
        number: o.orderNumber ?? o.id, date: dayKey(o.createdAt), table: o.tableName || o.tableId,
        type: o.orderType || o.channel, totalRs: rs(o.totalPaisa), discountRs: rs(o.discountPaisa),
        serviceChargeRs: rs(o.serviceChargePaisa), items: (o.items || []).map((i: any) => `${i.qty}x ${i.name}`),
      })),
    },
    menu: {
      totalItems: (db.catalog || []).length,
      sections: ((db as any).menuSections || []).map((s: any) => s.name),
      items: (db.catalog || []).map((m: any) => ({
        name: m.name, urduName: m.urduName || undefined, category: m.category, priceRs: rs(m.pricePaisa),
        station: m.station || undefined, active: m.active !== false,
        recipeLines: Array.isArray(m.recipe) ? m.recipe.length : 0,
      })),
      marginLeaks: bi.marginLeaks.slice(0, 20).map((m) => ({
        name: m.name, priceRs: rs(m.sellingPricePaisa), recipeCostRs: rs(m.recipeCostPaisa), foodCostPct: m.foodCostPct,
      })),
    },
    inventory: {
      totalIngredients: ingredients.length,
      stockValueRs: Math.round(ingredients.reduce((s, i) => s + Number(i.stockQty || 0) * Number(i.avgCostPaisa || 0) / 100, 0)),
      lowOrNegative: ingredients.filter((i) => Number(i.stockQty || 0) <= Number(i.reorderLevel || 0))
        .slice(0, 40).map((i) => ({ name: i.name, stockQty: i.stockQty, unit: i.unit, reorderLevel: i.reorderLevel })),
      warehouses: sanitizeForAi((db as any).warehouses || []),
      warehouseBalances: sanitizeForAi(((db as any).warehouseBalances || []).slice(0, 200)),
      recentStockLogs: sanitizeForAi((db.stockLogs || []).slice(-30)),
    },
    people: {
      staff: (db.staff || []).map((s: any) => ({ name: s.name, role: s.role, active: s.active !== false })),
      customersTotal: (db.customers || []).length,
      topCustomers: sanitizeForAi([...(db.customers || [])].slice(0, 20)),
      riders: sanitizeForAi(db.riders || []),
    },
    floor: {
      tables: (db.tables || []).map((t: any) => ({ name: t.name || t.id, floor: t.floor || t.section, capacity: t.capacity, status: t.status })),
      reservations: sanitizeForAi((db.reservations || []).slice(-20)),
      waitlist: sanitizeForAi(db.waitlist || []),
    },
    accounting: {
      journalsTotal: journals.length,
      journalByAccount: [...journalByAccount.entries()].map(([account, v]) => ({ account, ...v })),
      chartOfAccounts: sanitizeForAi((db as any).chartOfAccounts || []),
      zReports: sanitizeForAi((db.zReports || []).slice(-10)),
      corporates: sanitizeForAi(db.corporates || []),
      giftCardsActive: (db.giftCards || []).filter((g: any) => g.status === 'ACTIVE').length,
    },
    enterprise: sanitizeForAi(ent),
    feedback: sanitizeForAi((db.feedbacks || []).slice(-15)),
    aggregators: sanitizeForAi(db.aggregators || []),
    anomalies: bi.anomalies,
    forecast7Days: bi.forecast7Days.map((d) => ({ day: d.dayLabel, projectedOrders: d.projectedOrders, projectedRevenueRs: rs(d.projectedRevenuePaisa), staff: d.recommendedStaffCount })),
    matchedRecords: searchTenantRecords(db, question),
    collectionSizes: Object.fromEntries(
      Object.entries(db as unknown as Record<string, unknown>)
        .filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length])
    ),
  };
  let json = JSON.stringify(digest);
  if (json.length > 90000) {
    // Keep the matched records and aggregates; trim the bulkiest raw sections.
    const trimmed: any = { ...digest, enterprise: '[trimmed]', inventory: { ...digest.inventory, warehouseBalances: '[trimmed]' } };
    json = JSON.stringify(trimmed);
  }
  return { digest, json };
}

export async function askGeminiAboutTenant(
  creds: GeminiCreds, question: string, digestJson: string
): Promise<string | null> {
  const prompt = [
    'You are the AI Business assistant inside a restaurant management system.',
    'Answer the owner\'s question using ONLY the tenant database digest below. Never invent numbers, names or records.',
    'If the answer is not in the digest, say clearly that this data is not available in the system yet, and name what is missing.',
    'Reply in the same language as the question (Roman Urdu question -> Roman Urdu answer; English -> English; Urdu script -> Urdu).',
    'Be specific: give the actual numbers/names/dates from the digest, short bullet list when helpful. Money is in Rs unless a field ends with Paisa.',
    '',
    `QUESTION: ${question}`,
    '',
    `TENANT DATABASE DIGEST (JSON): ${digestJson}`,
  ].join('\n');
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(creds.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ['x-goog-' + 'api-key']: creds.apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 1200, temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(45000),
      }
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    const text = (json.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('').trim();
    return text || null;
  } catch {
    return null;
  }
}

/** Deterministic fallback: answer from the same whole-database search. */
export function localAnswerFromDigest(db: RektrsDatabase, question: string) {
  const { digest } = buildTenantDigest(db, question);
  const matched = digest.matchedRecords;
  const highlights = [
    { label: 'Gross Sales', value: `Rs ${digest.sales.grossSalesRs.toLocaleString('en-PK')}` },
    { label: 'Paid Orders', value: String(digest.sales.paidOrders) },
    { label: 'Open Orders', value: String(digest.sales.openOrders.length) },
    { label: 'Menu Items', value: String(digest.menu.totalItems) },
    { label: 'Stock Value', value: `Rs ${digest.inventory.stockValueRs.toLocaleString('en-PK')}` },
  ];
  if (matched.length) {
    const lines = matched.slice(0, 8).map((m) => {
      const r: any = m.record;
      const label = r.name || r.orderNumber || r.id || m.collection;
      const bits = Object.entries(r)
        .filter(([k, v]) => ['status', 'totalPaisa', 'pricePaisa', 'stockQty', 'unit', 'category', 'role', 'balancePaisa', 'createdAt'].includes(k) && v !== undefined)
        .map(([k, v]) => `${k}: ${k.endsWith('Paisa') ? `Rs ${rs(v)}` : v}`);
      return `• ${label} (${m.collection})${bits.length ? ` — ${bits.join(', ')}` : ''}`;
    });
    return {
      intent: 'DATABASE_SEARCH',
      source: 'LOCAL_SEARCH' as const,
      answer: `Database mein is sawal se miltay jultay ${matched.length} records milay:\n${lines.join('\n')}\n\nPoora jawab Gemini se lene ke liye Business AI mein apni Gemini API key save karein — phir har sawal ka jawab poori database se ayega.`,
      highlights,
    };
  }
  return {
    intent: 'DATABASE_SUMMARY',
    source: 'LOCAL_SEARCH' as const,
    answer: `Is sawal ka direct record database mein nahi mila. Live summary: ${digest.sales.paidOrders} paid orders se Rs ${digest.sales.grossSalesRs.toLocaleString('en-PK')} sales, ${digest.sales.openOrders.length} open orders, menu mein ${digest.menu.totalItems} items, stock value Rs ${digest.inventory.stockValueRs.toLocaleString('en-PK')}.\n\nPoora jawab Gemini se lene ke liye Business AI mein apni Gemini API key save karein — phir har sawal ka jawab poori database se ayega.`,
    highlights,
  };
}
