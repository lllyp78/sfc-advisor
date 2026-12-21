<script setup>
import { ref, computed } from 'vue';
import { state, consumeSetupNotice } from './store.js';
import { isAmapEnabled } from './core/routing.js';
import EvaluateView from './views/EvaluateView.vue';
import CombineView from './views/CombineView.vue';
import RecordsView from './views/RecordsView.vue';
import SettingsView from './views/SettingsView.vue';

const tabs = [
  { key: 'evaluate', label: '评估', ico: '🎯' },
  { key: 'combine', label: '凑单', ico: '🧩' },
  { key: 'records', label: '记录', ico: '📒' },
  { key: 'settings', label: '设置', ico: '⚙️' },
];

const amapOn = computed(() => isAmapEnabled(state.settings));
const setupMsg = ref(consumeSetupNotice());
</script>

<template>
  <div class="app" :class="{ 'large-text': state.settings.largeText }">
    <header class="topbar">
      <div>
        <h1>顺风车参谋</h1>
        <div class="tiny muted" style="margin-top: -2px">帮你算清楚，这趟车值不值得跑</div>
      </div>
      <span class="mode" :class="{ estimate: !amapOn }">
        {{ amapOn ? '高德路线' : '估算模式' }}
      </span>
    </header>

    <main class="content">
      <div v-if="setupMsg" class="notice info row-between" style="gap: 8px">
        <span>{{ setupMsg }}</span>
        <button class="btn sm ghost" @click="setupMsg = ''">知道了</button>
      </div>
      <EvaluateView v-if="state.ui.activeTab === 'evaluate'" />
      <CombineView v-else-if="state.ui.activeTab === 'combine'" />
      <RecordsView v-else-if="state.ui.activeTab === 'records'" />
      <SettingsView v-else />
    </main>

    <nav class="tabbar">
      <button
        v-for="t in tabs"
        :key="t.key"
        class="tab"
        :class="{ active: state.ui.activeTab === t.key }"
        @click="state.ui.activeTab = t.key"
      >
        <span class="ico">{{ t.ico }}</span>
        <span>{{ t.label }}</span>
      </button>
    </nav>
  </div>
</template>
