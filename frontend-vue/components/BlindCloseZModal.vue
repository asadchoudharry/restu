<script setup lang="ts">
import { computed, reactive, ref } from 'vue';

export interface PreCloseBlocker {
  code: string;
  moduleId: string;
  message: string;
  actionTarget?: 'DELIVERY' | 'HELD' | 'CLOSE_Z';
}

const props = defineProps<{
  open: boolean;
  shiftNumber: number;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'sealed', zReport: unknown): void;
  (e: 'navigate', target: 'DELIVERY' | 'HELD' | 'CLOSE_Z'): void;
}>();

const denominations = [
  { label: 'Rs 5,000', valuePaisa: 500000 },
  { label: 'Rs 1,000', valuePaisa: 100000 },
  { label: 'Rs 500', valuePaisa: 50000 },
  { label: 'Rs 100', valuePaisa: 10000 },
  { label: 'Rs 50', valuePaisa: 5000 },
  { label: 'Rs 20', valuePaisa: 2000 },
  { label: 'Rs 10', valuePaisa: 1000 },
  { label: 'Coins (Rs 1-5)', valuePaisa: 100 },
];

const counts = reactive<Record<number, number>>({
  500000: 0,
  100000: 0,
  50000: 0,
  10000: 0,
  5000: 0,
  2000: 0,
  1000: 0,
  100: 0,
});

const varianceReason = ref('Exact Match / No Variance');
const blockers = ref<PreCloseBlocker[]>([]);
const busy = ref(false);

const countedCashPaisa = computed(() =>
  denominations.reduce((sum, d) => sum + (counts[d.valuePaisa] || 0) * d.valuePaisa, 0)
);

async function sealShift() {
  busy.value = true;
  blockers.value = [];
  try {
    const res = await fetch('/api/v1/shifts/close-z', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        countedCashPaisa: countedCashPaisa.value,
        varianceReason: varianceReason.value,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      blockers.value = Array.isArray(data.blockers)
        ? data.blockers
        : [{ code: data.error || 'CLOSE_Z_BLOCKED', moduleId: 'CORE-01', message: data.message || 'Close-Z rejected' }];
      return;
    }
    emit('sealed', data.zReport);
    emit('close');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
      <header class="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
        <div>
          <p class="text-xs font-semibold text-slate-500">CORE-01 Blind Close-Z · Zero Expected-Cash Hints</p>
          <h2 class="text-lg font-bold text-slate-900">Seal Shift #{{ shiftNumber }}</h2>
        </div>
        <button type="button" class="px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white" @click="emit('close')">
          Cancel
        </button>
      </header>

      <div class="flex-1 overflow-y-auto p-6 space-y-5">
        <div v-if="blockers.length > 0" class="rounded-xl border border-red-200 bg-red-50 p-4 space-y-2">
          <p class="text-xs font-bold text-red-900">Pre-Close Blockers Must Be Resolved ({{ blockers.length }})</p>
          <div
            v-for="(b, idx) in blockers"
            :key="`${b.code}-${idx}`"
            class="bg-white border border-red-200 rounded-lg p-3 flex items-center justify-between gap-2"
          >
            <div>
              <p class="text-xs font-mono-tabular font-bold text-red-800">{{ b.code }} · {{ b.moduleId }}</p>
              <p class="text-xs text-slate-700">{{ b.message }}</p>
            </div>
            <button
              v-if="b.actionTarget"
              type="button"
              class="px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-md"
              @click="emit('navigate', b.actionTarget)"
            >
              Resolve →
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div v-for="d in denominations" :key="d.valuePaisa" class="flex items-center justify-between p-3 border border-slate-200 rounded-lg">
            <div>
              <p class="text-sm font-semibold text-slate-900">{{ d.label }}</p>
              <p class="text-xs font-mono-tabular text-slate-500">Rs {{ (((counts[d.valuePaisa] || 0) * d.valuePaisa) / 100).toLocaleString() }}</p>
            </div>
            <div class="flex items-center gap-1.5">
              <button type="button" class="w-12 h-12 border border-slate-200 rounded-lg font-bold" @click="counts[d.valuePaisa] = Math.max(0, (counts[d.valuePaisa] || 0) - 1)">-</button>
              <input v-model.number="counts[d.valuePaisa]" type="number" min="0" class="w-16 h-12 text-center border border-slate-200 rounded-lg font-mono-tabular font-bold" />
              <button type="button" class="w-12 h-12 border border-slate-200 rounded-lg font-bold" @click="counts[d.valuePaisa] = (counts[d.valuePaisa] || 0) + 1">+</button>
            </div>
          </div>
        </div>

        <div class="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
          <span class="text-sm font-semibold text-slate-700">Total Physical Cash Counted</span>
          <span class="text-2xl font-bold font-mono-tabular text-slate-900">Rs {{ (countedCashPaisa / 100).toLocaleString() }}</span>
        </div>

        <div class="space-y-2">
          <p class="text-xs font-semibold text-slate-600">Step 2: Structured Variance Reason</p>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="r in ['Exact Match / No Variance', 'Mandi Petty Cash Unlogged', 'Change Error', 'Rider Float Pending', 'Shortage — Manager Review']"
              :key="r"
              type="button"
              class="min-h-[40px] px-3 rounded-lg border text-xs font-semibold"
              :class="varianceReason === r ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'"
              @click="varianceReason = r"
            >
              {{ r }}
            </button>
          </div>
        </div>
      </div>

      <footer class="p-4 border-t border-slate-200 bg-slate-50">
        <button type="button" :disabled="busy" class="w-full min-h-[52px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg" @click="sealShift">
          {{ busy ? 'Sealing...' : `Seal Shift #${shiftNumber} & Post Balanced Z-Journal` }}
        </button>
      </footer>
    </div>
  </div>
</template>
