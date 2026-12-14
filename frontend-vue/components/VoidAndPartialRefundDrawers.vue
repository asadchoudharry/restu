<script setup lang="ts">
import { computed, reactive, ref } from 'vue';

export interface RefundLine {
  lineId: string;
  name: string;
  qty: number;
  unitPricePaisa: number;
}

const props = defineProps<{
  mode: 'VOID' | 'REFUND';
  orderId: string;
  orderNumber: string;
  items: RefundLine[];
  userRole: 'OWNER' | 'MANAGER' | 'CASHIER';
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirmed', payload: unknown): void;
  (e: 'error', msg: string): void;
}>();

const reasonCode = ref('CUSTOMER_CHANGED_MIND');
const managerPin = ref('');
const sessionConfirmed = ref(false);
const busy = ref(false);
const selectedQty = reactive<Record<string, number>>({});

const canUseOwnerSession = computed(() => props.userRole === 'OWNER' || props.userRole === 'MANAGER');

async function submit() {
  busy.value = true;
  try {
    const endpoint =
      props.mode === 'VOID'
        ? `/api/v1/orders/${props.orderId}/void`
        : `/api/v1/orders/${props.orderId}/refund`;
    const lineItems = props.items
      .filter((i) => (selectedQty[i.lineId] || 0) > 0)
      .map((i) => ({ lineId: i.lineId, qty: selectedQty[i.lineId] }));

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reasonCode: reasonCode.value,
        reason: reasonCode.value,
        confirmOwnerSession: canUseOwnerSession.value && sessionConfirmed.value,
        managerPin: managerPin.value || undefined,
        lineItems: props.mode === 'REFUND' && lineItems.length > 0 ? lineItems : undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      emit('error', data.message || `${props.mode} rejected`);
      return;
    }
    emit('confirmed', data);
    emit('close');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
    <div class="w-full max-w-md bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-bold text-slate-900">
          {{ mode === 'VOID' ? 'Manager Void Approval' : 'Partial Line-Item Refund' }} ({{ orderNumber }})
        </h3>
        <button type="button" class="text-xs font-semibold text-slate-500" @click="emit('close')">Close</button>
      </div>

      <div v-if="mode === 'REFUND'" class="space-y-2 max-h-48 overflow-y-auto">
        <div v-for="item in items" :key="item.lineId" class="flex items-center justify-between border border-slate-200 rounded-lg px-3 py-2 text-xs">
          <span class="font-semibold text-slate-800">{{ item.name }} (max {{ item.qty }})</span>
          <input
            v-model.number="selectedQty[item.lineId]"
            type="number"
            min="0"
            :max="item.qty"
            placeholder="0"
            class="w-16 h-8 text-center border border-slate-300 rounded font-mono-tabular"
          />
        </div>
      </div>

      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="r in ['CUSTOMER_CHANGED_MIND', 'KITCHEN_MISTAKE', 'QUALITY_ISSUE', 'DUPLICATE_ORDER']"
          :key="r"
          type="button"
          class="px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold"
          :class="reasonCode === r ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'"
          @click="reasonCode = r"
        >
          {{ r.replace(/_/g, ' ') }}
        </button>
      </div>

      <label v-if="canUseOwnerSession" class="flex items-center gap-2 text-xs font-semibold text-slate-700">
        <input v-model="sessionConfirmed" type="checkbox" />
        <span>Verify via Live Owner/Manager OIDC Session Proof</span>
      </label>

      <input
        v-if="!canUseOwnerSession || !sessionConfirmed"
        v-model="managerPin"
        type="password"
        placeholder="Manager PIN"
        class="w-full h-11 px-3 border border-slate-300 rounded-lg font-mono-tabular text-sm"
      />

      <button
        type="button"
        :disabled="busy || (!sessionConfirmed && !managerPin)"
        class="w-full min-h-[44px] bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white font-bold text-sm rounded-lg"
        @click="submit"
      >
        {{ busy ? 'Processing...' : mode === 'VOID' ? 'Confirm Audited Void' : 'Post Exact-Rate Refund Reversal' }}
      </button>
    </div>
  </div>
</template>
