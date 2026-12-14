<script setup lang="ts">
import { computed, ref } from 'vue';

export interface TenderLineItem {
  id: string;
  method: 'CASH' | 'CARD' | 'RAAST' | 'JAZZCASH' | 'EASYPAISA' | 'UDHAAR';
  amountPaisa: number;
  reference?: string;
}

const props = withDefaults(
  defineProps<{
    netSubtotalPaisa: number;
    cashTaxBps?: number;
    digitalTaxBps?: number;
  }>(),
  {
    cashTaxBps: 1600,
    digitalTaxBps: 800,
  }
);

const emit = defineEmits<{
  (e: 'complete', tenders: TenderLineItem[]): void;
}>();

const selectedMethod = ref<TenderLineItem['method']>('CASH');
const tenders = ref<TenderLineItem[]>([]);

function isDigital(method: TenderLineItem['method']): boolean {
  return method === 'CARD' || method === 'RAAST' || method === 'JAZZCASH' || method === 'EASYPAISA';
}

const previewTenders = computed(() =>
  tenders.value.length > 0
    ? tenders.value
    : [{ id: 'preview', method: selectedMethod.value, amountPaisa: props.netSubtotalPaisa }]
);

const taxBreakdown = computed(() => {
  const totalTender = previewTenders.value.reduce((s, t) => s + t.amountPaisa, 0);
  if (props.netSubtotalPaisa <= 0 || totalTender <= 0) {
    return { cashTaxPaisa: 0, digitalTaxPaisa: 0, totalTaxPaisa: 0, savingsPaisa: 0 };
  }
  let allocated = 0;
  const bases = previewTenders.value.map((t) => {
    const share = Math.floor((props.netSubtotalPaisa * t.amountPaisa) / totalTender);
    allocated += share;
    return share;
  });
  bases[0] += props.netSubtotalPaisa - allocated;

  let cashTaxPaisa = 0;
  let digitalTaxPaisa = 0;
  previewTenders.value.forEach((t, idx) => {
    const bps = isDigital(t.method) ? props.digitalTaxBps : props.cashTaxBps;
    const tax = Math.round((bases[idx] * bps) / 10000);
    if (isDigital(t.method)) digitalTaxPaisa += tax;
    else cashTaxPaisa += tax;
  });

  const fullCashTax = Math.round((props.netSubtotalPaisa * props.cashTaxBps) / 10000);
  return {
    cashTaxPaisa,
    digitalTaxPaisa,
    totalTaxPaisa: cashTaxPaisa + digitalTaxPaisa,
    savingsPaisa: Math.max(0, fullCashTax - (cashTaxPaisa + digitalTaxPaisa)),
  };
});

const totalDuePaisa = computed(() => props.netSubtotalPaisa + taxBreakdown.value.totalTaxPaisa);
const paidPaisa = computed(() => tenders.value.reduce((s, t) => s + t.amountPaisa, 0));
const remainingPaisa = computed(() => Math.max(0, totalDuePaisa.value - paidPaisa.value));

function addChip(amountPaisa: number) {
  tenders.value.push({
    id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    method: selectedMethod.value,
    amountPaisa,
  });
}
</script>

<template>
  <section class="bg-white border border-slate-200 rounded-xl overflow-hidden">
    <header class="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
      <div>
        <p class="text-xs font-semibold text-slate-500">CORE-03 Proportional Mixed-Tender Dual-Tax</p>
        <p class="text-xl font-bold font-mono-tabular text-slate-900">Total Due: Rs {{ (totalDuePaisa / 100).toLocaleString() }}</p>
      </div>
      <div v-if="taxBreakdown.savingsPaisa > 0" class="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 font-mono-tabular">
        Digital Tax {{ (digitalTaxBps / 100).toFixed(0) }}% applied — Saved Rs {{ (taxBreakdown.savingsPaisa / 100).toLocaleString() }}
      </div>
    </header>

    <div class="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
      <div class="grid grid-cols-2 gap-2">
        <button
          v-for="m in (['CASH', 'CARD', 'RAAST', 'JAZZCASH', 'EASYPAISA', 'UDHAAR'] as const)"
          :key="m"
          type="button"
          class="min-h-[48px] px-3 rounded-lg border text-xs font-bold"
          :class="selectedMethod === m ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-800 border-slate-200'"
          @click="selectedMethod = m"
        >
          {{ m }} ({{ isDigital(m) ? `${digitalTaxBps / 100}%` : `${cashTaxBps / 100}%` }})
        </button>
      </div>

      <div class="space-y-3">
        <div class="grid grid-cols-4 gap-2">
          <button
            v-for="amt in [50000, 100000, 500000]"
            :key="amt"
            type="button"
            class="min-h-[48px] bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold font-mono-tabular"
            @click="addChip(amt)"
          >
            Rs {{ (amt / 100).toLocaleString() }}
          </button>
          <button
            type="button"
            class="min-h-[48px] bg-emerald-50 border border-emerald-300 rounded-lg text-xs font-bold text-emerald-800"
            @click="addChip(remainingPaisa || totalDuePaisa)"
          >
            Exact
          </button>
        </div>

        <div class="border border-slate-200 rounded-lg p-3 text-xs space-y-1.5 font-mono-tabular">
          <div class="flex justify-between text-slate-600">
            <span>2210-CASH ({{ cashTaxBps / 100 }}%)</span>
            <span>Rs {{ (taxBreakdown.cashTaxPaisa / 100).toFixed(2) }}</span>
          </div>
          <div class="flex justify-between text-emerald-700">
            <span>2210-DIGITAL ({{ digitalTaxBps / 100 }}%)</span>
            <span>Rs {{ (taxBreakdown.digitalTaxPaisa / 100).toFixed(2) }}</span>
          </div>
        </div>

        <button
          type="button"
          :disabled="tenders.length > 0 && remainingPaisa > 0"
          class="w-full min-h-[52px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-sm rounded-lg"
          @click="emit('complete', tenders.length > 0 ? tenders : [{ id: `t-${Date.now()}`, method: selectedMethod, amountPaisa: totalDuePaisa }])"
        >
          Complete & Print Receipt
        </button>
      </div>
    </div>
  </section>
</template>
