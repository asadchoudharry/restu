<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{
  customerId: string;
  customerName: string;
  currentDuePaisa: number;
  creditLimitPaisa: number;
}>();

const emit = defineEmits<{
  (e: 'collected', payload: unknown): void;
}>();

const mode = ref<'FULL' | 'PARTIAL'>('FULL');
const partialPkr = ref('');
const method = ref<'CASH' | 'RAAST' | 'JAZZCASH'>('CASH');
const sendWhatsappReceipt = ref(true);
const statementRows = ref<Array<{ timestamp: string; ref: string; kind: string; debitPaisa: number; creditPaisa: number; runningBalancePaisa: number }>>([]);
const busy = ref(false);

async function loadStatement() {
  if (!props.customerId) return;
  const res = await fetch(`/api/v1/customers/${props.customerId}/khata-statement`);
  if (res.ok) {
    const data = await res.json();
    statementRows.value = data.rows || [];
  }
}

watch(() => props.customerId, () => void loadStatement(), { immediate: true });

async function collectDue() {
  busy.value = true;
  try {
    const amountPaisa =
      mode.value === 'FULL' ? props.currentDuePaisa : Math.round(Number(partialPkr.value || 0) * 100);
    const res = await fetch('/api/v1/customers/collect-due', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: props.customerId,
        amountPaisa,
        method: method.value,
        sendWhatsappReceipt: sendWhatsappReceipt.value,
      }),
    });
    if (res.ok) {
      emit('collected', await res.json());
      await loadStatement();
    }
  } finally {
    busy.value = false;
  }
}

async function sendReminder() {
  await fetch(`/api/v1/customers/${props.customerId}/khata-reminder`, { method: 'POST' });
}
</script>

<template>
  <section class="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
    <div class="flex items-center justify-between">
      <div>
        <h3 class="text-base font-bold text-slate-900">{{ customerName }} — Khata Ledger</h3>
        <p class="text-xs font-mono-tabular text-slate-600">
          Available Khata: Rs {{ (Math.max(0, creditLimitPaisa - currentDuePaisa) / 100).toLocaleString() }} / Rs {{ (creditLimitPaisa / 100).toLocaleString() }}
        </p>
      </div>
      <button type="button" class="px-3 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg" @click="sendReminder">
        Send WhatsApp Reminder
      </button>
    </div>

    <div class="grid grid-cols-3 gap-1.5">
      <button
        v-for="m in (['CASH', 'RAAST', 'JAZZCASH'] as const)"
        :key="m"
        type="button"
        class="h-10 rounded-lg border text-xs font-semibold"
        :class="method === m ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'"
        @click="method = m"
      >
        {{ m }}
      </button>
    </div>

    <div class="flex gap-2">
      <button type="button" class="flex-1 h-10 rounded-lg border text-xs font-semibold" :class="mode === 'FULL' ? 'bg-slate-900 text-white' : ''" @click="mode = 'FULL'">
        Full Balance (Rs {{ (currentDuePaisa / 100).toLocaleString() }})
      </button>
      <button type="button" class="flex-1 h-10 rounded-lg border text-xs font-semibold" :class="mode === 'PARTIAL' ? 'bg-slate-900 text-white' : ''" @click="mode = 'PARTIAL'">
        Partial
      </button>
    </div>

    <input
      v-if="mode === 'PARTIAL'"
      v-model="partialPkr"
      type="number"
      placeholder="Partial amount (PKR)"
      class="w-full h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular text-sm"
    />

    <button
      type="button"
      :disabled="busy || currentDuePaisa <= 0"
      class="w-full min-h-[44px] bg-emerald-600 text-white text-xs font-bold rounded-lg"
      @click="collectDue"
    >
      {{ busy ? 'Collecting...' : 'Collect Due & Post Ledger' }}
    </button>

    <table class="w-full text-xs font-mono-tabular">
      <thead class="text-slate-500 border-b border-slate-200">
        <tr>
          <th class="text-left py-2">Ref</th>
          <th class="text-right py-2">Debit</th>
          <th class="text-right py-2">Credit</th>
          <th class="text-right py-2">Balance</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-100">
        <tr v-for="(r, i) in statementRows" :key="i">
          <td class="py-1.5">{{ r.ref }}</td>
          <td class="py-1.5 text-right">{{ r.debitPaisa > 0 ? (r.debitPaisa / 100).toFixed(2) : '—' }}</td>
          <td class="py-1.5 text-right text-emerald-700">{{ r.creditPaisa > 0 ? (r.creditPaisa / 100).toFixed(2) : '—' }}</td>
          <td class="py-1.5 text-right font-bold">{{ (r.runningBalancePaisa / 100).toFixed(2) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
