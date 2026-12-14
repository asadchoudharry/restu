import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, ExternalLink, RefreshCw } from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { getPackages, type PackagesResponse } from '@zb/lib/api';
import { formatMonthlyPaisa } from '@zb/lib/money';

export function AdminPlansPage() {
  const [data, setData] = useState<PackagesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getPackages();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load plans from GET /api/v1/packages.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  return (
    <AdminLayout
      title="Plans"
      subtitle="Live subscription plans fetched directly from GET /api/v1/packages (single source of truth)."
      action={
        <button
          type="button"
          onClick={() => void loadPlans()}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-72 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white border border-red-200 p-8 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <p className="text-sm text-[#475569]">{error}</p>
          <button
            type="button"
            onClick={() => void loadPlans()}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {(data?.plans ?? []).map((plan) => (
              <article
                key={plan.id}
                className={`rounded-2xl p-6 border flex flex-col justify-between gap-5 ${
                  plan.popular
                    ? 'bg-[#101820] text-white border-[#101820]'
                    : 'bg-white text-[#101820] border-[#101820]/12'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className={`font-mono-tabular ${plan.popular ? 'text-[#C8F546]' : 'text-[#64748B]'}`}>
                      ID: {plan.id}
                    </span>
                    <span className={plan.popular ? 'text-slate-300' : 'text-[#64748B]'}>
                      {plan.popular ? 'Most Popular' : `${plan.trial_days}-day trial`}
                    </span>
                  </div>
                  <div>
                    <h2 className="text-xl font-bold">{plan.name}</h2>
                    <div className="font-mono-tabular text-2xl font-bold mt-2">
                      {formatMonthlyPaisa(plan.monthly_paisa)}
                    </div>
                    <p className={`text-xs font-mono-tabular mt-1 ${plan.popular ? 'text-slate-400' : 'text-[#64748B]'}`}>
                      {plan.monthly_paisa} paisa · {plan.branches} branch(es) · {plan.users} users
                    </p>
                  </div>
                  <ul className="space-y-2 text-xs pt-2 border-t border-current/10">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check
                          className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${plan.popular ? 'text-[#C8F546]' : 'text-[#059669]'}`}
                          aria-hidden="true"
                        />
                        <span className={plan.popular ? 'text-slate-200' : 'text-[#475569]'}>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>

          <div className="rounded-xl bg-white border border-[#101820]/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
            <div className="space-y-1">
              <div className="font-bold text-[#101820]">Sendqon Integration Reference</div>
              <p className="text-[#475569]">
                Sendqon opt-in flags do not alter Zill Bill invoice totals. Sendqon plans are managed exclusively on sendqon.rektrs.com.
              </p>
            </div>
            <a
              href="https://sendqon.rektrs.com"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/15 rounded-lg whitespace-nowrap shrink-0"
            >
              <span>sendqon.rektrs.com</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
