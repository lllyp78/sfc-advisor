<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import {
  state,
  addOrder,
  addOrders,
  updateOrder,
  removeOrder,
  clearOrders,
  findDuplicateOrder,
  toggleOrderLock,
  evaluateAll,
  addRecordFromOrder,
  consumePendingImport,
} from '../store.js';
import TripCard from '../components/TripCard.vue';
import OrderCard from '../components/OrderCard.vue';
import OrderForm from '../components/OrderForm.vue';
import { parseOrderText } from '../core/parser.js';
import { recognizeOrderImages } from '../core/vision.js';
import { cleanImportUrl } from '../core/importUrl.js';
import { PLATFORM_MAP } from '../core/defaults.js';
import { yuan } from '../format.js';

const pasteOpen = ref(false);
const pasteText = ref('');
const pasteError = ref('');
const formOpen = ref(false);
const formInitial = ref(null);
const editingId = ref(null);
const fileInput = ref(null);
const busyImage = ref(false);
const imgProgress = ref({ done: 0, total: 0, ordersFound: 0 });
const toast = ref('');
let toastTimer = null;

// 批量识图确认清单
const batchOpen = ref(false);
const batchItems = ref([]); // [{ checked, data }]
const batchTrip = ref(null); // { origin, dest } | null
const batchSyncTrip = ref(false);
const batchEditIdx = ref(-1);

const sortedOrders = computed(() => {
  const score = (o) => (o.evaluation ? o.evaluation.hourly : -1e9);
  return [...state.orders].sort((a, b) => score(b) - score(a));
});

const tripReady = computed(() =>
  state.trip.mode === 'free'
    ? Boolean(String(state.trip.originText || '').trim())
    : Boolean(String(state.trip.originText || '').trim() && String(state.trip.destText || '').trim()),
);

const batchCheckedCount = computed(() => batchItems.value.filter((x) => x.checked).length);

let evalTimer = null;
function scheduleEvaluateAll() {
  clearTimeout(evalTimer);
  evalTimer = setTimeout(() => evaluateAll(), 500);
}
onMounted(() => {
  evaluateAll();
  // 地址栏带进来的订单文本（系统分享 / 快捷指令 / 自动化工具）：自动解析并弹出录入表单
  const imported = consumePendingImport();
  if (imported) {
    openFromParsed(parseOrderText(imported), imported);
    cleanImportUrl();
  }
});
onBeforeUnmount(() => clearTimeout(evalTimer));

function defaultPlat(p) {
  if (p && p !== 'other') return p;
  return state.settings.defaultPlatform || 'didi';
}

function toOrderFields(parsed, rawText) {
  return {
    platform: defaultPlat(parsed.platform),
    originText: parsed.origin || '',
    destText: parsed.dest || '',
    departDay: parsed.departDay === 'tomorrow' ? 'tomorrow' : 'today',
    departTime: parsed.departTime || '',
    departEnd: parsed.departEnd || '',
    passengers: parsed.passengers || 1,
    seatType: parsed.seatType || '',
    price: parsed.price ?? '',
    highwayFee: parsed.highwayFee ?? '',
    highwayBy: parsed.highwayBy || 'passenger',
    paid: !!parsed.paid,
    bonus: Number(parsed.bonus) || 0,
    pickupKm: parsed.pickupKm ?? null,
    dropoffKm: parsed.dropoffKm ?? null,
    orderKm: parsed.orderKm ?? null,
    matchPct: parsed.matchPct ?? null,
    priceUncertain: !!parsed.priceUncertain,
    note: parsed.note || '',
    rawText: rawText || '',
  };
}

function openPaste() {
  pasteError.value = '';
  pasteText.value = '';
  pasteOpen.value = true;
}

/** 一键读剪贴板：平台里复制订单文案后点这里，直接解析并弹表单（需 HTTPS / localhost） */
async function readClipboard() {
  pasteError.value = '';
  try {
    if (!navigator.clipboard?.readText) {
      throw new Error('当前环境不支持读剪贴板（需要 HTTPS 打开或添加到主屏幕）');
    }
    const text = await navigator.clipboard.readText();
    if (!text || !text.trim()) {
      pasteError.value = '剪贴板是空的：先去平台里复制订单文案';
      return;
    }
    pasteText.value = text;
    doParsePaste();
  } catch (e) {
    pasteError.value = '读取失败：' + (e?.message || e) + '。可以在下面手动粘贴。';
  }
}

function flash(msg) {
  toast.value = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ''), 2800);
}

function openManual() {
  editingId.value = null;
  batchEditIdx.value = -1;
  formInitial.value = { platform: state.settings.defaultPlatform || 'didi' };
  formOpen.value = true;
}

function openFromParsed(parsed, rawText) {
  editingId.value = null;
  batchEditIdx.value = -1;
  formInitial.value = toOrderFields(parsed, rawText);
  formOpen.value = true;
}

function doParsePaste() {
  const raw = pasteText.value.trim();
  if (!raw) return;
  const parsed = parseOrderText(raw);
  pasteOpen.value = false;
  pasteText.value = '';
  openFromParsed(parsed, raw);
}

function onSave(fields) {
  if (batchEditIdx.value >= 0) {
    const item = batchItems.value[batchEditIdx.value];
    if (item) {
      item.data = { ...item.data, ...fields, priceUncertain: false };
      item.checked = true;
    }
    batchEditIdx.value = -1;
    formOpen.value = false;
    return;
  }
  if (editingId.value) {
    updateOrder(editingId.value, fields);
    flash('已更新并重新评估');
  } else {
    const dup = findDuplicateOrder(fields);
    if (dup && !confirm(`已有相似订单（${dup.originText} → ${dup.destText}，¥${dup.price}），仍要重复录入吗？`)) {
      return;
    }
    addOrder(fields);
  }
  formOpen.value = false;
}

function onEdit(order) {
  editingId.value = order.id;
  batchEditIdx.value = -1;
  formInitial.value = {
    platform: order.platform,
    originText: order.originText,
    destText: order.destText,
    departDay: order.departDay || 'today',
    departTime: order.departTime,
    departEnd: order.departEnd || '',
    passengers: order.passengers,
    seatType: order.seatType || '',
    status: order.status || 'candidate',
    price: order.price,
    highwayFee: order.highwayFee,
    highwayBy: order.highwayBy,
    paid: !!order.paid,
    bonus: Number(order.bonus) || 0,
    pickupKm: order.pickupKm ?? null,
    dropoffKm: order.dropoffKm ?? null,
    orderKm: order.orderKm ?? null,
    matchPct: order.matchPct ?? null,
    priceUncertain: !!order.priceUncertain,
    note: order.note,
    rawText: order.rawText,
  };
  formOpen.value = true;
}

function onRemove(order) {
  if (confirm('删除这笔订单？')) removeOrder(order.id);
}

function onClearAll() {
  if (!state.orders.length) return;
  if (confirm(`清空全部 ${state.orders.length} 笔候选订单？（流水记录和设置保留）`)) {
    clearOrders();
    flash('已清空候选订单');
  }
}

function onRecord(order) {
  addRecordFromOrder(order);
  flash('已记入流水 → 到「记录」页看，跑完改成“已完成”并填实际值');
}

function pickImage() {
  const v = state.settings.vision;
  if (!v?.endpoint || !v?.apiKey || !v?.model) {
    flash('还没配视觉模型：去「设置」页填接口；或手机相册长按“提取文字”后粘贴');
    return;
  }
  fileInput.value?.click();
}

async function onFile(e) {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;
  busyImage.value = true;
  imgProgress.value = { done: 0, total: files.length, ordersFound: 0 };
  try {
    const { trip, orders, errors } = await recognizeOrderImages(files, state.settings.vision, {
      concurrency: 5,
      onProgress: (p) => {
        imgProgress.value = p;
      },
    });
    if (!orders.length) {
      flash(errors[0] || '未在截图中识别到订单');
      return;
    }
    // 只有 1 张图且只识出 1 单（单笔详情页）→ 直接弹原表单快速确认
    if (files.length === 1 && orders.length === 1 && !trip) {
      openFromParsed(orders[0], '[截图识别]');
      return;
    }
    // 多单 / 多图 → 进轻量批量确认清单（已在列表里的重复单默认取消勾选并标「已存在」）
    batchItems.value = orders.map((o) => {
      const data = toOrderFields(o, '[截图识别]');
      const exists = !!findDuplicateOrder(data);
      return { checked: !exists, exists, data };
    });
    batchTrip.value = trip && (trip.origin || trip.dest) ? trip : null;
    batchSyncTrip.value = !!(batchTrip.value && (!state.trip.originText || !state.trip.destText));
    batchOpen.value = true;
    if (errors.length) {
      flash(`部分图片失败（${errors.length}/${files.length}）：${errors[0]}`);
    }
  } catch (err) {
    flash(err?.message || '截图识别失败');
  } finally {
    busyImage.value = false;
  }
}

function editBatchItem(idx) {
  const item = batchItems.value[idx];
  if (!item) return;
  editingId.value = null;
  batchEditIdx.value = idx;
  formInitial.value = { ...item.data };
  formOpen.value = true;
}

function confirmBatchImport() {
  if (batchSyncTrip.value && batchTrip.value) {
    if (batchTrip.value.origin) {
      state.trip.originText = batchTrip.value.origin;
      state.trip.origin = null;
    }
    if (batchTrip.value.dest) {
      state.trip.destText = batchTrip.value.dest;
      state.trip.dest = null;
    }
  }
  const toAdd = batchItems.value
    .filter((x) => x.checked && x.data.originText && x.data.destText)
    .map((x) => ({
      ...x.data,
      price: Number(x.data.price) || 0,
      highwayFee: Number(x.data.highwayFee) || 0,
      passengers: Math.min(4, Math.max(1, Number(x.data.passengers) || 1)),
    }));
  if (toAdd.length) {
    addOrders(toAdd);
    flash(`已导入 ${toAdd.length} 笔订单并开始评估`);
  }
  batchOpen.value = false;
  batchItems.value = [];
  batchTrip.value = null;
}

function toggleAllBatch(val) {
  for (const item of batchItems.value) item.checked = val;
}

function platOf(key) {
  return PLATFORM_MAP[key] || PLATFORM_MAP.other;
}

function goCombine() {
  state.ui.activeTab = 'combine';
}
</script>

<template>
  <TripCard @changed="scheduleEvaluateAll" />

  <div v-if="toast" class="notice info">{{ toast }}</div>

  <div class="card tight">
    <div class="quick-add">
      <button class="btn soft" @click="openPaste">📋 粘贴订单</button>
      <button class="btn soft" :disabled="busyImage" @click="pickImage">
        {{ busyImage ? `识别中 ${imgProgress.done}/${imgProgress.total}…` : '📷 批量识图' }}
      </button>
      <button class="btn" @click="openManual">✏️ 手动录入</button>
    </div>
    <input ref="fileInput" type="file" accept="image/*" multiple hidden @change="onFile" />
    <div v-if="busyImage" style="margin-top: 8px">
      <div class="progress">
        <i :style="{ width: (imgProgress.total ? Math.max(12, Math.round((imgProgress.done / imgProgress.total) * 100)) : 20) + '%' }"></i>
      </div>
      <div class="hint" style="text-align: center; margin-top: 4px">
        正在并行识别 {{ imgProgress.total }} 张截图（已完成 {{ imgProgress.done }}/{{ imgProgress.total }}，已提 {{ imgProgress.ordersFound }} 单）…
      </div>
    </div>
    <div v-else class="hint" style="margin-top: 8px">
      支持一次选多张列表截图，自动提取全部可见订单并去重；也可以在相册长按“提取文字”后点左边粘贴。
    </div>
  </div>

  <section class="col">
    <div class="card-title" style="padding: 0 2px">
      <h2>候选订单（{{ state.orders.length }}）</h2>
      <div class="row" style="gap: 4px">
        <button v-if="state.orders.length >= 2" class="btn sm soft" @click="goCombine">🧩 去凑单</button>
        <button class="btn sm ghost" :disabled="!state.orders.length" @click="evaluateAll()">↻ 重算</button>
        <button v-if="state.orders.length" class="btn sm ghost" style="color: var(--bad)" @click="onClearAll">清空</button>
      </div>
    </div>

    <div v-if="!state.orders.length" class="card empty">
      还没有订单。<br />点「📷 批量识图」一次选多张列表截图，或粘贴订单文案。
    </div>

    <div v-else-if="!tripReady" class="notice">
      先填好上方「计划行程」的出发地和目的地，订单才能算绕路和收益。
    </div>

    <OrderCard
      v-for="o in sortedOrders"
      :key="o.id"
      :order="o"
      @edit="onEdit(o)"
      @remove="onRemove(o)"
      @record="onRecord(o)"
      @toggle-lock="toggleOrderLock(o.id)"
    />
  </section>

  <!-- 批量识图确认清单 -->
  <div v-if="batchOpen" class="modal-backdrop" @click.self="batchOpen = false">
    <div class="modal">
      <div class="modal-head">
        <h3>识图结果确认（{{ batchItems.length }} 单）</h3>
        <button class="btn ghost" @click="batchOpen = false">✕</button>
      </div>

      <label v-if="batchTrip" class="notice info row" style="gap: 8px; cursor: pointer">
        <input type="checkbox" v-model="batchSyncTrip" />
        <span>同步截图路线为当前行程：<b>{{ batchTrip.origin || '—' }} → {{ batchTrip.dest || '—' }}</b></span>
      </label>

      <div class="row-between">
        <div class="row" style="gap: 6px">
          <button class="btn sm" @click="toggleAllBatch(true)">全选</button>
          <button class="btn sm ghost" @click="toggleAllBatch(false)">全不选</button>
        </div>
        <span class="hint">已选 {{ batchCheckedCount }} / {{ batchItems.length }} · 点单项可微调</span>
      </div>

      <div class="col" style="gap: 6px; max-height: 52vh; overflow-y: auto">
        <div
          v-for="(item, idx) in batchItems"
          :key="idx"
          class="row"
          style="gap: 8px; padding: 9px 10px; border-radius: 10px; background: var(--card-2); align-items: flex-start"
        >
          <input type="checkbox" v-model="item.checked" style="margin-top: 4px" />
          <div class="grow col" style="gap: 3px; min-width: 0" @click="editBatchItem(idx)">
            <div class="row-wrap" style="gap: 4px">
              <span class="plat" style="font-size: 12px">
                <span class="dot" :style="{ background: platOf(item.data.platform).color }">{{ platOf(item.data.platform).short }}</span>
              </span>
              <span v-if="item.exists" class="pill plain">已存在</span>
              <span v-if="item.data.departDay === 'tomorrow'" class="pill fair">明天</span>
              <span v-if="item.data.departTime" class="pill plain">{{ item.data.departTime }}{{ item.data.departEnd ? '-' + item.data.departEnd : '' }}</span>
              <span v-if="item.data.seatType === 'exclusive'" class="pill bad">独享</span>
              <span v-if="item.data.paid" class="pill good">已支付</span>
              <span v-if="item.data.highwayBy === 'driver'" class="pill bad">不出高速费</span>
              <span v-else-if="item.data.highwayBy === 'split'" class="pill fair">高速平摊</span>
              <span v-if="item.data.priceUncertain" class="pill fair">⚠️ 价格被挡</span>
              <span class="grow"></span>
              <span class="strong mono" :style="item.data.priceUncertain ? 'color: var(--fair)' : ''">
                ¥{{ item.data.price !== '' && item.data.price !== null ? yuan(item.data.price) : '?' }}
              </span>
            </div>
            <div style="font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
              {{ item.data.originText || '未识别起点' }} → {{ item.data.destText || '未识别终点' }}
            </div>
            <div class="tiny muted">
              {{ item.data.passengers }}人
              <template v-if="item.data.pickupKm != null"> · 接驾 {{ item.data.pickupKm }}km</template>
              <template v-if="item.data.dropoffKm != null"> · 终点偏离 {{ item.data.dropoffKm }}km</template>
              <template v-if="item.data.bonus"> · 含奖 ¥{{ item.data.bonus }}</template>
            </div>
          </div>
          <button class="btn sm ghost" @click="editBatchItem(idx)">改</button>
        </div>
      </div>

      <div class="modal-foot">
        <button class="btn" @click="batchOpen = false">取消</button>
        <button class="btn primary" :disabled="!batchCheckedCount" @click="confirmBatchImport">
          导入已选（{{ batchCheckedCount }} 单）
        </button>
      </div>
    </div>
  </div>

  <!-- 粘贴文本弹层 -->
  <div v-if="pasteOpen" class="modal-backdrop" @click.self="pasteOpen = false">
    <div class="modal">
      <div class="modal-head">
        <h3>粘贴订单文本</h3>
        <button class="btn ghost" @click="pasteOpen = false">✕</button>
      </div>
      <button class="btn soft block" @click="readClipboard">📋 从剪贴板读取（一键解析）</button>
      <div v-if="pasteError" class="notice err">{{ pasteError }}</div>
      <textarea
        class="textarea"
        v-model="pasteText"
        placeholder="把订单分享文案粘到这里，例如：&#10;【滴滴顺风车】乘客1人 今天18:30 从杭州东站到南京南站 愿意支付128元&#10;或：嘀嗒 2位 8:05 苏州园区 → 上海虹桥 ¥95.5"
      ></textarea>
      <div class="hint">
        解析后会自动填进表单，你再核对/修改一下再保存。安卓装到主屏后，也可以在平台里点「分享订单」→ 选「顺风车参谋」直接进来。
      </div>
      <div class="modal-foot">
        <button class="btn" @click="pasteOpen = false">取消</button>
        <button class="btn primary" :disabled="!pasteText.trim()" @click="doParsePaste">解析并填表</button>
      </div>
    </div>
  </div>

  <OrderForm
    v-if="formOpen"
    :initial="formInitial"
    :title="batchEditIdx >= 0 ? '修改识图订单' : editingId ? '编辑订单' : '录入订单'"
    @save="onSave"
    @close="formOpen = false; batchEditIdx = -1"
  />
</template>
