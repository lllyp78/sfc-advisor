<script setup>
import { state } from '../store.js';
import PlaceInput from './PlaceInput.vue';

const emit = defineEmits(['changed']);
</script>

<template>
  <div class="card col">
    <div class="card-title">
      <h2>这一趟的计划行程</h2>
      <span class="sub">评估基准</span>
    </div>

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
      当前：{{ state.settings.amapKey ? '高德真实路线' : '估算模式（城市名/坐标 + 直线距离×系数）' }}。
      订单按「这一趟从起点走到终点」来算绕路；自由接单时就把这一趟当成你打算跑的线路。
    </div>
  </div>
</template>
