<script setup lang="ts">
import { computed, ref } from 'vue';

interface JournalRowDraft {
  id: string;
  accountCode: string;
  accountName: string;
  debitPkr: number;
  creditPkr: number;
}

const emit = defineEmits<{
  (e: 'posted', payload: unknown): void;
}>();

const sourceFilter = ref<'ALL' | 'Z_REPORT' | 'MANDI' | 'WASTAGE' | 'AGGREGATOR' | 'PAYROLL' | 'MANUAL'>('ALL');
const description = ref('');
const rows = ref<JournalRowDraft[]>([
  { id: '1', accountCode: '5101', accountName: 'Food COGS / Ingredient Usage', debitPkr: 0, creditPkr: 0 },
  { id: '2', accountCode: '1101', accountName: 'Cash on Hand — Till', debitPkr: 0, creditPkr: 0 },
]);
const busy = ref(false);

const sumDebitPaisa = computed(() => rows.value.reduce((s, r) => s + Math.round((Number(r.debitPkr) || 0) * 100), 0));
const sumCreditPaisa = computed(() => rows.value.reduce((s, r) => s + Math.round((Number(r.creditPkr) || 0) * 100), 0));
const isBalanced = computed(() => sumDebitPaisa.value > 0 && sumDebitPaisa.value === sumCreditPaisa.value);

async function postManualJournal() {
  if (!isBalanced.value || !description.value.trim()) return;
  busy.value = true;
  try {
    const res = await fetch('/api/v1/accounting/manual-journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: description.value.trim(),
        idempotencyKey: `vue-man-${Date.now()}`,
        lines: rows.value.map((r) => ({
          accountCode: r.accountCode,
          accountName: r.accountName,
          debitPaisa: Math.round((Number(r.debitPkr) || 0) * 100),
          creditPaisa: Math.round((Number(r.creditPkr) || 0) * 100),
        })),
      }),
    });
    if (res.ok) {
      description.value = '';
      emit('posted', await res.json());
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="f in (['ALL', 'Z_REPORT', 'MANDI', 'WASTAGE', 'AGGREGATOR', 'PAYROLL', 'MANUAL'] as const)"
        :key="f"
        type="button"
        class="px-3 py-1.5 rounded-lg border text-xs font-semibold"
        :class="sourceFilter === f ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'"
        @click="sourceFilter = f"
      >
        {{ f.replace('_', ' ') }}
      </button>
    </div>

    <div class="space-y-2">
      <input
        v-model="description"
        type="text"
        placeholder="Manual Journal Narration"
        class="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
      />
      <div v-for="r in rows" :key="r.id" class="grid grid-cols-3 gap-2">
        <input v-model="r.accountCode" type="text" class="h-9 px-2 border border-slate-200 rounded font-mono-tabular text-xs" />
        <input v-model.number="r.debitPkr" type="number" min="0" placeholder="Debit" class="h-9 px-2 border border-slate-200 rounded font-mono-tabular text-xs text-right" />
        <input v-model.number="r.creditPkr" type="number" min="0" placeholder="Credit" class="h-9 px-2 border border-slate-200 rounded font-mono-tabular text-xs text-right" />
      </div>
    </div>

    <div class="flex items-center justify-between text-xs font-mono-tabular">
      <span>Debit: Rs {{ (sumDebitPaisa / 100).toFixed(2) }} · Credit: Rs {{ (sumCreditPaisa / 100).toFixed(2) }}</span>
      <button
        type="button"
        :disabled="busy || !isBalanced || !description.trim()"
        class="px-4 py-2 bg-emerald-600 disabled:opacity-40 text-white font-bold rounded-lg"
        @click="postManualJournal"
      >
        {{ busy ? 'Posting...' : 'Post Balanced Journal' }}
      </button>
    </div>
  </section>
</template>
