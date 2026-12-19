<script setup>
import { reactive, computed } from 'vue';
import { PLATFORMS } from '../core/defaults.js';
import { yuan } from '../format.js';

const props = defineProps({ record: { type: Object, required: true } });
const emit = defineEmits(['save', 'close', 'remove']);

const draft = reactive({
  platform: props.record.platform,
  originText: props.record.originText,
  destText: props.record.destText,
  departTime: props.record.departTime,
  passengers: props.record.passengers,
  price: props.record.price,
  fee: props.record.fee,
  highwaySelf: props.record.highwaySelf,
  elecCost: props.record.elecCost,
  distanceKm: props.record.distanceKm,
  durationMin: props.record.durationMin,
  emptyKm: props.record.emptyKm,
  status: props.record.status,
  note: props.record.note,
});

const preview = computed(
  () =>
    (Number(draft.price) || 0) -
    (Number(draft.fee) || 0) -
    (Number(draft.highwaySelf) || 0) -
    (Number(draft.elecCost) || 0),
);

function save() {
  emit('save', {
    platform: draft.platform,
    originText: String(draft.originText || '').trim(),
    destText: String(draft.destText || '').trim(),
    departTime: draft.departTime || '',
    passengers: Math.min(4, Math.max(1, Number(draft.passengers) || 1)),
    price: Number(draft.price) || 0,
    fee: Number(draft.fee) || 0,
    highwaySelf: Number(draft.highwaySelf) || 0,
    elecCost: Number(draft.elecCost) || 0,
    distanceKm: Number(draft.distanceKm) || 0,
    durationMin: Number(draft.durationMin) || 0,
    emptyKm: Number(draft.emptyKm) || 0,
    status: draft.status,
    note: String(draft.note || '').trim(),
  });
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal">
      <div class="modal-head">
        <h3>编辑流水</h3>
        <button class="btn ghost" @click="emit('close')">✕</button>
      </div>

      <div class="field">
        <span class="field-label">状态</span>
        <div class="seg">
          <button class="seg-btn" :class="{ active: draft.status === 'planned' }" @click="draft.status = 'planned'">已接</button>
          <button class="seg-btn" :class="{ active: draft.status === 'done' }" @click="draft.status = 'done'">已完成</button>
          <button class="seg-btn" :class="{ active: draft.status === 'cancelled' }" @click="draft.status = 'cancelled'">已取消</button>
        </div>
      </div>

      <div class="field">
        <span class="field-label">平台</span>
        <div class="seg">
          <button
            v-for="p in PLATFORMS"
            :key="p.key"
            class="seg-btn"
            :class="{ active: draft.platform === p.key }"
            @click="draft.platform = p.key"
          >
            {{ p.name }}
          </button>
        </div>
      </div>

      <div class="row">
        <div class="field"><label>起点</label><input class="input" type="text" v-model="draft.originText" /></div>
        <div class="field"><label>终点</label><input class="input" type="text" v-model="draft.destText" /></div>
      </div>

      <div class="row">
        <div class="field" style="max-width: 130px"><label>出发时间</label><input class="input" type="time" v-model="draft.departTime" /></div>
        <div class="field"><label>乘客人数</label><input class="input" type="number" min="1" max="4" v-model="draft.passengers" /></div>
      </div>

      <div class="row">
        <div class="field"><label>实际车费（元）</label><input class="input" type="number" inputmode="decimal" step="0.1" v-model="draft.price" /></div>
        <div class="field"><label>平台服务费（元）</label><input class="input" type="number" inputmode="decimal" step="0.1" v-model="draft.fee" /></div>
      </div>
      <div class="row">
        <div class="field"><label>高速自付（元）</label><input class="input" type="number" inputmode="decimal" step="1" v-model="draft.highwaySelf" /></div>
        <div class="field"><label>电费（元）</label><input class="input" type="number" inputmode="decimal" step="0.1" v-model="draft.elecCost" /></div>
      </div>
      <div class="row">
        <div class="field"><label>里程（km）</label><input class="input" type="number" inputmode="decimal" step="0.1" v-model="draft.distanceKm" /></div>
        <div class="field"><label>用时长（分钟）</label><input class="input" type="number" inputmode="numeric" step="1" v-model="draft.durationMin" /></div>
      </div>
      <div class="row">
        <div class="field"><label>空驶里程（km，可选）</label><input class="input" type="number" inputmode="decimal" step="0.1" v-model="draft.emptyKm" /></div>
        <div class="field"><label>备注</label><input class="input" type="text" v-model="draft.note" /></div>
      </div>

      <div class="row-between" style="padding: 2px 2px">
        <span class="muted small">净收益 = 车费 − 服务费 − 高速自付 − 电费</span>
        <span class="strong mono" :style="{ color: preview >= 0 ? 'var(--accent)' : 'var(--bad)' }">¥{{ yuan(preview) }}</span>
      </div>

      <div class="modal-foot">
        <button class="btn danger" @click="emit('remove')">删除</button>
        <button class="btn" @click="emit('close')">取消</button>
        <button class="btn primary" @click="save">保存</button>
      </div>
    </div>
  </div>
</template>
