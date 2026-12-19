<script setup>
import { computed, ref } from 'vue';
import { yuan } from '../format.js';

const props = defineProps({ series: { type: Array, required: true } });

const W = 340;
const H = 134;
const PAD_L = 30;
const PAD_R = 6;
const PAD_T = 10;
const PAD_B = 20;
const plotW = W - PAD_L - PAD_R;
const plotH = H - PAD_T - PAD_B;

const maxV = computed(() => Math.max(10, ...props.series.map((d) => Number(d.net) || 0)));
const minV = computed(() => Math.min(0, ...props.series.map((d) => Number(d.net) || 0)));
const y = (v) => PAD_T + ((maxV.value - v) / (maxV.value - minV.value)) * plotH;
const zeroY = computed(() => y(0));
const slot = computed(() => plotW / Math.max(1, props.series.length));
const barW = computed(() => Math.max(4, Math.min(18, slot.value - 2)));

const hoverIdx = ref(-1);

function barPath(i) {
  const d = props.series[i];
  const cx = PAD_L + slot.value * i + slot.value / 2;
  const x0 = cx - barW.value / 2;
  const x1 = x0 + barW.value;
  const val = Number(d.net) || 0;
  const yVal = y(val);
  const yZero = zeroY.value;
  const h = Math.abs(yZero - yVal);
  if (h < 0.5) return '';
  const r = Math.min(4, h / 2, barW.value / 2);
  if (val >= 0) {
    const top = yVal;
    return `M${x0},${yZero} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x1 - r} Q${x1},${top} ${x1},${top + r} V${yZero} Z`;
  }
  const bottom = yVal;
  return `M${x0},${yZero} V${bottom - r} Q${x0},${bottom} ${x0 + r},${bottom} H${x1 - r} Q${x1},${bottom} ${x1},${bottom - r} V${yZero} Z`;
}

const labelEvery = computed(() => Math.max(1, Math.ceil(props.series.length / 7)));
function showLabel(i) {
  const last = props.series.length - 1;
  if (i === last) return true;
  if (i === last - 1) return false; // 倒数第二天让位给最后一天，避免标签挤在一起
  return i % labelEvery.value === 0;
}
function xLabel(i) {
  return PAD_L + slot.value * i + slot.value / 2;
}

const tooltip = computed(() => {
  const i = hoverIdx.value;
  if (i < 0 || !props.series[i]) {
    const total = props.series.reduce((s, d) => s + (Number(d.net) || 0), 0);
    return `近 ${props.series.length} 天合计净赚 ¥${yuan(total)}（点柱子看单日）`;
  }
  const d = props.series[i];
  return `${d.date}：净赚 ¥${yuan(d.net)} · ${d.count} 单`;
});

function onEnter(i, e) {
  if (e.pointerType !== 'touch') hoverIdx.value = i;
}
function onLeave(e) {
  if (e.pointerType !== 'touch') hoverIdx.value = -1;
}
function onClick(i) {
  hoverIdx.value = hoverIdx.value === i ? -1 : i;
}
</script>

<template>
  <div>
    <div class="bar-tooltip">{{ tooltip }}</div>
    <svg class="bars" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="tooltip">
      <line class="grid-line" :x1="PAD_L" :x2="W - PAD_R" :y1="y(maxV)" :y2="y(maxV)" />
      <text class="axis-label" :x="PAD_L - 4" :y="y(maxV) + 3" text-anchor="end">{{ Math.round(maxV) }}</text>
      <line class="grid-line" :x1="PAD_L" :x2="W - PAD_R" :y1="zeroY" :y2="zeroY" />
      <text class="axis-label" :x="PAD_L - 4" :y="zeroY + 3" text-anchor="end">0</text>

      <template v-for="(d, i) in series" :key="d.date">
        <path
          v-if="barPath(i)"
          class="bar"
          :class="{ dim: hoverIdx >= 0 && hoverIdx !== i, neg: d.net < 0 }"
          :d="barPath(i)"
        />
        <text v-if="showLabel(i)" class="axis-label" :x="xLabel(i)" :y="H - 5" text-anchor="middle">{{ d.label }}</text>
        <rect
          :x="PAD_L + slot * i"
          y="0"
          :width="slot"
          :height="H"
          fill="transparent"
          @pointerenter="onEnter(i, $event)"
          @pointerleave="onLeave($event)"
          @click="onClick(i)"
        />
      </template>
    </svg>
  </div>
</template>
