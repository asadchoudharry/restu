<script setup lang="ts">
import { computed, ref } from 'vue';

export type AggregatorPlatform = 'FOODPANDA' | 'YANGO_FOOD' | 'KRAVE_MART';
export type AggregatorRiderState =
  | 'WAITING_ASSIGNMENT'
  | 'RIDER_ARRIVING'
  | 'COURIER_ARRIVED_AT_VENDOR'
  | 'RIDER_WAITING_WARNING'
  | 'ORDER_PICKED_UP';

export interface KdsAggregatorOrderProp {
  orderId: string;
  orderNumber: string;
  platform: AggregatorPlatform;
  shortPickupCode: string;
  externalRiderOnly: boolean;
  riderState: AggregatorRiderState;
  prepMinutes: number;
  elapsedLabel: string;
  cookingStartedAt?: string | null;
  items: Array<{ lineId: string; name: string; qty: number; station: string }>;
}

const props = defineProps<{
  order: KdsAggregatorOrderProp;
}>();

const emit = defineEmits<{
  (e: 'start-cooking', orderId: string): void;
  (e: 'prep-delay', payload: { orderId: string; extraMinutes: number }): void;
  (e: 'mark-prepared', payload: { orderId: string; bagChecklistVerified: boolean }): void;
}>();

const showChecklist = ref(false);
const bagChecks = ref({
  drinks: false,
  dips: false,
  cutlerySeal: false,
});

const allChecked = computed(
  () => bagChecks.value.drinks && bagChecks.value.dips && bagChecks.value.cutlerySeal
);

const brandMeta = computed(() => {
  if (props.order.platform === 'FOODPANDA') {
    return { label: 'FOODPANDA', barClass: 'bg-[#D70F64] text-white' };
  }
  if (props.order.platform === 'YANGO_FOOD') {
    return { label: 'YANGO FOOD', barClass: 'bg-[#FACC15] text-slate-950' };
  }
  return { label: 'KRAVE MART', barClass: 'bg-[#7C3AED] text-white' };
});

const riderBadge = computed(() => {
  switch (props.order.riderState) {
    case 'RIDER_WAITING_WARNING':
      return { label: 'RIDER WAITING!', cls: 'bg-red-600 text-white animate-pulse' };
    case 'COURIER_ARRIVED_AT_VENDOR':
      return { label: 'RIDER AT DOOR', cls: 'bg-red-500 text-white' };
    case 'RIDER_ARRIVING':
      return { label: 'Rider Arriving', cls: 'bg-amber-400 text-slate-950' };
    case 'ORDER_PICKED_UP':
      return { label: 'Picked Up', cls: 'bg-emerald-500 text-slate-950' };
    default:
      return { label: 'Rider Assigned', cls: 'bg-slate-800 text-slate-200' };
  }
});

function openExpoChecklist() {
  bagChecks.value = { drinks: false, dips: false, cutlerySeal: false };
  showChecklist.value = true;
}

function confirmPrepared() {
  if (!allChecked.value) return;
  showChecklist.value = false;
  emit('mark-prepared', { orderId: props.order.orderId, bagChecklistVerified: true });
}
</script>

<template>
  <div class="rounded-t-xl overflow-hidden border-b border-slate-700 bg-slate-900">
    <!-- Aggregator Brand Bar + Short Pickup Code (#8842) -->
    <div :class="['px-4 py-2 flex items-center justify-between', brandMeta.barClass]">
      <div class="flex items-center gap-2">
        <span class="text-[11px] font-black tracking-wider uppercase">{{ brandMeta.label }}</span>
        <span class="text-[10px] font-bold opacity-90">
          {{ order.externalRiderOnly ? 'EXT RIDER · NO TILL CASH' : 'PICKUP' }}
        </span>
      </div>
      <span class="font-mono tabular-nums text-base font-black tracking-tight">
        {{ order.shortPickupCode }}
      </span>
    </div>

    <!-- Live Rider Status + Kitchen Prep Controls -->
    <div class="px-4 py-2.5 flex items-center justify-between gap-2 bg-slate-950/70">
      <div class="space-y-1.5">
        <div class="flex items-center gap-2">
          <span class="text-sm font-bold text-white font-mono tabular-nums">{{ order.orderNumber }}</span>
          <span :class="['px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wide', riderBadge.cls]">
            {{ riderBadge.label }}
          </span>
        </div>

        <div class="flex items-center gap-2">
          <button
            v-if="!order.cookingStartedAt"
            type="button"
            class="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-[10px] font-bold"
            @click="emit('start-cooking', order.orderId)"
          >
            Start Cooking
          </button>
          <span v-else class="text-[10px] font-bold text-emerald-300 uppercase">
            Cooking Active · Claim Protected
          </span>

          <button
            type="button"
            class="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-[10px] font-bold"
            @click="emit('prep-delay', { orderId: order.orderId, extraMinutes: 10 })"
          >
            +10m Delay
          </button>

          <button
            type="button"
            class="px-2.5 py-0.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[10px] font-black"
            @click="openExpoChecklist"
          >
            Expo Ready
          </button>
        </div>
      </div>

      <div class="text-right font-mono tabular-nums">
        <span class="text-base font-bold text-white">{{ order.elapsedLabel }}</span>
        <p class="text-[10px] font-bold text-slate-400 uppercase">{{ order.prepMinutes }}m PREP</p>
      </div>
    </div>

    <!-- Expo Bagging Checklist Modal prior to firing orderPreparedUrl (READY_FOR_PICKUP) -->
    <div
      v-if="showChecklist"
      class="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div class="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-4 text-white">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-bold">
            Expo Bagging Checklist · {{ order.shortPickupCode }}
          </h3>
          <button type="button" class="text-slate-400 hover:text-white text-sm" @click="showChecklist = false">
            Close
          </button>
        </div>

        <div class="p-3 bg-slate-950 border border-slate-800 rounded-lg space-y-1 text-xs">
          <div v-for="it in order.items" :key="it.lineId" class="flex justify-between text-slate-200">
            <span class="font-semibold">{{ it.qty }}x {{ it.name }}</span>
            <span class="text-emerald-400">{{ it.station }}</span>
          </div>
        </div>

        <div class="space-y-2">
          <label class="flex items-center gap-3 p-3 rounded-lg bg-slate-950 border border-slate-800 text-sm cursor-pointer">
            <input v-model="bagChecks.drinks" type="checkbox" class="accent-emerald-500 w-4 h-4" />
            <span>Beverages &amp; Cold Drinks Packed</span>
          </label>
          <label class="flex items-center gap-3 p-3 rounded-lg bg-slate-950 border border-slate-800 text-sm cursor-pointer">
            <input v-model="bagChecks.dips" type="checkbox" class="accent-emerald-500 w-4 h-4" />
            <span>Garlic Mayo &amp; Mint Raita Dips Packed</span>
          </label>
          <label class="flex items-center gap-3 p-3 rounded-lg bg-slate-950 border border-slate-800 text-sm cursor-pointer">
            <input v-model="bagChecks.cutlerySeal" type="checkbox" class="accent-emerald-500 w-4 h-4" />
            <span>Cutlery, Napkins &amp; Tamper-Evident Seal Applied</span>
          </label>
        </div>

        <button
          type="button"
          :disabled="!allChecked"
          class="w-full py-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-sm"
          @click="confirmPrepared"
        >
          Mark Ready ({{ order.shortPickupCode }}) &amp; Trigger orderPreparedUrl
        </button>
      </div>
    </div>
  </div>
</template>
