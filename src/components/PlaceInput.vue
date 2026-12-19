<script setup>
import { watch, onBeforeUnmount } from 'vue';
import { resolvePlaceText } from '../store.js';

const props = defineProps({
  modelValue: { type: String, default: '' },
  place: { type: Object, default: null },
  placeholder: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue', 'update:place']);

let timer = null;
let seq = 0;

watch(
  () => props.modelValue,
  (text) => {
    const t = String(text || '').trim();
    // 文本变了：旧解析结果作废
    if (props.place && props.place.text !== t) emit('update:place', null);
    clearTimeout(timer);
    if (!t) {
      emit('update:place', null);
      return;
    }
    timer = setTimeout(async () => {
      const my = ++seq;
      const p = await resolvePlaceText(t);
      // 只有最新一次请求、且文本没再变时才写回
      if (my === seq && String(props.modelValue || '').trim() === t) emit('update:place', p);
    }, 350);
  },
);

onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div>
    <input
      class="input"
      type="text"
      :value="modelValue"
      :placeholder="placeholder"
      @input="emit('update:modelValue', $event.target.value)"
    />
    <div v-if="place" class="place-status" :class="place.resolved ? 'ok' : 'err'">
      <template v-if="place.resolved">
        <template v-if="place.source === 'amap'">✓ {{ place.matched || place.name }}</template>
        <template v-else>✓ 估算：{{ place.matched }}（{{ place.lng.toFixed(2) }}, {{ place.lat.toFixed(2) }}）</template>
      </template>
      <template v-else>✗ {{ place.error || '未识别' }}</template>
    </div>
    <div v-else class="place-status"></div>
  </div>
</template>
