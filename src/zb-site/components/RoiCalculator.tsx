import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Calculator, Check, Layers, Sliders } from 'lucide-react';
import { MARKET_LIST, MARKET_PRESETS, formatMoney, type MarketCode } from '@zb/data/markets';
import { MODULE_NAME_MAP } from '@zb/data/modules';

export interface RoiRecommendation {
  tierName: string;
  moduleCodes: string[];
  summaryText: string;
  marketCode: MarketCode;
  branches: number;
}

interface RoiCalculatorProps {
  onApplyRecommendation?: (rec: RoiRecommendation) => void;
}

export function RoiCalculator({ onApplyRecommendation }: RoiCalculatorProps) {
  const [marketCode, setMarketCode] = useState<MarketCode>('PK');
  const [branches, setBranches] = useState<number>(2);
  const [dailyOrdersPerBranch, setDailyOrdersPerBranch] = useState<number>(140);
  const [avgTicket, setAvgTicket] = useState<number>(MARKET_PRESETS.PK.defaultAvgTicket);
  const [leakagePct, setLeakagePct] = useState<number>(3.5);
  const [stationCount, setStationCount] = useState<number>(3);
  const [appliedFeedback, setAppliedFeedback] = useState(false);

  const market = MARKET_PRESETS[marketCode];

  const handleMarketChange = (code: MarketCode) => {
    setMarketCode(code);
    setAvgTicket(MARKET_PRESETS[code].defaultAvgTicket);
    setAppliedFeedback(false);
  };

  const results = useMemo(() => {
    const monthlyOrders = branches * dailyOrdersPerBranch * 30;
    const monthlyGmv = monthlyOrders * avgTicket;

    // Conservative operational recovery assumptions:
    // 1. Recipe depletion + Blind Close-Z reduces food-cost & cash leakage by ~55% of current variance
    const leakageRecovered = monthlyGmv * (leakagePct / 100) * 0.55;
    // 2. KDS prep sync + faster table turns capture ~3.2% additional peak-hour throughput
    const throughputUplift = monthlyGmv * 0.032;
    // 3. Automated Close-Z, fiscal posting & inventory accounting reclaim ~1.4 hrs/branch/day
    const hoursSavedMonthly = Math.round(branches * 1.4 * 30);

    const totalMonthlyImpact = leakageRecovered + throughputUplift;
    const annualImpact = totalMonthlyImpact * 12;

    // Automatic tier & Operqon module recommendation
    let tierName = 'Starter';
    const codes: string[] = [];

    if (branches >= 5) {
      tierName = 'Enterprise';
      codes.push('M-01', 'M-02', 'M-04', 'M-08', 'E-02', 'E-03', 'E-05');
    } else if (branches >= 2 || stationCount >= 3 || dailyOrdersPerBranch >= 180) {
      tierName = 'Scale';
      codes.push('M-01', 'M-02', 'M-04', 'M-06', 'M-08');
    } else if (stationCount >= 2 || dailyOrdersPerBranch >= 90) {
      tierName = 'Growth';
      codes.push('M-01', 'M-02', 'M-04');
    } else {
      tierName = 'Starter';
      codes.push('M-01');
    }

    // Market-specific fiscal & payment connectors
    if (marketCode === 'PK') {
      codes.push('P-01', 'P-04', 'P-07');
    } else if (marketCode === 'SA') {
      codes.push('P-09', 'P-07');
    } else {
      codes.push('P-07');
    }

    const uniqueCodes = Array.from(new Set(codes));
    const moduleNames = uniqueCodes.map((c) => MODULE_NAME_MAP[c] || c);

    const summaryText = `${branches} branch${branches > 1 ? 'es' : ''}, ${dailyOrdersPerBranch} daily orders/branch (${market.currency}), est. ${formatMoney(totalMonthlyImpact, market)}/mo operational value`;

    return {
      monthlyOrders,
      monthlyGmv,
      leakageRecovered,
      throughputUplift,
      hoursSavedMonthly,
      totalMonthlyImpact,
      annualImpact,
      tierName,
      moduleCodes: uniqueCodes,
      moduleNames,
      summaryText,
    };
  }, [branches, dailyOrdersPerBranch, avgTicket, leakagePct, stationCount, marketCode, market]);

  const quoteHref = `/book-demo?type=pricing&tier=${encodeURIComponent(
    results.tierName
  )}&branches=${encodeURIComponent(String(branches))}&modules=${encodeURIComponent(
    results.moduleNames.join(',')
  )}&roi=${encodeURIComponent(results.summaryText)}`;

  const handleApplyToConfigurator = () => {
    if (!onApplyRecommendation) return;
    onApplyRecommendation({
      tierName: results.tierName,
      moduleCodes: results.moduleCodes,
      summaryText: results.summaryText,
      marketCode,
      branches,
    });
    setAppliedFeedback(true);
    const el = document.getElementById('module-selector');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="rounded-3xl bg-white border border-[#101820]/12 overflow-hidden">
      {/* Header Strip */}
      <div className="px-6 sm:px-8 py-5 bg-[#F7F8F3] border-b border-[#101820]/10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#101820] text-[#C8F546] flex items-center justify-center shrink-0 mt-0.5">
            <Calculator className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#64748B]">Interactive ROI & Stack Estimator</p>
            <h2 className="text-xl sm:text-2xl font-bold text-[#101820] tracking-tight">
              Estimate your monthly savings & recommended Zill Bill stack.
            </h2>
          </div>
        </div>

        {/* Market Currency Switcher */}
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white border border-[#101820]/12 self-start lg:self-auto">
          {MARKET_LIST.map((preset) => (
            <button
              key={preset.code}
              type="button"
              onClick={() => handleMarketChange(preset.code)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                marketCode === preset.code
                  ? 'bg-[#101820] text-[#C8F546]'
                  : 'text-[#475569] hover:text-[#101820]'
              }`}
            >
              {preset.shortLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Main Calculator Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#101820]/10">
        {/* Left: Operational Inputs */}
        <div className="lg:col-span-7 p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#64748B]">
            <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Adjust your restaurant profile</span>
          </div>

          <div className="space-y-5">
            {/* Branches */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="roi-branches" className="font-semibold text-[#101820]">
                  Active restaurant branches
                </label>
                <span className="font-mono-tabular font-bold text-[#101820]">
                  {branches} {branches === 1 ? 'branch' : 'branches'}
                </span>
              </div>
              <input
                id="roi-branches"
                type="range"
                min={1}
                max={20}
                step={1}
                value={branches}
                onChange={(e) => {
                  setBranches(Number(e.target.value));
                  setAppliedFeedback(false);
                }}
                className="w-full accent-[#101820] cursor-pointer"
              />
              <div className="flex justify-between text-[11px] text-[#64748B] font-mono-tabular">
                <span>1 branch</span>
                <span>5 branches</span>
                <span>10 branches</span>
                <span>20 branches</span>
              </div>
            </div>

            {/* Daily Orders */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="roi-orders" className="font-semibold text-[#101820]">
                  Daily orders per branch
                </label>
                <span className="font-mono-tabular font-bold text-[#101820]">
                  {dailyOrdersPerBranch} orders/day
                </span>
              </div>
              <input
                id="roi-orders"
                type="range"
                min={30}
                max={600}
                step={10}
                value={dailyOrdersPerBranch}
                onChange={(e) => {
                  setDailyOrdersPerBranch(Number(e.target.value));
                  setAppliedFeedback(false);
                }}
                className="w-full accent-[#101820] cursor-pointer"
              />
              <div className="flex justify-between text-[11px] text-[#64748B] font-mono-tabular">
                <span>30/day</span>
                <span>150/day</span>
                <span>350/day</span>
                <span>600/day</span>
              </div>
            </div>

            {/* Average Ticket */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="roi-ticket" className="font-semibold text-[#101820]">
                  Average order ticket ({market.currency})
                </label>
                <span className="font-mono-tabular font-bold text-[#101820]">
                  {formatMoney(avgTicket, market)}
                </span>
              </div>
              <input
                id="roi-ticket"
                type="range"
                min={market.avgTicketMin}
                max={market.avgTicketMax}
                step={market.avgTicketStep}
                value={avgTicket}
                onChange={(e) => {
                  setAvgTicket(Number(e.target.value));
                  setAppliedFeedback(false);
                }}
                className="w-full accent-[#101820] cursor-pointer"
              />
              <div className="flex justify-between text-[11px] text-[#64748B] font-mono-tabular">
                <span>{formatMoney(market.avgTicketMin, market)}</span>
                <span>{formatMoney(Math.round((market.avgTicketMin + market.avgTicketMax) / 2), market)}</span>
                <span>{formatMoney(market.avgTicketMax, market)}</span>
              </div>
            </div>

            {/* Leakage & Stations side-by-side */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-1">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <label htmlFor="roi-leakage" className="font-semibold text-[#101820]">
                    Food & cash variance
                  </label>
                  <span className="font-mono-tabular font-bold text-[#101820]">{leakagePct.toFixed(1)}%</span>
                </div>
                <input
                  id="roi-leakage"
                  type="range"
                  min={1}
                  max={8}
                  step={0.5}
                  value={leakagePct}
                  onChange={(e) => setLeakagePct(Number(e.target.value))}
                  className="w-full accent-[#101820] cursor-pointer"
                />
                <p className="text-[11px] text-[#64748B]">
                  Unbilled comps, portion drift & drawer discrepancies
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <label htmlFor="roi-stations" className="font-semibold text-[#101820]">
                    POS + KDS stations / branch
                  </label>
                  <span className="font-mono-tabular font-bold text-[#101820]">{stationCount} screens</span>
                </div>
                <input
                  id="roi-stations"
                  type="range"
                  min={1}
                  max={8}
                  step={1}
                  value={stationCount}
                  onChange={(e) => {
                    setStationCount(Number(e.target.value));
                    setAppliedFeedback(false);
                  }}
                  className="w-full accent-[#101820] cursor-pointer"
                />
                <p className="text-[11px] text-[#64748B]">
                  Counter tills, kitchen KDS boards & expo monitors
                </p>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#101820]/10 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
            <span>
              Monthly order volume:{' '}
              <strong className="font-mono-tabular text-[#101820]">
                {results.monthlyOrders.toLocaleString()} orders
              </strong>
            </span>
            <span>
              Monthly GMV:{' '}
              <strong className="font-mono-tabular text-[#101820]">
                {formatMoney(results.monthlyGmv, market)}
              </strong>
            </span>
          </div>
        </div>

        {/* Right: Projected Operational Value & Stack Output */}
        <div className="lg:col-span-5 dark-surface bg-[#101820] text-white p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div>
              <p className="text-xs font-medium text-[#C8F546]">Projected Operational Impact</p>
              <div className="text-3xl sm:text-4xl font-extrabold font-mono-tabular tracking-tight text-white mt-1.5">
                {formatMoney(results.totalMonthlyImpact, market)}
                <span className="text-sm font-medium text-slate-400"> / month</span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Approx. <span className="font-mono-tabular text-slate-200">{formatMoney(results.annualImpact, market)}</span> annualized across {branches} {branches === 1 ? 'branch' : 'branches'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-3 pt-4 border-t border-white/12">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300">Food-cost & variance recovery</span>
                <span className="font-mono-tabular font-bold text-[#C8F546]">
                  {formatMoney(results.leakageRecovered, market)}/mo
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300">Peak-hour throughput uplift</span>
                <span className="font-mono-tabular font-bold text-white">
                  {formatMoney(results.throughputUplift, market)}/mo
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-300">Close-Z & back-office time saved</span>
                <span className="font-mono-tabular font-bold text-white">
                  {results.hoursSavedMonthly} hrs/mo
                </span>
              </div>
            </div>

            {/* Recommended Tier & Modules */}
            <div className="rounded-2xl bg-white/[0.06] border border-white/12 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                  <Layers className="w-3.5 h-3.5 text-[#C8F546]" aria-hidden="true" />
                  <span>Recommended Package</span>
                </div>
                <span className="text-sm font-bold text-[#C8F546]">{results.tierName}</span>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-200">
                {results.moduleNames.slice(0, 6).map((name) => (
                  <li key={name} className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-[#C8F546] shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{name}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="space-y-2.5">
            {onApplyRecommendation && (
              <button
                type="button"
                onClick={handleApplyToConfigurator}
                className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold rounded-lg bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63] transition-colors cursor-pointer"
              >
                {appliedFeedback ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Applied to Quote Selector Below</span>
                  </>
                ) : (
                  <>
                    <span>Apply Recommended Stack Below</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            )}

            <Link
              to={quoteHref}
              className={`w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold rounded-lg transition-colors ${
                onApplyRecommendation
                  ? 'bg-white/10 text-white hover:bg-white/15 border border-white/15'
                  : 'bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63]'
              }`}
            >
              <span>Request Pricing With This ROI Brief</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
