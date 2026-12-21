<script setup>
import { ref, computed } from 'vue';
import { state, saveCurrentRoute, applySavedRoute, removeSavedRoute } from '../store.js';
import { isAmapEnabled } from '../core/routing.js';
import PlaceInput from './PlaceInput.vue';

const emit = defineEmits(['changed']);

const isFree = computed(() => state.trip.mode === 'free');
const amapOn = computed(() => isAmapEnabled(state.settings));
const tripReady = computed(() =>
  isFree.value
    ? Boolean(String(state.trip.originText || '').trim())
    : Boolean(String(state.trip.originText || '').trim() && String(state.trip.destText || '').trim()),
);
// 行程已填好且已有候选单时默认收起，把首屏空间留给订单
const expanded = ref(!(tripReady.value && state.orders.length > 0));

function setMode(mode) {
  state.trip.mode = mode;
  if (mode === 'free') {
    state.ui.conservativeReturn = true;
  }
  emit('changed');
}

function goHome() {
  if (!state.settings.homeAddress) return;
  state.trip.mode = 'route';
  state.trip.destText = state.settings.homeAddress;
  state.trip.dest = null;
  state.ui.conservativeReturn = false;
  emit('changed');
}

function onSaveRoute() {
  if (!tripReady.value || isFree.value) return;
  const defaultName = `${state.trip.originText.slice(0, 6)}→${state.trip.destText.slice(0, 6)}`;
  const name = prompt('给这条常用路线起个简称（如 广深 / 上班）：', defaultName);
  if (name === null) return;
  saveCurrentRoute(name || defaultName);
}

function onApplyRoute(r) {
  state.trip.mode = 'route';
  applySavedRoute(r);
  emit('changed');
}
</script>

<template>
  <div class="card col">
    <div class="card-title">
      <h2>{{ isFree ? '出门挣钱（不限终点）' : '这一趟的计划行程' }}</h2>
      <div class="row" style="gap: 4px">
        <button v-if="state.settings.homeAddress" class="btn sm soft" @click="goHome">🏠 一键回家</button>
        <button v-if="tripReady && expanded && !isFree" class="btn sm ghost" @click="onSaveRoute">☆ 存常用</button>
        <button v-if="tripReady" class="btn sm ghost" @click="expanded = !expanded">
          {{ expanded ? '收起 ▲' : '修改 ▼' }}
        </button>
      </div>
    </div>

    <!-- 2 种核心模式切换 -->
    <div class="seg">
      <button class="seg-btn" :class="{ active: !isFree }" @click="setMode('route')">🚗 顺路 / 回家</button>
      <button class="seg-btn" :class="{ active: isFree }" @click="setMode('free')">💰 出门挣钱</button>
    </div>

    <!-- 常用路线快捷切换 -->
    <div v-if="!isFree && state.savedRoutes.length" class="row-wrap" style="gap: 6px">
      <span
        v-for="r in state.savedRoutes"
        :key="r.id"
        class="pill plain"
        style="cursor: pointer; gap: 4px; padding: 4px 8px"
        @click="onApplyRoute(r)"
      >
        <span>{{ r.name }}</span>
        <span
          style="opacity: 0.6; padding-left: 2px"
          title="删除常用路线"
          @click.stop="removeSavedRoute(r.id)"
        >✕</span>
      </span>
    </div>

    <!-- 收起态：紧凑一行 -->
    <template v-if="!expanded && tripReady">
      <div class="route-line" style="cursor: pointer" @click="expanded = true">
        <span class="nowrap" style="max-width: 44%">{{ state.trip.originText }}</span>
        <span class="arrow">→</span>
        <span class="nowrap" style="max-width: 44%">{{ isFree ? '不限终点（看时薪）' : state.trip.destText }}</span>
      </div>
      <div class="hint">
        {{ state.trip.departTime ? `计划 ${state.trip.departTime} 出发` : '未设出发时间' }}
        · {{ state.ui.conservativeReturn ? '返程空驶计入' : '常规口径' }}
        · {{ amapOn ? '高德路线' : '估算模式' }}
      </div>
    </template>

    <!-- 展开态 -->
    <template v-else>
      <div class="field">
        <label>{{ isFree ? '当前位置（出发地）' : '出发地' }}</label>
        <PlaceInput
          v-model="state.trip.originText"
          :place="state.trip.origin"
          placeholder="如 广州大学城 / 杭州东站"
          @update:place="state.trip.origin = $event; emit('changed')"
        />
      </div>
      <div v-if="!isFree" class="field">
        <label>目的地</label>
        <PlaceInput
          v-model="state.trip.destText"
          :place="state.trip.dest"
          placeholder="如 深圳宝安 / 南京南站"
          @update:place="state.trip.dest = $event; emit('changed')"
        />
      </div>

      <div class="row" style="align-items: flex-end">
        <div class="field" style="max-width: 140px">
          <label>计划出发时间</label>
          <input class="input" type="time" v-model="state.trip.departTime" @change="emit('changed')" />
        </div>
        <label class="row grow" style="gap: 6px; font-size: 13px; padding: 9px 0; cursor: pointer">
          <input type="checkbox" v-model="state.ui.conservativeReturn" @change="emit('changed')" />
          <span>{{ isFree ? '把空车回出发地算进成本' : '跨城返程空驶计入成本' }}</span>
        </label>
      </div>

      <div class="hint">
        当前：{{ amapOn ? '高德真实路线' : '估算模式（城市名/坐标 + 截图距离兜底）' }}。
        {{ isFree ? '出门挣钱模式不限终点，直接按总净赚与时薪挑最划算的组合。' : '按这一趟从起点到终点算绕路；可在「设置」里填家庭地址实现一键回家。' }}
      </div>
    </template>
  </div>
</template>
