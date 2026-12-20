<script setup>
import { computed } from 'vue';
import { PLATFORM_MAP } from '../core/defaults.js';
import { state, isOrderRecorded } from '../store.js';
import { yuan, fmtMin, VERDICT_META } from '../format.js';

const props = defineProps({ order: { type: Object, required: true } });
defineEmits(['edit', 'remove', 'record', 'toggle-lock']);

const plat = computed(() => PLATFORM_MAP[props.order.platform] || PLATFORM_MAP.other);
const ev = computed(() => props.order.evaluation);
const maxDetour = computed(() => Number(state.settings.maxDetourKm) || 15);
const recorded = computed(() => isOrderRecorded(props.order.id));
</script>

<template>
  <div class="card order-card">
    <div class="order-head">
      <span class="plat">
        <span class="dot" :style="{ background: plat.color }">{{ plat.short }}</span>{{ plat.name }}
      </span>
      <span v-if="order.status === 'locked'" class="pill good">🔒 已接</span>
      <span v-if="order.departDay === 'tomorrow'" class="pill fair">明天</span>
      <span v-if="order.departTime || order.departEnd" class="pill plain">🕐 {{ order.departTime }}{{ order.departEnd ? '-' + order.departEnd : '' }}</span>
      <span class="pill plain">{{ order.passengers }}人</span>
      <span v-if="order.seatType === 'exclusive'" class="pill bad">独享</span>
      <span v-else-if="order.seatType === 'share'" class="pill plain">愿拼</span>
      <span v-if="order.paid" class="pill good">已支付</span>
      <span v-if="order.highwayBy === 'driver'" class="pill bad">不出高速费</span>
      <span v-else-if="order.highwayBy === 'split'" class="pill fair">高速平摊</span>
      <span v-if="order.bonus" class="pill plain">含奖¥{{ yuan(order.bonus) }}</span>
      <span v-if="order.priceUncertain" class="pill fair">⚠️ 价格被挡</span>
      <span class="grow"></span>
      <span class="price">¥{{ yuan(order.price) }}</span>
    </div>

    <div class="route-line">
      <span class="nowrap" style="max-width: 44%">{{ order.originText || '—' }}</span>
      <span class="arrow">→</span>
      <span class="nowrap" style="max-width: 44%">{{ order.destText || '—' }}</span>
    </div>
    <div v-if="order.note" class="hint">📝 {{ order.note }}</div>

    <div v-if="order.evaluating" class="hint">计算中…</div>
    <div v-else-if="order.error" class="notice err">{{ order.error }}</div>

    <template v-else-if="ev">
      <div class="row-between">
        <span class="pill" :class="ev.verdict">{{ VERDICT_META[ev.verdict].icon }} {{ VERDICT_META[ev.verdict].label }}</span>
        <span class="tiny muted">
          {{ ev.source === 'amap' ? '高德路线' : ev.source === 'screenshot' ? '估算(含截图距离)' : '估算路线' }}
        </span>
      </div>

      <div class="metrics">
        <div class="metric" :class="ev.netIncremental >= 0 ? 'accent' : 'neg'">
          <div class="v">¥{{ yuan(ev.netIncremental) }}</div>
          <div class="l">顺路净赚（增量）</div>
        </div>
        <div class="metric" :class="ev.hourly >= 0 ? '' : 'neg'">
          <div class="v">¥{{ yuan(ev.hourly, 1) }}</div>
          <div class="l">时薪（全程）</div>
        </div>
        <div class="metric" :class="ev.detourKm > maxDetour ? 'neg' : ''">
          <div class="v">{{ yuan(ev.detourKm, 1) }}km</div>
          <div class="l">绕路 {{ fmtMin(ev.detourMin) }}</div>
        </div>
      </div>

      <div class="breakdown">
        全程净赚 ¥{{ yuan(ev.netFull) }} · 全程 {{ yuan(ev.totalKm, 1) }}km · {{ fmtMin(ev.totalTimeMin) }}<template v-if="ev.waitMin">（含等待 {{ ev.waitMin }} 分）</template><template v-if="ev.returnKm">（含返程 +{{ yuan(ev.returnKm, 1) }}km / +{{ fmtMin(ev.returnMin) }}）</template> · 每公里 ¥{{ yuan(ev.perKm, 2) }}<br />
        车费 {{ yuan(ev.price) }} − 服务费 {{ yuan(ev.fee) }} − 电费 {{ yuan(ev.elecFull) }}<template v-if="ev.highwaySelf"> − 高速{{ ev.tollEstimated ? '(估)' : '' }} {{ yuan(ev.highwaySelf) }}</template><template v-if="ev.returnCost"> − 返程 {{ yuan(ev.returnCost) }}</template> = {{ yuan(ev.netFull) }}
      </div>

      <div v-if="ev.reasons.length" class="notice">{{ ev.reasons.join('；') }}</div>
    </template>

    <div v-else class="hint">先填好上方行程的起点和终点，才能评估这单</div>

    <div class="row" style="gap: 6px">
      <button class="btn sm" :class="order.status === 'locked' ? 'primary' : 'soft'" @click="$emit('toggle-lock')">
        {{ order.status === 'locked' ? '🔓 取消锁定' : '🔒 锁定已接' }}
      </button>
      <button class="btn sm" :class="recorded ? 'ghost' : 'soft'" :disabled="recorded" @click="$emit('record')">
        {{ recorded ? '✓ 已记账' : '记入流水' }}
      </button>
      <span class="grow"></span>
      <button class="btn sm ghost" @click="$emit('edit')">编辑</button>
      <button class="btn sm ghost" style="color: var(--bad)" @click="$emit('remove')">删除</button>
    </div>
  </div>
</template>
