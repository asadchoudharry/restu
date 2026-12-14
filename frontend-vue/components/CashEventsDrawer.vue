<script setup lang="ts">
import { computed, ref } from 'vue';

export type CashEventKind = 'PAY_IN' | 'PAY_OUT' | 'NO_SALE';

const props = defineProps<{
  open: boolean;
  shiftNumber: number;
  userRole: 'OWNER' | 'MANAGER' | 'CASHIER' | 'WAITER' | 'KITCHEN';
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'executed', payload: unknown): void;
  (e: 'error', msg: string): void;
}>();

const eventType = ref<CashEventKind>('PAY_OUT');
const amountPkr = ref('');
const reasonCode = ref('PETTY_CASH');
const reasonNote = ref('');
const managerPin = ref('');
const busy = ref(false);

const reasonOptions = computed(() => {
  if (eventType.value === 'PAY_IN') {
    return [
      { code: 'FLOAT_TOPUP', label: 'Float Top-Up' },
      { code: 'SAFE_REPLENISH', label: 'Safe Replenish' },
      { code: 'CHANGE_RETURN', label: 'Change Return' },
    ];
  }
  if (eventType.value === 'NO_SALE') {
    return [
      { code: 'CHANGE_MAKING', label: 'Making Change' },
      { code: 'BILL_CHECK', label: 'Bill / Note Inspection' },
      { code: 'DRAWER_JAM', label: 'Drawer Jam Check' },
    ];
  }
  return [
    { code: 'PETTY_CASH', label: 'Petty Cash' },
    { code: 'MANDI_QUICK_BUY', label: 'Mandi Quick-Buy (M-04)' },
    { code: 'SAFE_DROP', label: 'Safe Drop' },
    { code: 'STAFF_ADVANCE', label: 'Staff Advance' },
  ];
});

const requiresPin = computed(() => {
  if (props.userRole === 'OWNER' || props.userRole === 'MANAGER') return false;
  if (eventType.value === 'NO_SALE') return true;
  return Number(amountPkr.value || 0) * 100 >= 200000;
});

function appendKey(key: string) {
  if (amountPkr.value.length >= 7) return;
  amountPkr.value += key;
}

async function submitAndKick() {
  busy.value = true;
  try {
    const endpoint = eventType.value === 'NO_SALE' ? '/api/v1/shifts/no-sale' : '/api/v1/shifts/cash-event';
    const body =
      eventType.value === 'NO_SALE'
        ? {
            reasonCode: reasonCode.value,
            reason: reasonNote.value || reasonCode.value,
            managerPin: managerPin.value || undefined,
          }
        : {
            type: eventType.value,
            amountPaisa: Math.round(Number(amountPkr.value || 0) * 100),
            reasonCode: reasonCode.value,
            reason: reasonNote.value || reasonCode.value,
            managerPin: managerPin.value || undefined,
          };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      emit('error', data.message || 'Cash drawer event rejected');
      return;
    }
    amountPkr.value = '';
    reasonNote.value = '';
    managerPin.value = '';
    emit('executed', data);
    emit('close');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="fixed inset-0 z-50 bg-slate-900/50 flex justify-end">
    <aside class="w-full max-w-md bg-white h-full border-l border-slate-200 flex flex-col">
      <header class="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
        <div>
          <p class="text-xs font-semibold text-slate-500">CORE-01 · Shift #{{ shiftNumber }}</p>
          <h2 class="text-base font-bold text-slate-900">Cash Drawer Events</h2>
        </div>
        <button type="button" class="px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-md" @click="emit('close')">
          Close
        </button>
      </header>

      <div class="flex-1 overflow-y-auto p-5 space-y-4">
        <div class="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
          <button
            v-for="tab in (['PAY_IN', 'PAY_OUT', 'NO_SALE'] as const)"
            :key="tab"
            type="button"
            class="min-h-[44px] rounded-md text-xs font-semibold"
            :class="eventType === tab ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-white'"
            @click="eventType = tab; reasonCode = reasonOptions[0].code"
          >
            {{ tab === 'PAY_IN' ? 'Pay-In' : tab === 'PAY_OUT' ? 'Pay-Out' : 'No-Sale Kick' }}
          </button>
        </div>

        <div v-if="eventType !== 'NO_SALE'" class="space-y-2">
          <label class="block text-xs font-semibold text-slate-600">Amount (PKR)</label>
          <input
            v-model="amountPkr"
            type="text"
            inputmode="numeric"
            placeholder="0"
            class="w-full h-12 px-3 border border-slate-300 rounded-lg text-right font-mono-tabular text-lg font-bold"
          />
          <div class="grid grid-cols-3 gap-1.5">
            <button
              v-for="k in ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0']"
              :key="k"
              type="button"
              class="min-h-[48px] border border-slate-200 rounded-lg font-mono-tabular font-bold text-sm hover:bg-slate-50"
              @click="appendKey(k)"
            >
              {{ k }}
            </button>
            <button
              type="button"
              class="min-h-[48px] bg-slate-100 border border-slate-200 rounded-lg text-xs font-bold"
              @click="amountPkr = amountPkr.slice(0, -1)"
            >
              Del
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <p class="text-xs font-semibold text-slate-600">Structured Reason</p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in reasonOptions"
              :key="opt.code"
              type="button"
              class="min-h-[40px] px-3 rounded-lg border text-xs font-semibold"
              :class="reasonCode === opt.code ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'"
              @click="reasonCode = opt.code"
            >
              {{ opt.label }}
            </button>
          </div>
          <input
            v-model="reasonNote"
            type="text"
            placeholder="Optional note / vendor reference..."
            class="w-full h-10 px-3 border border-slate-200 rounded-lg text-xs"
          />
        </div>

        <div v-if="requiresPin" class="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-1.5">
          <p class="text-xs font-semibold text-amber-900">Manager PIN Override Required (Audited + M-08 CCTV Bookmark)</p>
          <input
            v-model="managerPin"
            type="password"
            maxlength="6"
            placeholder="Enter Manager PIN"
            class="w-full h-11 px-3 bg-white border border-amber-300 rounded-lg font-mono-tabular text-sm"
          />
        </div>
      </div>

      <footer class="p-4 border-t border-slate-200 bg-slate-50">
        <button
          type="button"
          :disabled="busy || (eventType !== 'NO_SALE' && Number(amountPkr) <= 0) || (requiresPin && !managerPin)"
          class="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-sm rounded-lg"
          @click="submitAndKick"
        >
          {{ busy ? 'Executing...' : 'Execute & Kick Drawer' }}
        </button>
      </footer>
    </aside>
  </div>
</template>
