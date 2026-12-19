<script setup>
import { state } from './store.js';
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
</script>

<template>
  <div class="app">
    <header class="topbar">
      <h1>顺风车参谋</h1>
      <span class="mode" :class="{ estimate: !state.settings.amapKey }">
        {{ state.settings.amapKey ? '高德路线' : '估算模式' }}
      </span>
    </header>

    <main class="content">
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
