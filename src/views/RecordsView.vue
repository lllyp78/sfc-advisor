<script setup>
import { ref, computed } from 'vue';
import { state, updateRecord, removeRecord } from '../store.js';
import { summarize, dailySeries, weekRange, monthRange, calibrationSummary } from '../core/stats.js';
import { PLATFORM_MAP, platformName } from '../core/defaults.js';
import { yuan, fmtMin, fmtDateTime, STATUS_META } from '../format.js';
import DailyBars from '../components/DailyBars.vue';
import RecordEdit from '../components/RecordEdit.vue';

const range = ref('week');
const now = ref(Date.now());

const rangeObj = computed(() => {
  if (range.value === 'week') return weekRange(now.value);
  if (range.value === 'month') return monthRange(now.value);
  return { from: -Infinity, to: Infinity };
});
const stats = computed(() => summarize(state.records, rangeObj.value.from, rangeObj.value.to));
const series = computed(() => dailySeries(state.records, 14, now.value));
const cal = computed(() => calibrationSummary(state.records));
const calMsg = ref('');

function applyCalibration() {
  const c = cal.value;
  if (!c.doneCount) return;
  if (c.costPerKm && c.costPerKm > 0) state.settings.costPerKm = c.costPerKm;
  for (const [k, rate] of Object.entries(c.platformRates)) {
    if (state.settings.platforms[k]) state.settings.platforms[k].feeRate = rate;
  }
  calMsg.value = '已按已完成流水更新设置里的电费与平台费率';
  setTimeout(() => (calMsg.value = ''), 2800);
}

const platformRows = computed(() => {
  const s = stats.value;
  return Object.entries(s.byPlatform)
    .map(([key, v]) => ({
      key,
      name: platformName(key),
      color: PLATFORM_MAP[key]?.color || '#6b7280',
      share: s.net > 0 ? Math.max(0, Math.min(1, v.net / s.net)) : 0,
      count: v.count,
      revenue: v.revenue,
      net: v.net,
    }))
    .sort((a, b) => b.net - a.net);
});

const recList = computed(() => [...state.records].sort((a, b) => b.createdAt - a.createdAt));
const pendingCount = computed(() => state.records.filter((r) => r.status === 'planned').length);

const editing = ref(null);
function openEdit(rec) {
  editing.value = rec;
}
function onSave(patch) {
  if (!editing.value) return;
  updateRecord(editing.value.id, patch);
  editing.value = null;
}
function onRemove() {
  if (!editing.value) return;
  if (confirm('删除这条流水？')) {
    removeRecord(editing.value.id);
    editing.value = null;
  }
}
function platOf(key) {
  return PLATFORM_MAP[key] || PLATFORM_MAP.other;
}
</script>

<template>
  <div class="range-tabs">
    <button :class="{ active: range === 'week' }" @click="range = 'week'">本周</button>
    <button :class="{ active: range === 'month' }" @click="range = 'month'">本月</button>
    <button :class="{ active: range === 'all' }" @click="range = 'all'">全部</button>
  </div>

  <div class="stat-hero">
    <div class="stat-tile">
      <div class="v" :style="{ color: stats.net >= 0 ? 'var(--accent)' : 'var(--bad)' }">¥{{ yuan(stats.net) }}</div>
      <div class="l">净赚 · {{ stats.count }} 单已完成</div>
    </div>
    <div class="stat-tile">
      <div class="v">¥{{ yuan(stats.hourly, 1) }}</div>
      <div class="l">时薪 · {{ fmtMin(stats.minutes) }}</div>
    </div>
  </div>

  <div class="stat-mini">
    <div class="metric"><div class="v">¥{{ yuan(stats.revenue) }}</div><div class="l">总收入</div></div>
    <div class="metric"><div class="v">¥{{ yuan(stats.fee + stats.highway + stats.elec) }}</div><div class="l">总成本</div></div>
    <div class="metric"><div class="v">{{ yuan(stats.km, 0) }}km</div><div class="l">里程</div></div>
    <div class="metric"><div class="v">¥{{ yuan(stats.perKm, 2) }}</div><div class="l">每公里</div></div>
  </div>

  <div class="card col">
    <div class="card-title">
      <h2>近 14 天每日净赚（元）</h2>
      <span class="sub">只算已完成</span>
    </div>
    <DailyBars :series="series" />
  </div>

  <div v-if="platformRows.length" class="card col">
    <div class="card-title"><h2>平台分布</h2><span class="sub">按净赚</span></div>
    <div v-for="p in platformRows" :key="p.key" class="col" style="gap: 4px">
      <div class="row-between small">
        <span class="row" style="gap: 6px">
          <span class="dot" :style="{ background: p.color, width: '16px', height: '16px', borderRadius: '5px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: '10px', fontWeight: 800 }">{{ platOf(p.key).short }}</span>
          <b>{{ p.name }}</b>
          <span class="muted">{{ p.count }} 单</span>
        </span>
        <span class="mono">¥{{ yuan(p.net) }}</span>
      </div>
      <div class="share-track"><div class="share-fill" :style="{ width: (p.share * 100) + '%' }"></div></div>
    </div>
  </div>

  <div v-if="cal.doneCount > 0" class="card col">
    <div class="card-title">
      <h2>参数校准建议</h2>
      <span class="sub">基于 {{ cal.doneCount }} 单已完成</span>
    </div>
    <div class="hint" style="line-height: 1.6">
      <template v-if="cal.costPerKm">实测每公里电费约 <b>¥{{ cal.costPerKm }}</b>（当前设置 ¥{{ state.settings.costPerKm }}）<br /></template>
      <template v-for="(rate, k) in cal.platformRates" :key="k">
        {{ platformName(k) }}实测扣点约 <b>{{ rate }}%</b>（当前 {{ state.settings.platforms[k]?.feeRate ?? 10 }}%） ·
      </template>
    </div>
    <div v-if="calMsg" class="notice info">{{ calMsg }}</div>
    <button class="btn sm soft" @click="applyCalibration">⚙️ 一键校准到设置</button>
  </div>

  <section class="col">
    <div class="card-title" style="padding: 0 2px">
      <h2>流水（{{ state.records.length }}）</h2>
      <span v-if="pendingCount" class="sub">已接待完成 {{ pendingCount }}</span>
    </div>
    <div v-if="!state.records.length" class="card empty">
      还没有流水。<br />在「评估」页点订单卡片上的「记入流水」，跑完后点进来改成“已完成”并填实际值。
    </div>
    <div v-for="rec in recList" :key="rec.id" class="card rec-card" @click="openEdit(rec)">
      <div class="rec-head">
        <span class="plat">
          <span class="dot" :style="{ background: platOf(rec.platform).color }">{{ platOf(rec.platform).short }}</span>{{ platOf(rec.platform).name }}
        </span>
        <span class="pill" :class="STATUS_META[rec.status]?.cls || 'plain'">{{ STATUS_META[rec.status]?.label || rec.status }}</span>
        <span class="grow"></span>
        <span class="rec-net" :style="{ color: rec.netIncome >= 0 ? 'var(--accent)' : 'var(--bad)' }">¥{{ yuan(rec.netIncome) }}</span>
      </div>
      <div class="route-line" style="font-size: 13.5px; font-weight: 600">
        <span class="nowrap" style="max-width: 44%">{{ rec.originText || '—' }}</span>
        <span class="arrow">→</span>
        <span class="nowrap" style="max-width: 44%">{{ rec.destText || '—' }}</span>
      </div>
      <div class="hint">
        {{ fmtDateTime(rec.createdAt) }}<template v-if="rec.departTime"> · 约 {{ rec.departTime }} 出发</template>
        · 车费 ¥{{ yuan(rec.price) }} · {{ yuan(rec.distanceKm, 1) }}km<template v-if="rec.emptyKm"> · 空驶 {{ yuan(rec.emptyKm, 1) }}km</template>
      </div>
    </div>
  </section>

  <RecordEdit v-if="editing" :record="editing" @save="onSave" @close="editing = null" @remove="onRemove" />
</template>
