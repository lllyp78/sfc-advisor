<script setup>
import { reactive, computed } from 'vue';
import { PLATFORMS } from '../core/defaults.js';
import PlaceInput from './PlaceInput.vue';

const props = defineProps({
  initial: { type: Object, default: null },
  title: { type: String, default: '录入订单' },
});
const emit = defineEmits(['save', 'close']);

const draft = reactive({
  platform: 'didi',
  originText: '',
  origin: null,
  destText: '',
  dest: null,
  departDay: 'today',
  departTime: '',
  departEnd: '',
  passengers: 1,
  seatType: '',
  status: 'candidate',
  price: '',
  highwayFee: '',
  highwayBy: 'passenger',
  note: '',
  rawText: '',
  ...(props.initial || {}),
  origin: null,
  dest: null,
});

const canSave = computed(() => draft.originText.trim().length > 0 && draft.destText.trim().length > 0);

function save() {
  if (!canSave.value) return;
  emit('save', {
    platform: draft.platform,
    originText: draft.originText.trim(),
    destText: draft.destText.trim(),
    departDay: draft.departDay === 'tomorrow' ? 'tomorrow' : 'today',
    departTime: draft.departTime || '',
    departEnd: draft.departEnd || '',
    passengers: Math.min(4, Math.max(1, Number(draft.passengers) || 1)),
    seatType: ['share', 'exclusive'].includes(draft.seatType) ? draft.seatType : '',
    status: ['candidate', 'locked', 'ignored'].includes(draft.status) ? draft.status : 'candidate',
    price: Number(draft.price) || 0,
    highwayFee: Number(draft.highwayFee) || 0,
    highwayBy: draft.highwayBy || 'passenger',
    paid: !!draft.paid,
    bonus: Number(draft.bonus) || 0,
    pickupKm: draft.pickupKm ?? null,
    dropoffKm: draft.dropoffKm ?? null,
    orderKm: draft.orderKm ?? null,
    matchPct: draft.matchPct ?? null,
    priceUncertain: false,
    note: String(draft.note || '').trim(),
    rawText: draft.rawText || '',
  });
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal">
      <div class="modal-head">
        <h3>{{ title }}</h3>
        <button class="btn ghost" @click="emit('close')">✕</button>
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

      <div class="row" style="align-items: flex-start">
        <div class="field grow">
          <label>起点（上车点）</label>
          <PlaceInput
            v-model="draft.originText"
            :place="draft.origin"
            placeholder="如 杭州东站 / 杭州 / 120.15,30.27"
            @update:place="draft.origin = $event"
          />
        </div>
        <div class="field grow">
          <label>终点（下车点）</label>
          <PlaceInput
            v-model="draft.destText"
            :place="draft.dest"
            placeholder="如 南京南站"
            @update:place="draft.dest = $event"
          />
        </div>
      </div>

      <div class="field">
        <span class="field-label">出发日期</span>
        <div class="seg">
          <button class="seg-btn" :class="{ active: draft.departDay !== 'tomorrow' }" @click="draft.departDay = 'today'">今天</button>
          <button class="seg-btn" :class="{ active: draft.departDay === 'tomorrow' }" @click="draft.departDay = 'tomorrow'">明天</button>
        </div>
      </div>

      <div class="row">
        <div class="field" style="max-width: 112px">
          <label>出发时间</label>
          <input class="input" type="time" v-model="draft.departTime" />
        </div>
        <div class="field" style="max-width: 112px">
          <label>到（可选）</label>
          <input class="input" type="time" v-model="draft.departEnd" />
        </div>
        <div class="field">
          <label>乘客人数</label>
          <div class="seg">
            <button
              v-for="n in [1, 2, 3, 4]"
              :key="n"
              class="seg-btn"
              :class="{ active: draft.passengers === n }"
              @click="draft.passengers = n"
            >
              {{ n }}人
            </button>
          </div>
        </div>
      </div>

      <div class="field">
        <span class="field-label">拼座类型</span>
        <div class="seg">
          <button class="seg-btn" :class="{ active: draft.seatType === 'share' }" @click="draft.seatType = 'share'">愿拼（可拼座）</button>
          <button class="seg-btn" :class="{ active: draft.seatType === 'exclusive' }" @click="draft.seatType = 'exclusive'">独享（不能拼）</button>
          <button class="seg-btn" :class="{ active: !draft.seatType }" @click="draft.seatType = ''">未指定</button>
        </div>
      </div>

      <div class="row">
        <div class="field">
          <label>车费（元）</label>
          <input class="input" type="number" inputmode="decimal" min="0" step="0.1" v-model="draft.price" placeholder="乘客支付金额" />
        </div>
        <div class="field">
          <label>高速费（元，没有填 0）</label>
          <input class="input" type="number" inputmode="decimal" min="0" step="1" v-model="draft.highwayFee" placeholder="0" />
        </div>
      </div>

      <div class="field">
        <span class="field-label">高速费谁出</span>
        <div class="seg">
          <button class="seg-btn" :class="{ active: draft.highwayBy === 'passenger' }" @click="draft.highwayBy = 'passenger'">乘客承担</button>
          <button class="seg-btn" :class="{ active: draft.highwayBy === 'negotiable' }" @click="draft.highwayBy = 'negotiable'">可协商</button>
          <button class="seg-btn" :class="{ active: draft.highwayBy === 'split' }" @click="draft.highwayBy = 'split'">平摊</button>
          <button class="seg-btn" :class="{ active: draft.highwayBy === 'driver' }" @click="draft.highwayBy = 'driver'">车主承担</button>
        </div>
      </div>

      <div class="field">
        <label>备注（可选）</label>
        <input class="input" type="text" v-model="draft.note" placeholder="行李、宠物、是否独享等" />
      </div>

      <div class="modal-foot">
        <button class="btn" @click="emit('close')">取消</button>
        <button class="btn primary" :disabled="!canSave" @click="save">保存并评估</button>
      </div>
    </div>
  </div>
</template>
