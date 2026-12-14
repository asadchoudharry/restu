<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{
  itemId?: string;
  initialBarcode?: string;
  initialName?: string;
  initialAllergens?: string[];
  is86?: boolean;
}>();

const emit = defineEmits<{
  (e: 'fetched', payload: { productName: string; brand: string; thumbnailUrl: string; allergens: string[] }): void;
  (e: 'toggled86', payload: unknown): void;
}>();

const standardAllergens = ['Gluten', 'Dairy', 'Nuts', 'Soy', 'Eggs'] as const;
const barcode = ref(props.initialBarcode || '');
const productName = ref(props.initialName || '');
const brand = ref('');
const thumbnailUrl = ref('');
const allergens = ref<string[]>(props.initialAllergens || []);
const busy = ref(false);
const notice = ref('');

async function fetchProductInfo() {
  if (!barcode.value.trim()) return;
  busy.value = true;
  notice.value = '';
  try {
    const res = await fetch(`/api/v1/catalog/barcode-lookup/${encodeURIComponent(barcode.value.trim())}`);
    const data = await res.json();
    if (res.status === 404 || !data.found) {
      notice.value = 'Product not found in Open Food Facts — enter details manually.';
      return;
    }
    productName.value = data.productName || '';
    brand.value = data.brand || '';
    thumbnailUrl.value = data.thumbnailUrl || '';
    allergens.value = Array.isArray(data.allergens) ? data.allergens : [];
    notice.value = `Auto-filled (${data.cached ? '30d cache' : 'live'})`;
    emit('fetched', {
      productName: productName.value,
      brand: brand.value,
      thumbnailUrl: thumbnailUrl.value,
      allergens: allergens.value,
    });
  } finally {
    busy.value = false;
  }
}

async function toggle86() {
  if (!props.itemId) return;
  const res = await fetch('/api/v1/catalog/toggle-86', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ itemId: props.itemId }),
  });
  if (res.ok) emit('toggled86', await res.json());
}
</script>

<template>
  <div class="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
    <div class="flex gap-2">
      <input
        v-model="barcode"
        type="text"
        placeholder="EAN Barcode (Open Food Facts)"
        class="flex-1 h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular text-xs"
      />
      <button
        type="button"
        :disabled="busy || !barcode.trim()"
        class="h-10 px-3 bg-slate-900 text-white rounded-lg text-xs font-semibold"
        @click="fetchProductInfo"
      >
        {{ busy ? 'Fetching...' : 'Fetch Product Info' }}
      </button>
    </div>

    <p v-if="notice" class="text-xs text-slate-600">{{ notice }}</p>

    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="alg in standardAllergens"
        :key="alg"
        type="button"
        class="px-2.5 py-1 rounded border text-xs font-semibold"
        :class="allergens.includes(alg) ? 'bg-purple-100 border-purple-400 text-purple-900' : 'bg-white border-slate-200 text-slate-600'"
        @click="allergens = allergens.includes(alg) ? allergens.filter((a) => a !== alg) : [...allergens, alg]"
      >
        {{ alg }}
      </button>
    </div>

    <div v-if="itemId" class="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
      <span class="text-slate-500">Syncs: Till · QR (M-11) · TV (M-13) · Aggregators (M-10)</span>
      <button
        type="button"
        class="px-3 py-1.5 rounded-md font-bold border"
        :class="is86 ? 'bg-red-600 text-white border-red-600' : 'bg-white text-slate-700 border-slate-200'"
        @click="toggle86"
      >
        {{ is86 ? '86 Sold-Out' : 'In Stock' }}
      </button>
    </div>
  </div>
</template>
