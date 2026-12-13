<script setup lang="ts">
import { computed, ref } from 'vue';

interface PayoutLine {
  id: string;
  aggregatorOrderId: string;
  csvGrossPaisa: number;
  posGrossPaisa: number;
  commissionPaisa: number;
  promoDiscountPaisa: number;
  whtPaisa: number;
  netPayoutPaisa: number;
  discrepancyCode: string;
  discrepancyNote: string;
}

interface JournalLine {
  accountCode: string;
  accountName: string;
  debitPaisa: number;
  creditPaisa: number;
}

interface PayoutPreview {
  platform: 'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART';
  statementReference: string;
  grossSalesPaisa: number;
  commissionPaisa: number;
  promoDiscountPaisa: number;
  whtPaisa: number;
  netBankPayoutPaisa: number;
  discrepancyCount: number;
  discrepancyTotalPaisa: number;
  status: 'PREVIEW' | 'POSTED';
  journalEntryId?: string | null;
  lines: PayoutLine[];
  journalPreview: JournalLine[];
}

const platform = ref<'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART'>('FOODPANDA');
const statementRef = ref(`FP-WK-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`);
const csvText = ref('');
const dragOver = ref(false);
const loading = ref(false);
const errorMessage = ref<string | null>(null);
const preview = ref<PayoutPreview | null>(null);

const commissionPctLabel = computed(() => {
  if (!preview.value || preview.value.grossSalesPaisa <= 0) return '0.0%';
  return `${((preview.value.commissionPaisa / preview.value.grossSalesPaisa) * 100).toFixed(1)}%`;
});

function formatPKR(paisa: number): string {
  return `Rs ${Math.round(paisa / 100).toLocaleString('en-PK')}`;
}

async function handleFileUpload(file: File) {
  csvText.value = await file.text();
  statementRef.value = file.name.replace(/\.csv$/i, '').toUpperCase().slice(0, 28);
  await previewReconciliation();
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) void handleFileUpload(file);
}

function onDrop(event: DragEvent) {
  dragOver.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (file) void handleFileUpload(file);
}

async function previewReconciliation() {
  if (!csvText.value.trim()) return;
  loading.value = true;
  errorMessage.value = null;
  try {
    const res = await fetch('/api/v1/aggregators/payouts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platform: platform.value,
        statementReference: statementRef.value,
        csvText: csvText.value,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      errorMessage.value = data.message || 'CSV reconciliation failed.';
      preview.value = null;
      return;
    }
    preview.value = data.preview;
  } finally {
    loading.value = false;
  }
}

async function postBalancedPayoutJournal() {
  if (!preview.value || !csvText.value.trim()) return;
  loading.value = true;
  errorMessage.value = null;
  try {
    const res = await fetch('/api/v1/aggregators/payouts/post-journal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platform: preview.value.platform,
        statementReference: preview.value.statementReference,
        csvText: csvText.value,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      errorMessage.value = data.message || 'Failed posting balanced journal.';
      return;
    }
    preview.value = data.batch;
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="max-w-7xl mx-auto p-6 space-y-6 bg-slate-50 min-h-screen">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 class="text-xl font-bold text-slate-900">Aggregator Payout &amp; Commission Reconciliation</h2>
        <p class="text-sm text-slate-500">
          Match weekly Foodpanda / Yango Food / Krave Mart CSV statements against Ledger Account 1205.
        </p>
      </div>
      <div class="flex items-center gap-2">
        <select
          v-model="platform"
          class="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900"
        >
          <option value="FOODPANDA">Foodpanda</option>
          <option value="YANGO_FOOD">Yango Food</option>
          <option value="KRAVE_MART">Krave Mart</option>
        </select>
        <input
          v-model="statementRef"
          type="text"
          class="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono tabular-nums"
          placeholder="Statement Reference"
        />
      </div>
    </div>

    <!-- CSV Dropzone -->
    <label
      class="block border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors"
      :class="dragOver ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-white hover:border-emerald-500'"
      @dragover.prevent="dragOver = true"
      @dragleave="dragOver = false"
      @drop.prevent="onDrop"
    >
      <input type="file" accept=".csv,text/csv" class="hidden" @change="onFileChange" />
      <p class="text-sm font-semibold text-slate-800">
        Drop weekly aggregator payout CSV here or click to upload
      </p>
      <p class="text-xs text-slate-500 mt-1 font-mono">
        aggregator_order_id, gross_pkr, commission_pkr, promo_discount_pkr, wht_pkr, net_payout_pkr
      </p>
    </label>

    <div v-if="errorMessage" class="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
      {{ errorMessage }}
    </div>

    <template v-if="preview">
      <!-- 4 Summary KPI Cards -->
      <div class="grid grid-cols-1 md:grid-cols-4 gap-4 font-mono tabular-nums">
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="font-sans text-xs font-semibold text-slate-500 uppercase">Gross Sales</p>
          <p class="text-2xl font-bold text-slate-900 mt-1">{{ formatPKR(preview.grossSalesPaisa) }}</p>
          <p class="font-sans text-xs text-slate-500 mt-1">Cr 1205 Receivable Clearing</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="font-sans text-xs font-semibold text-slate-500 uppercase">
            Commission ({{ commissionPctLabel }})
          </p>
          <p class="text-2xl font-bold text-red-700 mt-1">-{{ formatPKR(preview.commissionPaisa) }}</p>
          <p class="font-sans text-xs text-slate-500 mt-1">Dr 5201 Commission Expense</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="font-sans text-xs font-semibold text-slate-500 uppercase">WHT &amp; Promo</p>
          <p class="text-2xl font-bold text-amber-700 mt-1">
            -{{ formatPKR(preview.whtPaisa + preview.promoDiscountPaisa) }}
          </p>
          <p class="font-sans text-xs text-slate-500 mt-1">Dr 1402 WHT · Dr 5205 Promo</p>
        </div>
        <div class="bg-emerald-950 text-white border border-emerald-800 rounded-xl p-4">
          <p class="font-sans text-xs font-semibold text-emerald-300 uppercase">Net Bank Transfer</p>
          <p class="text-2xl font-bold mt-1">{{ formatPKR(preview.netBankPayoutPaisa) }}</p>
          <p class="font-sans text-xs text-emerald-300 mt-1">Dr 1010 Bank Account</p>
        </div>
      </div>

      <!-- Discrepancy Table -->
      <div class="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 class="text-sm font-bold text-slate-900">
            Reconciliation Discrepancies ({{ preview.discrepancyCount }} flagged)
          </h3>
          <button
            type="button"
            :disabled="loading || preview.status === 'POSTED'"
            class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold"
            @click="postBalancedPayoutJournal"
          >
            {{ preview.status === 'POSTED' ? 'Balanced Journal Posted' : 'Post Balanced Payout Journal' }}
          </button>
        </div>
        <table class="w-full text-xs">
          <thead class="bg-slate-50 text-slate-500 border-b border-slate-200">
            <tr>
              <th class="text-left px-4 py-2.5 font-semibold">Order ID</th>
              <th class="text-right px-3 py-2.5 font-semibold">CSV Gross</th>
              <th class="text-right px-3 py-2.5 font-semibold">POS Gross</th>
              <th class="text-right px-3 py-2.5 font-semibold">Commission</th>
              <th class="text-right px-3 py-2.5 font-semibold">WHT</th>
              <th class="text-right px-3 py-2.5 font-semibold">Net Payout</th>
              <th class="text-left px-4 py-2.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 font-mono tabular-nums">
            <tr
              v-for="line in preview.lines"
              :key="line.id"
              :class="line.discrepancyCode !== 'MATCHED' ? 'bg-red-50/70' : ''"
            >
              <td class="px-4 py-2.5 font-bold text-slate-900">{{ line.aggregatorOrderId }}</td>
              <td class="px-3 py-2.5 text-right">{{ formatPKR(line.csvGrossPaisa) }}</td>
              <td class="px-3 py-2.5 text-right">{{ formatPKR(line.posGrossPaisa) }}</td>
              <td class="px-3 py-2.5 text-right text-red-700">{{ formatPKR(line.commissionPaisa) }}</td>
              <td class="px-3 py-2.5 text-right">{{ formatPKR(line.whtPaisa) }}</td>
              <td class="px-3 py-2.5 text-right font-bold text-emerald-700">{{ formatPKR(line.netPayoutPaisa) }}</td>
              <td class="px-4 py-2.5 font-sans">
                <span
                  class="px-2 py-0.5 rounded text-[11px] font-bold"
                  :class="
                    line.discrepancyCode === 'MATCHED'
                      ? 'bg-emerald-50 text-emerald-800'
                      : 'bg-red-100 text-red-800'
                  "
                >
                  {{ line.discrepancyCode }}
                </span>
                <p class="text-[11px] text-slate-600 mt-0.5">{{ line.discrepancyNote }}</p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>
