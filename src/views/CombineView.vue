<script>
// 跨标签页保留上次求解状态：切到「设置」改完参数回到「凑单」时自动重算或恢复结果
const combineCache = {
  hasRun: false,
  sig: '',
  results: null,
  error: '',
};
</script>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { state, solveCombos, toggleOrderLock, removeOrder, addRecordsFromCombo, isOrderRecorded } from '../store.js';
import { PLATFORM_MAP } from '../core/defaults.js';
import { OBJECTIVES } from '../core/planner.js';
import { yuan, fmtMin, addMinToClock, VERDICT_META } from '../format.js';
import RouteMap from '../components/RouteMap.vue';

const MAX_SELECT = 30;
const selected = ref([]);
const constraintsOpen = ref(false);
const computing = ref(false);
const hasRun = ref(false);
const expandedPlans = ref(new Set());
const toast = ref('');
let toastTimer = null;
const progress = ref({ phase: '', done: 0, total: 0 });
const error = ref('');
const results = ref(null); // { plans: [{combo, orders}], excluded, skipped, warnings, suggestions, lockedBase, stats, snap }
let autoRunTimer = null;

const candidates = computed(() => state.orders);
const selectedOrders = computed(() =>
  selected.value.map((id) => state.orders.find((o) => o.id === id)).filter(Boolean),
);
const unselectedCount = computed(() =>
  state.orders.filter((o) => !selected.value.includes(o.id)).length,
);
const isFreeMode = computed(() => state.trip.mode === 'free');
const tripReady = computed(() =>
  isFreeMode.value
    ? Boolean(String(state.trip.originText || '').trim())
    : Boolean(String(state.trip.originText || '').trim() && String(state.trip.destText || '').trim()),
);
const objectiveLabel = computed(
  () => OBJECTIVES.find((o) => o.key === state.settings.objective)?.label || '净赚优先',
);

const constraintSummary = computed(() => {
  const s = state.settings;
  const parts = [objectiveLabel.value];
  if (Number(s.maxOrders) > 0) parts.push(`最多${s.maxOrders}单`);
  if (Number(s.minProfit) > 0) parts.push(`净利≥¥${s.minProfit}`);
  if (Number(s.maxTotalKm) > 0) parts.push(`里程≤${s.maxTotalKm}km`);
  if (s.latestArrival) parts.push(`${s.latestArrival}前到`);
  if (Number(s.maxOnboardWaitMin) > 0) parts.push(`载客等≤${s.maxOnboardWaitMin}分`);
  if (s.avoidDriverToll) parts.push('不接车主出高速费');
  return parts.join(' · ');
});

const solveSignature = computed(() =>
  [
    selected.value.join(','),
    state.settings.maxOrders,
    state.settings.minProfit,
    state.settings.maxTotalKm,
    state.settings.latestArrival,
    state.settings.objective,
    state.settings.avoidDriverToll,
    state.settings.maxDetourKm,
    state.settings.seats,
    state.settings.timeWindowMin,
    state.settings.maxOnboardWaitMin,
    state.settings.stopBufferMin,
    state.settings.maxPaxDetourRatio,
    state.settings.defaultHighwayFee,
    state.settings.minHourly,
    state.settings.costPerKm,
    state.settings.routeFactor,
    state.settings.amapKey,
    JSON.stringify(state.settings.platforms),
    state.orders.map((o) => `${o.id}:${o.status || 'candidate'}:${o.price}:${o.departDay || 'today'}:${o.departTime || ''}`).join(','),
    state.ui.conservativeReturn,
    state.trip.mode,
    state.trip.originText,
    state.trip.destText,
    state.trip.departTime,
  ].join('|'),
);

onMounted(() => {
  const saved = Array.isArray(state.ui.combineSelected)
    ? state.ui.combineSelected.filter((id) => state.orders.some((o) => o.id === id))
    : [];
  if (saved.length) {
    selected.value = saved.slice(0, MAX_SELECT);
  } else if (state.orders.length) {
    selected.value = state.orders.slice(0, MAX_SELECT).map((o) => o.id);
  }

  // 从其他页（如「设置」）返回：若之前求过解，未改参则秒恢复结果，改了参则自动重新求解
  if (combineCache.hasRun) {
    hasRun.value = true;
    if (combineCache.sig === solveSignature.value && combineCache.results) {
      results.value = combineCache.results;
      error.value = combineCache.error || '';
    } else if (tripReady.value && selectedOrders.value.length) {
      run();
    }
  }
});

onBeforeUnmount(() => {
  clearTimeout(autoRunTimer);
});

function scheduleReRun() {
  error.value = '';
  results.value = null;
  if (!hasRun.value || !tripReady.value || !selectedOrders.value.length) return;
  clearTimeout(autoRunTimer);
  autoRunTimer = setTimeout(() => {
    if (!computing.value && tripReady.value && selectedOrders.value.length) {
      run();
    }
  }, 350);
}

// 勾选变化 / 订单被删除 → 旧结果作废
watch(
  () => state.orders.map((o) => o.id).join(','),
  () => {
    selected.value = selected.value.filter((id) => state.orders.some((o) => o.id === id));
    if (!selected.value.length && state.orders.length) {
      selected.value = state.orders.slice(0, MAX_SELECT).map((o) => o.id);
    }
    state.ui.combineSelected = [...selected.value];
    error.value = '';
    results.value = null;
  },
);
watch(
  selected,
  (val) => {
    state.ui.combineSelected = [...val];
    error.value = '';
    results.value = null;
  },
  { deep: true },
);
// 约束 / 计费参数 / 行程变了 → 清旧结果；若刚求过解则自动防抖重算
watch(solveSignature, (nextSig, prevSig) => {
  if (nextSig === prevSig) return;
  if (combineCache.results && combineCache.sig === nextSig) return;
  scheduleReRun();
});

function toggle(id) {
  const i = selected.value.indexOf(id);
  if (i >= 0) selected.value.splice(i, 1);
  else if (selected.value.length < MAX_SELECT) selected.value.push(id);
}
function selectAll() {
  selected.value = state.orders.slice(0, MAX_SELECT).map((o) => o.id);
}
function clearSel() {
  selected.value = [];
}

function addAllAndRun() {
  selectAll();
  run();
}

function togglePlanExpand(ri) {
  const next = new Set(expandedPlans.value);
  if (next.has(ri)) next.delete(ri);
  else next.add(ri);
  expandedPlans.value = next;
}

function applySuggestion(s) {
  if (!s || !s.key) return;
  state.settings[s.key] = s.value;
  run();
}

function flash(msg) {
  toast.value = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ''), 2800);
}

function isComboRecorded(item) {
  return item.combo.orderIdxs.every((idx) => isOrderRecorded(item.orders[idx]?.id));
}

function recordCombo(item) {
  const { added, skipped } = addRecordsFromCombo(item.combo, item.orders);
  if (added.length) {
    flash(`已一键记入 ${added.length} 条流水${skipped ? `（跳过 ${skipped} 条已记账）` : ''} → 到「记录」页查看`);
  } else {
    flash('该方案里的订单均已记入流水，无需重复记账');
  }
}

function markOrderGone(orderId) {
  if (!orderId) return;
  removeOrder(orderId);
  selected.value = selected.value.filter((id) => id !== orderId);
  flash('已剔除被抢走的订单，正在重新推荐下一套方案…');
  if (selected.value.length && tripReady.value) {
    setTimeout(() => run(), 80);
  }
}

function whyRecommend(combo) {
  const lines = [];
  if (isFreeMode.value) {
    lines.push(`出门挣钱模式：共跑 ${yuan(combo.totalKm, 1)}km，每小时约赚 ¥${yuan(combo.hourly, 1)}`);
  } else if (combo.detourKm <= 1) {
    lines.push('几乎零绕路，完全顺路');
  } else {
    lines.push(`只多绕路 ${yuan(combo.detourKm, 1)} 公里（约 ${fmtMin(combo.detourMin)}）`);
  }
  if (combo.waitMin === 0) lines.push('接人时间顺畅，基本不用干等');
  else if (combo.waitMin <= 20) lines.push(`中途等待仅 ${combo.waitMin} 分钟`);
  if (combo.returnCost > 0) lines.push(`已把空车返程（+${yuan(combo.returnKm, 1)}km / ¥${yuan(combo.returnCost)}）算进成本`);
  if (combo.tollRisk) lines.push('⚠️ 含车主出高速费但未填金额的订单，实际净赚会少一笔高速费');
  return lines;
}

function toggleLock(id) {
  toggleOrderLock(id);
  if (!selected.value.includes(id) && selected.value.length < MAX_SELECT) {
    selected.value.push(id);
  }
}

function platOf(key) {
  return PLATFORM_MAP[key] || PLATFORM_MAP.other;
}
function etaText(min) {
  if (state.trip.departTime) return addMinToClock(state.trip.departTime, min);
  return `+${fmtMin(min)}`;
}

const pct = computed(() => (progress.value.total ? Math.round((progress.value.done / progress.value.total) * 100) : 0));
const progressText = computed(() => {
  if (!computing.value) return '';
  if (progress.value.phase === 'matrix') return `路线矩阵 ${progress.value.done} / ${progress.value.total}`;
  return '求解中…';
});

async function run() {
  clearTimeout(autoRunTimer);
  error.value = '';
  results.value = null;
  if (!tripReady.value) {
    error.value = '先去「评估」页把计划行程的出发地和目的地填好';
    return;
  }
  if (!selectedOrders.value.length) {
    error.value = '先勾选要对比的订单';
    return;
  }
  hasRun.value = true;
  computing.value = true;
  progress.value = { phase: '', done: 0, total: 0 };
  try {
    const res = await solveCombos(selectedOrders.value, (p) => {
      progress.value = p;
    });
    const used = res.validOrders || selectedOrders.value;
    const snap = used.map((o) => ({
      id: o.id,
      platform: o.platform,
      originText: o.originText,
      destText: o.destText,
      origin: o.origin ? { lng: o.origin.lng, lat: o.origin.lat } : null,
      dest: o.dest ? { lng: o.dest.lng, lat: o.dest.lat } : null,
      departDay: o.departDay || 'today',
      departTime: o.departTime,
      departEnd: o.departEnd || '',
      seatType: o.seatType || '',
      status: o.status || 'candidate',
      price: Number(o.price) || 0,
      passengers: Number(o.passengers) || 1,
    }));
    results.value = {
      plans: res.plans.map((pl) => ({ combo: pl, orders: snap })),
      excluded: res.excluded || [],
      skipped: res.skipped || [],
      warnings: res.warnings || [],
      suggestions: res.suggestions || [],
      lockedBase: res.lockedBase || null,
      stats: res.stats,
      snap,
    };
    expandedPlans.value = new Set();
    if (!res.plans.length && !(res.warnings && res.warnings.length) && !(res.suggestions && res.suggestions.length)) {
      error.value = '没有满足约束的组合：放宽接单数 / 利润 / 里程 / 最晚到达 / 绕路，或减少勾选';
    }
    combineCache.hasRun = true;
    combineCache.sig = solveSignature.value;
    combineCache.results = results.value;
    combineCache.error = error.value;
  } catch (e) {
    error.value = e?.message || '计算出错';
  } finally {
    computing.value = false;
  }
}

// 没进入推荐方案的其余订单（非硬性排除）
const otherCount = computed(() => {
  if (!results.value) return 0;
  const inPlans = new Set();
  for (const p of results.value.plans) for (const g of p.combo.orderIdxs) inPlans.add(g);
  const hard = new Set(results.value.excluded.map((e) => e.idx));
  let n = 0;
  for (let i = 0; i < (results.value.stats?.candidates || 0); i++) if (!inPlans.has(i) && !hard.has(i)) n += 1;
  return n;
});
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
        <span class="nowrap" style="max-width: 44%">{{ isFreeMode ? '不限终点（出门挣钱）' : state.trip.destText }}</span>
      </div>
      <div class="hint">
        {{ state.trip.departTime ? `计划 ${state.trip.departTime} 出发` : '未填出发时间（时间窗不校验）' }}
        · {{ state.ui.conservativeReturn ? '保守口径：返程空驶计入时间/里程/电费' : '常规口径' }}
      </div>
      <div v-if="state.settings.latestArrival && !state.trip.departTime" class="notice row" style="gap: 8px; align-items: center">
        <span class="grow">⚠️ 已设最晚 {{ state.settings.latestArrival }} 到达，请补填计划出发时间：</span>
        <input class="input" type="time" style="width: 112px" v-model="state.trip.departTime" />
      </div>
    </template>
    <div v-else class="notice">还没填计划行程，先去「评估」页填好出发地和目的地。</div>
  </div>

  <!-- 本趟约束（默认收起成一行摘要，省首屏空间） -->
  <div class="card col">
    <div class="card-title" style="cursor: pointer" @click="constraintsOpen = !constraintsOpen">
      <h2>本趟约束</h2>
      <span class="sub">{{ constraintsOpen ? '收起 ▲' : '展开修改 ▼' }}</span>
    </div>
    <div v-if="!constraintsOpen" class="hint" style="cursor: pointer" @click="constraintsOpen = true">
      {{ constraintSummary }}
    </div>
    <template v-else>
      <div class="row">
        <div class="field">
          <label>最多接单数（0=不限）</label>
          <input class="input" type="number" inputmode="numeric" min="0" max="10" step="1" v-model.number="state.settings.maxOrders" />
        </div>
        <div class="field">
          <label>最少总利润（元）</label>
          <input class="input" type="number" inputmode="decimal" min="0" step="10" v-model.number="state.settings.minProfit" />
        </div>
      </div>
      <div class="row">
        <div class="field">
          <label>最大总里程（km，0=不限）</label>
          <input class="input" type="number" inputmode="decimal" min="0" step="10" v-model.number="state.settings.maxTotalKm" />
        </div>
        <div class="field">
          <label>最晚到达终点</label>
          <input class="input" type="time" v-model="state.settings.latestArrival" />
        </div>
      </div>
      <div class="row">
        <div class="field">
          <label>载客等待上限（分，0=不限）</label>
          <input class="input" type="number" inputmode="numeric" min="0" step="5" v-model.number="state.settings.maxOnboardWaitMin" />
        </div>
      </div>
      <div class="field">
        <span class="field-label">排序目标</span>
        <div class="seg">
          <button
            v-for="o in OBJECTIVES"
            :key="o.key"
            class="seg-btn"
            :class="{ active: state.settings.objective === o.key }"
            @click="state.settings.objective = o.key"
          >
            {{ o.label }}
          </button>
        </div>
      </div>
      <label class="row" style="gap: 6px; font-size: 13px; cursor: pointer">
        <input type="checkbox" v-model="state.settings.avoidDriverToll" />
        <span>不接需要车主承担（含平摊）高速费的单</span>
      </label>
      <div class="hint">
        另外还会用「设置」页里的：座位数 {{ state.settings.seats }}、最大绕路 {{ state.settings.maxDetourKm }}km、时间窗宽容 {{ state.settings.timeWindowMin }} 分钟、目标时薪 ¥{{ state.settings.minHourly }}/时。
        最晚到达需要填了「计划出发时间」才生效。「独享」单只能单独跑、不参与拼单。
      </div>
      <button
        class="btn primary block"
        :disabled="computing || !selected.length || !tripReady"
        @click="run"
      >
        {{ computing ? '正在求解…' : !tripReady ? '请先填好计划行程' : !selected.length ? '请先勾选订单' : '🔄 应用约束并重新求解' }}
      </button>
    </template>
  </div>

  <!-- 勾选候选订单 -->
  <div class="card col">
    <div class="card-title">
      <h2>勾选要凑的订单</h2>
      <span class="sub">最多 {{ MAX_SELECT }} 单 · 已选 {{ selected.length }} / {{ candidates.length }}</span>
    </div>
    <div v-if="!candidates.length" class="empty">还没有候选订单，先去「评估」页录入。</div>
    <template v-else>
      <div
        v-if="selected.length && unselectedCount && selected.length < MAX_SELECT"
        class="notice info row-between"
        style="gap: 8px"
      >
        <span>有 <b>{{ unselectedCount }}</b> 笔新/未选候选单尚未参与求解</span>
        <button class="btn sm primary" @click="addAllAndRun">加入并求解</button>
      </div>
      <div class="row" style="gap: 6px">
        <button class="btn sm" @click="selectAll">全选</button>
        <button class="btn sm ghost" @click="clearSel">清空</button>
        <span class="hint grow" style="text-align: right">勾得越多，路线矩阵算得越久</span>
      </div>
      <div class="col" style="gap: 4px">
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
            <span v-if="o.status === 'locked'" class="pill good" style="margin-right: 3px">🔒已接</span>
            <span v-if="o.departDay === 'tomorrow'" class="pill fair" style="margin-right: 3px">明天</span>
            {{ o.originText || '—' }} → {{ o.destText || '—' }}
            <span v-if="o.departTime" class="muted">· {{ o.departTime }}{{ o.departEnd ? '-' + o.departEnd : '' }}</span>
            <span class="muted">· {{ o.passengers }}人</span>
            <span v-if="o.seatType === 'exclusive'" class="pill bad" style="margin-left: 3px">独享</span>
            <span v-else-if="o.seatType === 'share'" class="pill plain" style="margin-left: 3px">愿拼</span>
            <span v-if="o.paid" class="pill good" style="margin-left: 3px">已支付</span>
            <span v-if="o.highwayBy === 'driver'" class="pill bad" style="margin-left: 3px">不出高速费</span>
          </span>
          <button
            class="btn sm ghost"
            type="button"
            style="padding: 2px 6px; font-size: 12px"
            :title="o.status === 'locked' ? '取消锁定已接单' : '锁定为已接订单（必含在求解方案中）'"
            @click.prevent.stop="toggleLock(o.id)"
          >
            {{ o.status === 'locked' ? '🔒' : '🔓' }}
          </button>
          <span class="strong mono nowrap">¥{{ yuan(o.price) }}</span>
        </label>
      </div>
    </template>

    <button class="btn primary block" :disabled="computing || !selected.length || !tripReady" @click="run">
      {{ computing ? '正在求解…' : !tripReady ? '请先填好计划行程' : !selected.length ? '请先勾选订单' : '🧩 求解最优凑单方案' }}
    </button>
    <div v-if="computing && progress.total" class="progress"><i :style="{ width: pct + '%' }"></i></div>
    <div v-if="computing && progress.total" class="hint" style="text-align: center">{{ progressText }}</div>
  </div>

  <div v-if="toast" class="notice info">{{ toast }}</div>

  <div v-if="error" class="notice err">{{ error }}</div>

  <div v-if="results && results.warnings && results.warnings.length" class="notice">
    {{ results.warnings.join('；') }}
  </div>

  <div v-if="results && results.skipped && results.skipped.length" class="notice">
    已完成 {{ results.stats.candidates }} 笔订单求解，另有 {{ results.skipped.length }} 笔地址未识别已跳过：
    {{ results.skipped.map((s) => `${s.order.originText || '?'}→${s.order.destText || '?'}`).join('、') }}
  </div>

  <!-- 无解时的放宽建议 + 一键应用 -->
  <div v-if="results && !results.plans.length && results.suggestions && results.suggestions.length" class="card col">
    <div class="card-title">
      <h2>💡 当前约束无解 · 放宽建议</h2>
    </div>
    <div
      v-for="(s, si) in results.suggestions"
      :key="si"
      class="row-between"
      style="gap: 8px; padding: 8px 10px; border-radius: 10px; background: var(--card-2)"
    >
      <span style="font-size: 13px">{{ s.label }}</span>
      <button class="btn sm primary nowrap" @click="applySuggestion(s)">应用建议</button>
    </div>
  </div>

  <template v-if="results && results.plans.length">
    <div class="card-title" style="padding: 0 2px">
      <h2>推荐方案（按{{ objectiveLabel }}排序）</h2>
      <span class="sub">
        共 {{ results.plans.length }} 个 · {{ results.stats.mode === 'beam' ? '启发式搜索' : '精确枚举' }}
      </span>
    </div>

    <div v-for="(item, ri) in results.plans" :key="ri" class="card col">
      <div class="row-between">
        <div class="row">
          <span class="pill" :class="item.combo.verdict">
            {{ ri === 0 ? '🏆 推荐方案' : `#${ri + 1}` }} · {{ VERDICT_META[item.combo.verdict].label }}
          </span>
        </div>
        <div class="row" style="gap: 6px">
          <span class="tiny muted">{{ item.combo.ordersCount }} 单 · 共 {{ item.combo.pax }} 位乘客</span>
          <button class="btn sm ghost" @click="togglePlanExpand(ri)">
            {{ expandedPlans.has(ri) ? '收起明细 ▲' : '明细与路线 ▼' }}
          </button>
        </div>
      </div>

      <!-- 第一名：中老年友好的大字人话收益区 + 白话推荐理由 -->
      <template v-if="ri === 0">
        <div class="hero-profit">
          <div class="hero-label">预计扣掉电费/服务费后能赚</div>
          <div class="hero-amount" :class="{ neg: item.combo.netFull < 0 }">¥{{ yuan(item.combo.netFull) }}</div>
          <div class="hint">
            共跑 {{ yuan(item.combo.totalKm, 1) }} 公里 · 用时 {{ fmtMin(item.combo.totalTimeMin) }}
          </div>
          <div class="hero-sub">
            <div class="metric">
              <div class="v">¥{{ yuan(item.combo.hourly, 1) }}/时</div>
              <div class="l">每小时赚</div>
            </div>
            <div class="metric">
              <div class="v">{{ etaText(item.combo.totalTimeMin) }}</div>
              <div class="l">{{ isFreeMode ? '预计结束' : '预计到达' }}</div>
            </div>
          </div>
        </div>

        <div class="why-list">
          <div v-for="(line, li) in whyRecommend(item.combo)" :key="li">✓ {{ line }}</div>
        </div>
      </template>

      <!-- 包含的订单清单（每单支持「✓ 已接到」锁定 和 「✕ 被抢走了」一键替补） -->
      <div class="col" style="gap: 6px">
        <div
          v-for="idx in item.combo.orderIdxs"
          :key="idx"
          class="row-between"
          style="gap: 6px; padding: 8px 10px; border-radius: 10px; background: var(--card-2)"
        >
          <div class="col grow" style="gap: 2px; min-width: 0">
            <div style="font-size: 13.5px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
              <template v-if="item.orders[idx].status === 'locked'">🔒</template>
              {{ idx + 1 }}. {{ item.orders[idx].originText }} → {{ item.orders[idx].destText }}
            </div>
            <div class="tiny muted">
              ¥{{ yuan(item.orders[idx].price) }} · {{ item.orders[idx].passengers }}人
              <template v-if="item.orders[idx].departTime"> · {{ item.orders[idx].departTime }}</template>
              <template v-if="item.orders[idx].seatType === 'exclusive'"> · 独享</template>
            </div>
          </div>
          <div class="row" style="gap: 4px">
            <button
              class="btn sm"
              :class="item.orders[idx].status === 'locked' ? 'primary' : 'soft'"
              @click="toggleLock(item.orders[idx].id)"
            >
              {{ item.orders[idx].status === 'locked' ? '已接到' : '✓ 接了' }}
            </button>
            <button
              class="btn sm ghost"
              style="color: var(--bad)"
              title="这单被别人抢走了，剔除并立刻推荐下一套"
              @click="markOrderGone(item.orders[idx].id)"
            >
              被抢了
            </button>
          </div>
        </div>
      </div>

      <!-- 有锁定已接单时：展示「多接这一单值不值」增量分析 -->
      <div v-if="item.combo.delta" class="notice info" style="line-height: 1.5">
        <b>加单增量（对比已接单）</b>：
        多赚 <b>{{ item.combo.delta.netDiff >= 0 ? '+' : '' }}¥{{ yuan(item.combo.delta.netDiff) }}</b> ·
        多跑 {{ yuan(item.combo.delta.kmDiff, 1) }}km ·
        多花 {{ fmtMin(item.combo.delta.minDiff) }}
        <template v-if="item.combo.delta.incHourly"> · 增量时薪 <b>¥{{ yuan(item.combo.delta.incHourly, 1) }}/时</b></template>
        <template v-if="item.combo.delta.lockedMaxDelayMin"> · 已接乘客延迟 +{{ item.combo.delta.lockedMaxDelayMin }}分</template>
        · 剩 {{ item.combo.delta.seatsLeft }} 座
      </div>

      <div v-if="item.combo.tollRisk" class="notice">
        ⚠️ 方案包含「不出高速费」且未填金额的订单，实际利润会更低（可在设置页填默认高速费估算）。
      </div>

      <div v-if="ri > 0" class="metrics">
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

      <template v-if="expandedPlans.has(ri)">
        <div class="breakdown">
          顺路净赚（增量）¥{{ yuan(item.combo.netIncremental) }} · 总里程 {{ yuan(item.combo.totalKm, 1) }}km · 总用时 {{ fmtMin(item.combo.totalTimeMin) }}<template v-if="item.combo.waitMin">（含等待 {{ item.combo.waitMin }} 分）</template><template v-if="item.combo.returnKm">（含返程 +{{ yuan(item.combo.returnKm, 1) }}km / +{{ fmtMin(item.combo.returnMin) }}）</template> · 每公里 ¥{{ yuan(item.combo.perKm, 2) }}<br />
          车费 {{ yuan(item.combo.priceSum) }} − 服务费 {{ yuan(item.combo.feeSum) }} − 电费 {{ yuan(item.combo.elecFull) }}<template v-if="item.combo.hwSelf"> − 高速自付 {{ yuan(item.combo.hwSelf) }}</template><template v-if="item.combo.returnCost"> − 返程空驶 {{ yuan(item.combo.returnCost) }}</template> = {{ yuan(item.combo.netFull) }}
        </div>

        <div class="divider"></div>
        <RouteMap :trip="state.trip" :stops="item.combo.stops" :orders="item.orders" />

        <div class="divider"></div>
        <div class="row-between">
          <div class="field-label">建议接送顺序</div>
          <button
            class="btn sm"
            :class="isComboRecorded(item) ? 'ghost' : 'soft'"
            :disabled="isComboRecorded(item)"
            @click="recordCombo(item)"
          >
            {{ isComboRecorded(item) ? '✓ 已记入流水' : '📒 方案一键记账' }}
          </button>
        </div>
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
              </span>
            </template>
          </div>
        </div>
      </template>
    </div>
  </template>

  <div v-if="results && (results.excluded.length || otherCount)" class="card col">
    <div class="card-title"><h2>未入选订单</h2></div>
    <div v-for="e in results.excluded" :key="e.idx" class="row" style="gap: 8px; font-size: 13px">
      <span class="pill bad">{{ e.idx + 1 }}号单</span>
      <span class="grow">
        {{ results.snap[e.idx]?.originText }}→{{ results.snap[e.idx]?.destText }}
        <span class="muted">：{{ e.reason }}</span>
      </span>
    </div>
    <div v-if="otherCount" class="hint">
      其余 {{ otherCount }} 单未进入推荐方案（受接单数 / 利润 / 里程 / 绕路 / 时间窗约束，或加入后不是最优）。
    </div>
  </div>
</template>
