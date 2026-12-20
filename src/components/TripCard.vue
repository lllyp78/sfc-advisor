<script setup>
import { ref, computed } from 'vue';
import { state, saveCurrentRoute, applySavedRoute, removeSavedRoute } from '../store.js';
import PlaceInput from './PlaceInput.vue';

const emit = defineEmits(['changed']);

const tripReady = computed(
  () => Boolean(String(state.trip.originText || '').trim() && String(state.trip.destText || '').trim()),
);
// 行程已填好且已有候选单时默认收起，把首屏空间留给订单
const expanded = ref(!(tripReady.value && state.orders.length > 0));

function onSaveRoute() {
  if (!tripReady.value) return;
  const defaultName = `${state.trip.originText.slice(0, 6)}→${state.trip.destText.slice(0, 6)}`;
  const name = prompt('给这条常用路线起个简称（如 广深 / 上班）：', defaultName);
  if (name === null) return;
  saveCurrentRoute(name || defaultName);
}

function onApplyRoute(r) {
  applySavedRoute(r);
  emit('changed');
}
</script>

<template>
  <div class="card col">
    <div class="card-title">
      <h2>这一趟的计划行程</h2>
      <div class="row" style="gap: 4px">
        <button v-if="tripReady && expanded" class="btn sm ghost" @click="onSaveRoute">☆ 存为常用</button>
        <button v-if="tripReady" class="btn sm ghost" @click="expanded = !expanded">
          {{ expanded ? '收起 ▲' : '修改 ▼' }}
        </button>
      </div>
    </div>

    <!-- 常用路线快捷切换 -->
    <div v-if="state.savedRoutes.length" class="row-wrap" style="gap: 6px">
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
        <span class="nowrap" style="max-width: 44%">{{ state.trip.destText }}</span>
      </div>
      <div class="hint">
        {{ state.trip.departTime ? `计划 ${state.trip.departTime} 出发` : '未设出发时间' }}
        · {{ state.ui.conservativeReturn ? '返程空驶计入' : '常规口径' }}
        · {{ state.settings.amapKey ? '高德路线' : '估算模式' }}
      </div>
    </template>

    <!-- 展开态 -->
    <template v-else>
      <div class="field">
        <label>出发地</label>
        <PlaceInput
          v-model="state.trip.originText"
          :place="state.trip.origin"
          placeholder="如 杭州 / 杭州东站"
          @update:place="state.trip.origin = $event; emit('changed')"
        />
      </div>
      <div class="field">
        <label>目的地</label>
        <PlaceInput
          v-model="state.trip.destText"
          :place="state.trip.dest"
          placeholder="如 南京 / 南京南站"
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
          <span>跨城返程空驶计入成本</span>
        </label>
      </div>

      <div class="hint">
        当前：{{ state.settings.amapKey ? '高德真实路线' : '估算模式（城市名/坐标 + 截图距离兜底）' }}。
        订单按「这一趟从起点走到终点」来算绕路；自由接单时就把这一趟当成你打算跑的线路。
      </div>
    </template>
  </div>
</template>
