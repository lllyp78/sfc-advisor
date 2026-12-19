<script setup>
import { ref, computed, watch } from 'vue';
import { state, computeCombos } from '../store.js';
import { PLATFORM_MAP } from '../core/defaults.js';
import { yuan, fmtMin, addMinToClock, VERDICT_META } from '../format.js';

const MAX_SELECT = 6;
const selected = ref([]);
const computing = ref(false);
const progress = ref({ done: 0, total: 0 });
const error = ref('');
const results = ref([]); // [{ combo, orders }]

const candidates = computed(() => state.orders);
const selectedOrders = computed(() =>
  selected.value.map((id) => state.orders.find((o) => o.id === id)).filter(Boolean),
);
const tripReady = computed(
  () => String(state.trip.originText || '').trim() && String(state.trip.destText || '').trim(),
);

// 勾选变化 / 订单被删除时，旧结果作废
watch(
  () => state.orders.map((o) => o.id).join(','),
  () => {
    selected.value = selected.value.filter((id) => state.orders.some((o) => o.id === id));
    results.value = [];
  },
);
watch(selected, () => (results.value = []));

function toggle(id) {
  const i = selected.value.indexOf(id);
  if (i >= 0) selected.value.splice(i, 1);
  else if (selected.value.length < MAX_SELECT) selected.value.push(id);
}

function platOf(key) {
  return PLATFORM_MAP[key] || PLATFORM_MAP.other;
}

function etaText(min) {
  if (state.trip.departTime) return addMinToClock(state.trip.departTime, min);
  return `+${fmtMin(min)}`;
}

async function run() {
  error.value = '';
  results.value = [];
  if (!tripReady.value) {
    error.value = '先去「评估」页把计划行程的出发地和目的地填好';
    return;
  }
  if (!selectedOrders.value.length) {
    error.value = '先勾选要对比的订单';
    return;
  }
  computing.value = true;
  progress.value = { done: 0, total: 0 };
  try {
    const combos = await computeCombos(selectedOrders.value, (done, total) => {
      progress.value = { done, total };
    });
    const snap = selectedOrders.value.map((o) => ({
      id: o.id,
      platform: o.platform,
      originText: o.originText,
      destText: o.destText,
      departTime: o.departTime,
      price: Number(o.price) || 0,
      passengers: Number(o.passengers) || 1,
    }));
    // 注意：combo.orderIdxs / stops[].idx 都是「已选订单快照 snap」的下标（全局下标），
    // 所以这里要存整份 snap，不能只存该组合选中的那几单，否则单跑第 2 单时下标会越界。
    results.value = combos.map((c) => ({ combo: c, orders: snap }));
    if (!combos.length) error.value = '没有能凑在一起的组合（可能乘客数超过了座位数上限）';
  } catch (e) {
    error.value = e?.message || '计算出错';
  } finally {
    computing.value = false;
  }
}

const pct = computed(() => (progress.value.total ? Math.round((progress.value.done / progress.value.total) * 100) : 0));
</script>

<template>
  <div class="card col">
    <div class="card-title">
      <h2>当前计划行程</h2>
      <button class="btn sm ghost" @click="state.ui.activeTab = 'evaluate'">去修改</button>
    </div>
    <template v-if="tripReady">
      <div class="route-line">
        <span class="nowrap" style="max-width: 44%">{{ state.trip.originText }}</span>
        <span class="arrow">→</span>
        <span class="nowrap" style="max-width: 44%">{{ state.trip.destText }}</span>
      </div>
      <div class="hint">
        {{ state.trip.departTime ? `计划 ${state.trip.departTime} 出发` : '未填出发时间（时间窗不校验）' }}
        · {{ state.ui.conservativeReturn ? '保守口径：返程空驶计入' : '常规口径' }}
      </div>
    </template>
    <div v-else class="notice">还没填计划行程，先去「评估」页填好出发地和目的地。</div>
  </div>

  <div class="card col">
    <div class="card-title">
      <h2>勾选要凑的订单</h2>
      <span class="sub">最多 {{ MAX_SELECT }} 单 · 已选 {{ selected.length }}</span>
    </div>
    <div v-if="!candidates.length" class="empty">还没有候选订单，先去「评估」页录入。</div>
    <div v-else class="col" style="gap: 4px">
      <label
        v-for="o in candidates"
        :key="o.id"
        class="row"
        style="gap: 8px; padding: 8px 6px; border-radius: 10px; background: var(--card-2); cursor: pointer"
      >
        <input
          type="checkbox"
          :checked="selected.includes(o.id)"
          :disabled="!selected.includes(o.id) && selected.length >= MAX_SELECT"
          @change="toggle(o.id)"
        />
        <span class="plat">
          <span class="dot" :style="{ background: platOf(o.platform).color }">{{ platOf(o.platform).short }}</span>
        </span>
        <span class="grow nowrap" style="font-size: 13.5px">
          {{ o.originText || '—' }} → {{ o.destText || '—' }}
          <span v-if="o.departTime" class="muted">· {{ o.departTime }}</span>
          <span class="muted">· {{ o.passengers }}人</span>
        </span>
        <span class="strong mono nowrap">¥{{ yuan(o.price) }}</span>
      </label>
    </div>

    <button class="btn primary block" :disabled="computing || !selected.length || !tripReady" @click="run">
      {{ computing ? '正在算路线…' : '🧩 计算最优凑单组合' }}
    </button>
    <div v-if="computing && progress.total" class="progress"><i :style="{ width: pct + '%' }"></i></div>
    <div v-if="computing && progress.total" class="hint" style="text-align: center">
      路线计算 {{ progress.done }} / {{ progress.total }}
    </div>
  </div>

  <div v-if="error" class="notice err">{{ error }}</div>

  <template v-if="results.length">
    <div class="card-title" style="padding: 0 2px">
      <h2>推荐组合（按净赚排序）</h2>
      <span class="sub">共 {{ results.length }} 个组合</span>
    </div>

    <div v-for="(item, ri) in results" :key="ri" class="card col">
      <div class="row-between">
        <div class="row">
          <span class="pill" :class="item.combo.verdict">
            {{ ri === 0 ? '🏆 最优' : `#${ri + 1}` }} · {{ VERDICT_META[item.combo.verdict].label }}
          </span>
        </div>
        <span class="tiny muted">共 {{ item.combo.pax }} 位乘客</span>
      </div>

      <div class="row-wrap">
        <span v-for="idx in item.combo.orderIdxs" :key="idx" class="pill plain">
          {{ idx + 1 }}. {{ item.orders[idx].originText }}→{{ item.orders[idx].destText }} ¥{{ yuan(item.orders[idx].price) }}
        </span>
      </div>

      <div class="metrics">
        <div class="metric" :class="item.combo.netFull >= 0 ? 'accent' : 'neg'">
          <div class="v">¥{{ yuan(item.combo.netFull) }}</div>
          <div class="l">合计净赚（全程）</div>
        </div>
        <div class="metric">
          <div class="v">¥{{ yuan(item.combo.hourly, 1) }}</div>
          <div class="l">时薪</div>
        </div>
        <div class="metric">
          <div class="v">{{ yuan(item.combo.detourKm, 1) }}km</div>
          <div class="l">绕路 {{ fmtMin(item.combo.detourMin) }}</div>
        </div>
      </div>

      <div class="breakdown">
        顺路净赚（增量）¥{{ yuan(item.combo.netIncremental) }} · 总里程 {{ yuan(item.combo.totalKm, 1) }}km · 总用时 {{ fmtMin(item.combo.totalTimeMin) }}<template v-if="item.combo.waitMin">（含等待 {{ item.combo.waitMin }} 分）</template> · 每公里 ¥{{ yuan(item.combo.perKm, 2) }}<br />
        车费 {{ yuan(item.combo.priceSum) }} − 服务费 {{ yuan(item.combo.feeSum) }} − 电费 {{ yuan(item.combo.elecFull) }}<template v-if="item.combo.hwSelf"> − 高速自付 {{ yuan(item.combo.hwSelf) }}</template><template v-if="item.combo.returnCost"> − 返程空驶 {{ yuan(item.combo.returnCost) }}</template> = {{ yuan(item.combo.netFull) }}
      </div>

      <div v-if="item.combo.lateList.length" class="notice">
        有订单预计会晚到：
        <template v-for="(l, li) in item.combo.lateList" :key="li">
          {{ li ? '、' : '' }}{{ l.idx + 1 }}号单晚 {{ l.late }} 分
        </template>
        （宽容 {{ state.settings.timeWindowMin }} 分钟）
      </div>

      <div class="divider"></div>
      <div class="field-label">建议接送顺序</div>
      <div class="step-list">
        <div class="step">
          <span class="no drop">起</span>
          <span class="txt">
            <b>出发</b> {{ state.trip.originText }}
            <span class="muted">· {{ etaText(0) }}</span>
          </span>
        </div>
        <div v-for="(s, si) in item.combo.stops" :key="si" class="step">
          <template v-if="s.type === 'end'">
            <span class="no drop">终</span>
            <span class="txt"><b>到达终点</b> {{ state.trip.destText }} <span class="muted">· {{ etaText(s.etaMin) }}</span></span>
          </template>
          <template v-else>
            <span class="no" :class="{ drop: s.type === 'dropoff' }">{{ s.idx + 1 }}</span>
            <span class="txt">
              <b>{{ s.type === 'pickup' ? '接' : '送' }} {{ s.idx + 1 }}号单</b>
              {{ s.type === 'pickup' ? item.orders[s.idx].originText : item.orders[s.idx].destText }}
              <span class="muted">· 约 {{ etaText(s.etaMin) }} 到</span>
              <span v-if="s.waitMin" class="muted"> · 等 {{ s.waitMin }} 分</span>
              <span v-if="s.lateMin" style="color: var(--warn)"> · 晚到 {{ s.lateMin }} 分</span>
            </span>
          </template>
        </div>
      </div>
    </div>
  </template>
</template>
