<script setup>
import { ref, computed } from 'vue';
import { state, exportData, importData, clearAllData, evaluateAll, resolvePlaceText } from '../store.js';
import { PLATFORMS } from '../core/defaults.js';
import { isAmapEnabled } from '../core/routing.js';
import { encodeSetupHash } from '../core/importUrl.js';

const msg = ref('');
const fileInput = ref(null);
const testing = ref(false);
const advancedOpen = ref(false);
let msgTimer = null;

const amapOn = computed(() => isAmapEnabled(state.settings));

const vehicleTypes = [
  { key: 'ev', label: '纯电车', costLabel: '充满一次电（元）', rangeLabel: '满电能跑（公里）' },
  { key: 'gas', label: '燃油车', costLabel: '加满一箱油（元）', rangeLabel: '满油能跑（公里）' },
  { key: 'hybrid', label: '混动车', costLabel: '满油满电（元）', rangeLabel: '综合能跑（公里）' },
];
const curVehicle = computed(() => vehicleTypes.find((v) => v.key === state.settings.vehicleType) || vehicleTypes[0]);

function recalcCostPerKm() {
  const c = Number(state.settings.chargeCost);
  const r = Number(state.settings.chargeRangeKm);
  if (Number.isFinite(c) && Number.isFinite(r) && c >= 0 && r > 0) {
    state.settings.costPerKm = Math.round((c / r) * 100) / 100;
  }
}

function selectVehicle(key) {
  state.settings.vehicleType = key;
  if (key === 'ev') {
    state.settings.chargeCost = 50;
    state.settings.chargeRangeKm = 400;
  } else if (key === 'gas') {
    state.settings.chargeCost = 350;
    state.settings.chargeRangeKm = 550;
  } else {
    state.settings.chargeCost = 200;
    state.settings.chargeRangeKm = 600;
  }
  recalcCostPerKm();
}

async function copySetupLink() {
  const payload = {
    v: state.settings.vision,
    useWorkerAmap: !!state.settings.useWorkerAmap,
    amapKey: state.settings.useWorkerAmap ? '' : state.settings.amapKey,
    homeAddress: state.settings.homeAddress || '',
    costPerKm: state.settings.costPerKm,
    minHourly: state.settings.minHourly,
    defaultPlatform: state.settings.defaultPlatform,
    largeText: !!state.settings.largeText,
  };
  const base = typeof location !== 'undefined' ? location.origin + location.pathname : 'https://lllyp78.github.io/sfc-advisor/';
  const url = base + encodeSetupHash(payload);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      flash('已复制一键配置链接：发给家人或自己手机，点开即自动配好（含识图口令，勿外传）');
      return;
    }
  } catch {
    /* 退回 prompt */
  }
  prompt('复制下面链接发到手机点开即可自动配置（含口令，勿外传）：', url);
}

function flash(text) {
  msg.value = text;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => (msg.value = ''), 3000);
}

function download() {
  const blob = new Blob([exportData()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  a.href = url;
  a.download = `顺风车参谋备份-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  flash('已导出备份文件（在手机“下载”目录里）');
}

function pickImport() {
  fileInput.value?.click();
}

async function onImport(e) {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  try {
    const text = await f.text();
    importData(text);
    evaluateAll();
    flash('导入成功：设置、行程、订单、流水已恢复');
  } catch (err) {
    flash(err?.message || '导入失败');
  }
}

function doClear() {
  if (confirm('清空所有订单和流水记录？（设置保留）')) {
    clearAllData();
    flash('已清空订单与流水记录');
  }
}

async function testRoute() {
  const text = state.trip.originText || '杭州';
  testing.value = true;
  try {
    const p = await resolvePlaceText(text);
    if (p?.resolved) {
      flash(`解析成功：${text} → ${p.source === 'amap' ? p.matched : p.matched + '（估算）'} (${p.lng.toFixed(2)}, ${p.lat.toFixed(2)})`);
    } else {
      flash(`解析失败：${p?.error || '未知原因'}`);
    }
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <div v-if="msg" class="notice info">{{ msg }}</div>

  <!-- 常用设置（面向普通司机，大白话） -->
  <div class="card col">
    <div class="card-title">
      <h2>常用设置</h2>
      <span class="sub">填这几项就能用</span>
    </div>

    <label class="row-between" style="cursor: pointer; padding: 4px 0">
      <span>
        <b>大字简洁模式</b>
        <span class="hint" style="display: block">字更大、按钮更好点，适合开车间隙一眼看清</span>
      </span>
      <input type="checkbox" v-model="state.settings.largeText" style="width: 20px; height: 20px" />
    </label>

    <div class="divider"></div>

    <div class="field">
      <label>家庭地址（用于「🏠 一键接单回家」）</label>
      <input class="input" type="text" v-model.trim="state.settings.homeAddress" placeholder="如 深圳市宝安区XX小区 / 广州大学城" />
    </div>

    <div class="field">
      <span class="field-label">你的车是什么类型？</span>
      <div class="seg">
        <button
          v-for="v in vehicleTypes"
          :key="v.key"
          class="seg-btn"
          :class="{ active: state.settings.vehicleType === v.key }"
          @click="selectVehicle(v.key)"
        >
          {{ v.label }}
        </button>
      </div>
    </div>

    <div class="row">
      <div class="field">
        <label>{{ curVehicle.costLabel }}</label>
        <input class="input" type="number" inputmode="decimal" min="0" step="10" v-model.number="state.settings.chargeCost" @input="recalcCostPerKm" />
      </div>
      <div class="field">
        <label>{{ curVehicle.rangeLabel }}</label>
        <input class="input" type="number" inputmode="numeric" min="1" step="50" v-model.number="state.settings.chargeRangeKm" @input="recalcCostPerKm" />
      </div>
    </div>
    <div class="hint">
      自动折算每公里能耗成本：<b>¥{{ state.settings.costPerKm }} / 公里</b>（也可以在下方高级参数里微调）
    </div>

    <div class="field">
      <label>每小时至少想赚多少钱？（元/小时）</label>
      <input class="input" type="number" inputmode="numeric" step="5" min="0" v-model.number="state.settings.minHourly" />
    </div>
  </div>

  <!-- 高级参数与接口配置（默认折叠） -->
  <div class="card col">
    <div class="card-title" style="cursor: pointer" @click="advancedOpen = !advancedOpen">
      <h2>🔧 高级参数与接口配置</h2>
      <span class="sub">{{ advancedOpen ? '收起 ▲' : '展开 ▼' }}</span>
    </div>
    <div v-if="!advancedOpen" class="hint" style="cursor: pointer" @click="advancedOpen = true">
      座位数 {{ state.settings.seats }} · 最大绕路 {{ state.settings.maxDetourKm }}km · {{ amapOn ? '高德精确路线已开启' : '估算模式' }} · 一键配置链接 / 备份
    </div>
  </div>

  <template v-if="advancedOpen">
  <div class="card col">
    <div class="card-title"><h2>详细计费与约束参数</h2></div>
    <div class="row">
      <div class="field">
        <label>每公里电费/油费（元）</label>
        <input class="input" type="number" inputmode="decimal" step="0.01" min="0" v-model.number="state.settings.costPerKm" />
      </div>
      <div class="field">
        <label>目标时薪（元/小时）</label>
        <input class="input" type="number" inputmode="numeric" step="1" min="0" v-model.number="state.settings.minHourly" />
      </div>
    </div>
    <div class="row">
      <div class="field">
        <label>最大绕路（公里）</label>
        <input class="input" type="number" inputmode="decimal" step="1" min="0" v-model.number="state.settings.maxDetourKm" />
      </div>
      <div class="field">
        <label>可拼座位数（乘客）</label>
        <input class="input" type="number" inputmode="numeric" step="1" min="1" max="4" v-model.number="state.settings.seats" />
      </div>
    </div>
    <div class="row">
      <div class="field">
        <label>时间窗宽容（分钟）</label>
        <input class="input" type="number" inputmode="numeric" step="5" min="0" v-model.number="state.settings.timeWindowMin" />
      </div>
      <div class="field">
        <label>载客等待上限（分，0=不限）</label>
        <input class="input" type="number" inputmode="numeric" step="5" min="0" v-model.number="state.settings.maxOnboardWaitMin" />
      </div>
    </div>
    <div class="row">
      <div class="field">
        <label>上下车缓冲（分，0=不限）</label>
        <input class="input" type="number" inputmode="numeric" step="1" min="0" max="15" v-model.number="state.settings.stopBufferMin" />
      </div>
      <div class="field">
        <label>乘客绕路倍率（0=不限）</label>
        <input class="input" type="number" inputmode="decimal" step="0.1" min="0" max="3" v-model.number="state.settings.maxPaxDetourRatio" />
      </div>
    </div>
    <div class="row">
      <div class="field">
        <label>默认高速费估算（元，0=不估）</label>
        <input class="input" type="number" inputmode="decimal" step="5" min="0" v-model.number="state.settings.defaultHighwayFee" />
      </div>
      <div class="field">
        <label>估算系数（直线→驾驶）</label>
        <input class="input" type="number" inputmode="decimal" step="0.05" min="1" max="2" v-model.number="state.settings.routeFactor" />
      </div>
    </div>
    <div class="row">
      <div class="field">
        <label>默认平台（识图兜底）</label>
        <select class="input" v-model="state.settings.defaultPlatform">
          <option v-for="p in PLATFORMS" :key="p.key" :value="p.key">{{ p.name }}</option>
        </select>
      </div>
    </div>
    <div class="hint">
      评估结论规则：净收益≤0 或 绕路超上限 → 不划算；时薪低于目标 或 晚到 → 可考虑；否则 值得抢。
      顺路净赚（增量）= 车费 − 服务费 − 绕路电费 − 高速自付；全程口径再按全部里程算电费。
    </div>
  </div>

  <div class="card col">
    <div class="card-title"><h2>平台服务费率（%）</h2><span class="sub">按实际结算校准</span></div>
    <div v-for="p in PLATFORMS" :key="p.key" class="row-between">
      <span class="plat">
        <span class="dot" :style="{ background: p.color }">{{ p.short }}</span>{{ p.name }}
      </span>
      <div class="input-group" style="width: 110px">
        <input class="input" type="number" inputmode="decimal" step="0.5" min="0" v-model.number="state.settings.platforms[p.key].feeRate" />
        <span class="unit">%</span>
      </div>
    </div>
    <div class="hint">默认都填了 10% 占位。跑几单后看平台实际扣了多少，改成你的真实比例（滴滴/嘀嗒/哈啰可能不同，长途短途也可能不同）。</div>
  </div>

  <div class="card col">
    <div class="card-title">
      <h2>高德路线（可选）</h2>
      <span class="mode" :class="{ estimate: !amapOn }">{{ amapOn ? '高德模式' : '估算模式' }}</span>
    </div>
    <label class="row" style="gap: 8px; font-size: 13.5px; cursor: pointer">
      <input type="checkbox" v-model="state.settings.useWorkerAmap" />
      <span>使用中转服务托管的高德路线（手机免填高德 Key，需 Worker 已配 AMAP_KEY）</span>
    </label>
    <div v-if="!state.settings.useWorkerAmap" class="field">
      <label>高德 Web 服务 Key</label>
      <input class="input" type="text" v-model.trim="state.settings.amapKey" placeholder="留空则用估算模式" autocomplete="off" />
    </div>
    <div class="row">
      <button class="btn sm" :disabled="testing" @click="testRoute">{{ testing ? '测试中…' : '测试地点解析' }}</button>
      <span class="hint grow">高德开放平台 → 应用管理 → 添加 Key，服务平台选「Web服务」（不是 JS API）。详见 README。</span>
    </div>
    <div class="hint">填好高德 key 或开启中转托管后：任意具体地址都能识别，路线用真实驾车里程/时长。</div>
  </div>

  <div class="card col">
    <div class="card-title"><h2>截图识图（视觉大模型，可选）</h2></div>
    <div class="field">
      <label>API 地址（OpenAI 兼容 chat/completions）</label>
      <input class="input" type="text" v-model.trim="state.settings.vision.endpoint" placeholder="如 https://api.siliconflow.cn/v1/chat/completions" autocomplete="off" />
    </div>
    <div class="row">
      <div class="field">
        <label>API Key</label>
        <input class="input" type="password" v-model.trim="state.settings.vision.apiKey" placeholder="sk-..." autocomplete="off" />
      </div>
      <div class="field">
        <label>模型名</label>
        <input class="input" type="text" v-model.trim="state.settings.vision.model" placeholder="如 Qwen/Qwen2.5-VL-72B-Instruct" autocomplete="off" />
      </div>
    </div>
    <button class="btn soft block" @click="copySetupLink">🔗 复制一键配置链接（发给家人点一下即用）</button>
    <div class="hint">
      配好上面的接口后点此按钮，把链接发到微信/另一台手机点开，就会自动把接口、家庭地址、车辆成本和大字模式全部配好（含口令，勿发陌生人）。
    </div>
  </div>

  <div class="card col">
    <div class="card-title"><h2>数据备份</h2></div>
    <div class="row-wrap">
      <button class="btn grow" @click="download">⬇ 导出备份</button>
      <button class="btn grow" @click="pickImport">⬆ 导入备份</button>
      <button class="btn danger grow" @click="doClear">清空订单与流水</button>
    </div>
    <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="onImport" />
    <div class="hint">
      数据只存在你手机浏览器本地（换手机、清浏览器数据会丢）。建议每周点一次「导出备份」存一份。
      本工具只处理你手动录入/粘贴的信息，不连接任何顺风车平台。
    </div>
  </div>
  </template>

  <div class="hint" style="text-align: center; padding: 0 10px 8px">
    顺风车参谋 v0.1 · 只做算账、凑单、记账的辅助决策，不自动抢单、不调用平台接口。<br />
    顺风车按各地规定每日接单次数有限，请合规接单。
  </div>
</template>
