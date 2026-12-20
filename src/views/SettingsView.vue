<script setup>
import { ref } from 'vue';
import { state, exportData, importData, clearAllData, evaluateAll, resolvePlaceText } from '../store.js';
import { PLATFORMS } from '../core/defaults.js';

const msg = ref('');
const fileInput = ref(null);
const testing = ref(false);
let msgTimer = null;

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

  <div class="card col">
    <div class="card-title"><h2>计费参数</h2></div>
    <div class="row">
      <div class="field">
        <label>每公里电费（元）</label>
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
      <span class="mode" :class="{ estimate: !state.settings.amapKey }">{{ state.settings.amapKey ? '高德模式' : '估算模式' }}</span>
    </div>
    <div class="field">
      <label>高德 Web 服务 Key</label>
      <input class="input" type="text" v-model.trim="state.settings.amapKey" placeholder="留空则用估算模式" autocomplete="off" />
    </div>
    <div class="row">
      <button class="btn sm" :disabled="testing" @click="testRoute">{{ testing ? '测试中…' : '测试地点解析' }}</button>
      <span class="hint grow">高德开放平台 → 应用管理 → 添加 Key，服务平台选「Web服务」（不是 JS API）。详见 README。</span>
    </div>
    <div class="hint">填好高德 key 后：任意具体地址都能识别，路线用真实驾车里程/时长（个人认证每月 15 万次免费额度内）。</div>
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
    <div class="hint">
      不填也能用：手机相册/输入法长按“提取文字”，复制后到评估页点「粘贴订单文本」。
      注意：浏览器直接调用接口需要该服务允许跨域（CORS）；Key 只存在你手机本地。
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

  <div class="hint" style="text-align: center; padding: 0 10px 8px">
    顺风车参谋 v0.1 · 只做算账、凑单、记账的辅助决策，不自动抢单、不调用平台接口。<br />
    顺风车按各地规定每日接单次数有限，请合规接单。
  </div>
</template>
