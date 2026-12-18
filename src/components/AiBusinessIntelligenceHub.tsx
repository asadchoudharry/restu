import React, { useEffect, useState } from 'react';
import { AlertTriangle, BrainCircuit, RefreshCw, Send, Sparkles, TrendingUp } from 'lucide-react';
import { formatPKR } from '../utils/money.ts';
import { PAKISTAN_FORECAST_CITIES, matchTenantCity } from '../lib/pakistan-cities.ts';

interface BiReport {
  generatedAt: string;
  currency: string;
  kpis: {
    totalOrders: number;
    completedOrders: number;
    voidedOrders: number;
    voidRatePct: number;
    grossSalesPaisa: number;
    totalDiscountPaisa: number;
    discountRatePct: number;
    avgTicketPaisa: number;
    cashSalesPaisa: number;
    digitalSalesPaisa: number;
  };
  topItems: Array<{ menuItemId: string; name: string; qtySold: number; revenuePaisa: number }>;
  marginLeaks: Array<{
    menuItemId: string;
    name: string;
    category: string;
    sellingPricePaisa: number;
    recipeCostPaisa: number;
    foodCostPct: number;
    recommendedPricePaisa: number;
    severity: 'CRITICAL' | 'WARNING' | 'HEALTHY';
  }>;
  forecast7Days: Array<{
    dayLabel: string;
    dateIso: string;
    projectedOrders: number;
    projectedRevenuePaisa: number;
    recommendedStaffCount: number;
    demandLevel: 'PEAK' | 'HIGH' | 'NORMAL';
  }>;
  forecastBasis?: { paidOrders: number; activeDays: number; historyDays: number; note: string };
  anomalies: Array<{
    id: string;
    category: string;
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    title: string;
    detail: string;
    impactPaisa?: number;
  }>;
}

export const AiBusinessIntelligenceHub: React.FC = () => {
  const [report, setReport] = useState<BiReport | null>(null);
  // Forecast city: tenant's own city when it matches the saved branch
  // address/name, otherwise blank until the owner picks one.
  const [forecastCity, setForecastCity] = useState('');
  const [weatherSignal, setWeatherSignal] = useState<{
    city: string;
    tempC: number;
    condition: string;
    rainChancePct: number;
    surgeLevel: string;
    deliveryBufferMinutes: number;
    prepSuggestions: string[];
  } | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [targetFoodCostPct, setTargetFoodCostPct] = useState(35);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Copilot Q&A state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{
    intent: string;
    answer: string;
    highlights: Array<{ label: string; value: string }>;
    source?: string;
    model?: string;
  } | null>(null);


  // Tenant Gemini API settings
  const [gemini, setGemini] = useState<{ configured: boolean; enabled: boolean; keyPreview: string | null; model: string; resolvedModel?: string; models: string[]; modelsSource?: string; source: string } | null>(null);
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState('auto');
  const [geminiMsg, setGeminiMsg] = useState<string | null>(null);
  const [geminiBusy, setGeminiBusy] = useState(false);
  useEffect(() => {
    fetch('/api/v1/ai-bi/gemini-settings', { credentials: 'include' })
      .then((r) => r.json()).then((j) => { if (j.settings) { setGemini(j.settings); setGeminiModel(j.settings.model); } }).catch(() => {});
  }, []);
  async function geminiAction(action: 'save' | 'test' | 'remove') {
    setGeminiBusy(true); setGeminiMsg(null);
    try {
      const res = await fetch(action === 'test' ? '/api/v1/ai-bi/gemini-settings/test' : '/api/v1/ai-bi/gemini-settings', {
        method: action === 'remove' ? 'DELETE' : 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: action === 'remove' ? undefined : JSON.stringify({ key: geminiKey, model: geminiModel, enabled: true }),
      });
      const j = await res.json();
      if (j.settings) { setGemini(j.settings); setGeminiModel(j.settings.model || 'auto'); setGeminiKey(''); }
      setGeminiMsg(j.message || (res.ok ? (action === 'save' ? 'Gemini API key saved securely.' : 'Gemini API key removed.') : 'Could not save. Please try again.'));
    } catch { setGeminiMsg('Network error. Please try again.'); } finally { setGeminiBusy(false); }
  }

  async function loadInsights(pct = targetFoodCostPct) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ai-bi/insights?targetFoodCostPct=${pct}`, { credentials: 'include' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || 'Failed to load AI BI insights');
      setReport(json.report);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error loading AI BI');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInsights(targetFoodCostPct);
    // Default the forecast city from the tenant's saved branch details.
    fetch('/api/v1/session/context', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((ctx) => {
        if (!ctx) return;
        const city = matchTenantCity(
          ctx.businessProfile?.address,
          ctx.enterpriseProfile?.branchAddress,
          ctx.branchName
        );
        if (city) setForecastCity((prev) => prev || city);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!forecastCity) {
      setWeatherSignal(null);
      setWeatherError(null);
      return;
    }
    let active = true;
    fetch(`/api/v1/open-apis/weather?city=${encodeURIComponent(forecastCity)}`, {
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((env) => {
        if (!active) return;
        if (env?.data) {
          setWeatherSignal(env.data);
          setWeatherError(null);
        } else {
          setWeatherSignal(null);
          setWeatherError('Weather signal unavailable for the selected city right now.');
        }
      })
      .catch(() => {
        if (active) setWeatherError('Weather signal unavailable for the selected city right now.');
      });
    return () => {
      active = false;
    };
  }, [forecastCity]);

  async function askCopilot(promptText?: string) {
    const q = (promptText ?? question).trim();
    if (!q) return;
    setAsking(true);
    setQuestion(q);
    try {
      const res = await fetch('/api/v1/ai-bi/ask', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q }),
      });
      const json = await res.json();
      if (res.ok) {
        setAnswer({ intent: json.intent, answer: json.answer, highlights: json.highlights || [], source: json.source, model: json.model });
      }
    } finally {
      setAsking(false);
    }
  }

  if (loading && !report) {
    return <div className="p-6 text-sm text-slate-500">Computing real-time AI Business Intelligence…</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <BrainCircuit className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">AI Business Intelligence & Profit Copilot</h2>
            <p className="text-xs text-slate-500">
              Paid-order history only — no sample or assumed numbers. Forecast, margin leaks and anomalies are computed from your real orders and recipes.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-600">
            Target Food Cost %:
            <input
              type="number"
              min={15}
              max={70}
              value={targetFoodCostPct}
              onChange={(e) => {
                const v = Number(e.target.value) || 35;
                setTargetFoodCostPct(v);
                void loadInsights(v);
              }}
              className="ml-1.5 w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs"
            />
          </label>
          <button
            onClick={() => void loadInsights(targetFoodCostPct)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
      {/* Tenant Gemini API Settings */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Gemini API Settings</h3>
            <p className="text-xs text-slate-500">Add your own Google Gemini API key for Business AI, WhatsApp order parsing, prep forecast and menu advice. The key is stored encrypted and never shown again.</p>
          </div>
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${gemini?.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
            {gemini?.enabled ? `Connected ${gemini.keyPreview || ''}` : gemini?.source === 'PLATFORM' ? 'Platform key in use' : 'Not configured'}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <input type="password" autoComplete="off" value={geminiKey} onChange={(e) => setGeminiKey(e.target.value)} placeholder={gemini?.configured ? 'Paste a new key to replace the saved key' : 'Paste your Gemini API key'} className="min-w-64 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-2 text-xs" title="Auto fetches the latest model available to your API key from Google">
            <option value="auto">Auto — latest available{gemini?.resolvedModel ? ` (${gemini.resolvedModel})` : ''}</option>
            {(gemini?.models || []).map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <button disabled={geminiBusy} onClick={() => void geminiAction('save')} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Save Key</button>
          <button disabled={geminiBusy} onClick={() => void geminiAction('test')} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">Test Connection</button>
          {gemini?.configured && <button disabled={geminiBusy} onClick={() => void geminiAction('remove')} className="rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 disabled:opacity-50">Remove</button>}
        </div>
        {geminiMsg && <div className="text-xs font-semibold text-slate-700">{geminiMsg}</div>}
        <p className="text-[11px] text-slate-400">Auto fetches the latest Gemini model available to your API key directly from Google and selects it automatically — no manual model updates needed. Get a key from Google AI Studio (aistudio.google.com/apikey). Only Owner and Manager can change this setting.</p>
      </div>


      {/* Bilingual Copilot Query Box */}
      <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/70 to-white p-4 space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-900">
          <Sparkles className="h-4 w-4 text-indigo-600" /> Ask Anything About Your Restaurant (English / Roman Urdu) — answered from your full database
        </div>
        <div className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void askCopilot()}
            placeholder="Koi bhi sawal poochain — e.g. Kal sab se zyada kis table ne sale di? / Chicken ka stock kitna bacha hai? / Supplier ko kitna dena hai?"
            className="flex-1 rounded-xl border border-indigo-200 bg-white px-3.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            onClick={() => void askCopilot()}
            disabled={asking}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" /> Ask
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            'Aaj ki sales kitni hain?',
            'Sab se zyada bikne wala item konsa hai?',
            'Kitchen warehouse mein minus stock konsa hai?',
            'Supplier ko total kitna dena hai?',
            'Is haftay discount kitna diya gaya?',
            'Menu mein sab se mehnga item konsa hai?',
          ].map((chip) => (
            <button
              key={chip}
              onClick={() => void askCopilot(chip)}
              className="rounded-full border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
            >
              {chip}
            </button>
          ))}
        </div>
        {answer && (
          <div className="rounded-xl border border-indigo-100 bg-white p-3.5 space-y-2">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                {answer.source === 'GEMINI' ? `Gemini · ${answer.model || 'latest'} · full database` : 'Database search'}
              </span>
            </div>
            <div className="whitespace-pre-wrap text-xs font-medium leading-relaxed text-slate-800">{answer.answer}</div>
            {answer.highlights.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {answer.highlights.map((h, i) => (
                  <div key={i} className="rounded-lg bg-slate-50 px-2.5 py-1 text-[11px]">
                    <span className="text-slate-500">{h.label}: </span>
                    <span className="font-bold text-slate-900">{h.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {report && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">Gross Sales</div>
              <div className="mt-1 text-lg font-bold text-slate-900">{formatPKR(report.kpis.grossSalesPaisa)}</div>
              <div className="text-[11px] text-slate-500">{report.kpis.completedOrders} orders</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">Average Ticket</div>
              <div className="mt-1 text-lg font-bold text-slate-900">{formatPKR(report.kpis.avgTicketPaisa)}</div>
              <div className="text-[11px] text-emerald-600">
                Digital {formatPKR(report.kpis.digitalSalesPaisa)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">Void Rate</div>
              <div className="mt-1 text-lg font-bold text-slate-900">{report.kpis.voidRatePct}%</div>
              <div className="text-[11px] text-slate-500">{report.kpis.voidedOrders} voided</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-xs text-slate-500">Discount Leakage</div>
              <div className="mt-1 text-lg font-bold text-slate-900">{report.kpis.discountRatePct}%</div>
              <div className="text-[11px] text-slate-500">{formatPKR(report.kpis.totalDiscountPaisa)}</div>
            </div>
          </div>

          {/* 7-Day Demand Forecast */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <TrendingUp className="h-4 w-4 text-emerald-600" /> 7-Day Demand & Staffing Forecast
              </div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                Forecast city
                <select
                  aria-label="Forecast city"
                  value={forecastCity}
                  onChange={(e) => setForecastCity(e.target.value)}
                  className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold"
                >
                  <option value="">Select city</option>
                  {PAKISTAN_FORECAST_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {forecastCity && weatherSignal && (
              <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900">
                Weather prep signal ({weatherSignal.city}): {weatherSignal.tempC}°C ·{' '}
                {weatherSignal.condition} · Rain {weatherSignal.rainChancePct}% · ETA buffer +
                {weatherSignal.deliveryBufferMinutes}m
                {weatherSignal.prepSuggestions.length > 0 &&
                  ` — ${weatherSignal.prepSuggestions.join(' · ')}`}
              </p>
            )}
            {forecastCity && weatherError && (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">{weatherError}</p>
            )}
            {!forecastCity && (
              <p className="text-xs text-slate-500">
                Select your branch city to add the local weather prep signal to this forecast.
              </p>
            )}
            {report.kpis.completedOrders === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-xs text-slate-500">
                No paid orders recorded yet, so there is no sales history to forecast from. The 7-day
                demand forecast appears once real paid orders come in — nothing is estimated from sample data.
              </p>
            ) : (
            <>
            {report.forecastBasis?.note && (
              <p className="text-[11px] text-slate-500">{report.forecastBasis.note}</p>
            )}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
              {report.forecast7Days.map((d) => (
                <div key={d.dateIso} className="rounded-xl border border-slate-200 p-2.5 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">{d.dayLabel}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        d.demandLevel === 'PEAK'
                          ? 'bg-rose-100 text-rose-700'
                          : d.demandLevel === 'HIGH'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {d.demandLevel}
                    </span>
                  </div>
                  <div className="font-bold text-indigo-700">{formatPKR(d.projectedRevenuePaisa)}</div>
                  <div className="text-[11px] text-slate-500">{d.projectedOrders} orders expected</div>
                </div>
              ))}
            </div>
            </>
            )}
          </div>

          {/* Top selling items (actual order lines) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">Top Selling Items</h3>
            {report.topItems.length === 0 ? (
              <p className="text-xs text-slate-500">
                No item sales recorded yet. Add your menu in Menu Studio and take orders — best
                sellers will rank here from actual sales.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {report.topItems.slice(0, 5).map((item) => (
                  <div key={item.menuItemId} className="rounded-xl border border-slate-200 p-3 text-xs">
                    <div className="font-bold text-slate-900">{item.name}</div>
                    <div className="mt-0.5 text-slate-500">
                      {item.qtySold} sold · {formatPKR(item.revenuePaisa)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Anomalies + Margin Leaks */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <AlertTriangle className="h-4 w-4 text-amber-600" /> Operational Anomaly Radar
              </div>
              {report.anomalies.length === 0 ? (
                <p className="text-xs text-emerald-700">No active revenue, void, or stock anomalies detected.</p>
              ) : (
                <div className="space-y-2">
                  {report.anomalies.map((a) => (
                    <div key={a.id} className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 text-xs">
                      <div className="font-bold text-slate-900">[{a.severity}] {a.title}</div>
                      <div className="mt-0.5 text-slate-600">{a.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">Recipe Food-Cost & Margin Leak Detector</h3>
              {report.marginLeaks.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No costed menu items yet. Add menu items with recipes in Menu Studio so food-cost
                  and margin leaks can be measured from real recipe costs.
                </p>
              ) : (
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-1.5">Dish</th>
                      <th className="py-1.5">Cost %</th>
                      <th className="py-1.5">Price</th>
                      <th className="py-1.5">Suggested</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.marginLeaks.slice(0, 12).map((m) => (
                      <tr key={m.menuItemId}>
                        <td className="py-1.5 font-medium text-slate-900">{m.name}</td>
                        <td className="py-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              m.severity === 'CRITICAL'
                                ? 'bg-rose-100 text-rose-700'
                                : m.severity === 'WARNING'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-emerald-100 text-emerald-700'
                            }`}
                          >
                            {m.foodCostPct}%
                          </span>
                        </td>
                        <td className="py-1.5">{formatPKR(m.sellingPricePaisa)}</td>
                        <td className="py-1.5 font-semibold text-indigo-700">{formatPKR(m.recommendedPricePaisa)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
