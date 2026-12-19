<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { state, addOrder, updateOrder, removeOrder, evaluateAll, addRecordFromOrder, consumePendingImport } from '../store.js';
import TripCard from '../components/TripCard.vue';
import OrderCard from '../components/OrderCard.vue';
import OrderForm from '../components/OrderForm.vue';
import { parseOrderText } from '../core/parser.js';
import { recognizeOrderImage } from '../core/vision.js';
import { cleanImportUrl } from '../core/importUrl.js';

const pasteOpen = ref(false);
const pasteText = ref('');
const pasteError = ref('');
const formOpen = ref(false);
const formInitial = ref(null);
const editingId = ref(null);
const fileInput = ref(null);
const busyImage = ref(false);
const toast = ref('');
let toastTimer = null;

const sortedOrders = computed(() => {
  const score = (o) => (o.evaluation ? o.evaluation.hourly : -1e9);
  return [...state.orders].sort((a, b) => score(b) - score(a));
});

const tripReady = computed(
  () => String(state.trip.originText || '').trim() && String(state.trip.destText || '').trim(),
);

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
  toastTimer = setTimeout(() => (toast.value = ''), 2400);
}

function openManual() {
  editingId.value = null;
  formInitial.value = null;
  formOpen.value = true;
}

function openFromParsed(parsed, rawText) {
  editingId.value = null;
  formInitial.value = {
    platform: parsed.platform || 'didi',
    originText: parsed.origin || '',
    destText: parsed.dest || '',
    departTime: parsed.departTime || '',
    departEnd: parsed.departEnd || '',
    passengers: parsed.passengers || 1,
    seatType: parsed.seatType || '',
    price: parsed.price ?? '',
    highwayFee: parsed.highwayFee ?? '',
    highwayBy: parsed.highwayBy || 'passenger',
    note: parsed.note || '',
    rawText: rawText || '',
  };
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
  if (editingId.value) {
    updateOrder(editingId.value, fields);
    flash('已更新并重新评估');
  } else {
    addOrder(fields);
  }
  formOpen.value = false;
}

function onEdit(order) {
  editingId.value = order.id;
  formInitial.value = {
    platform: order.platform,
    originText: order.originText,
    destText: order.destText,
    departTime: order.departTime,
    departEnd: order.departEnd || '',
    passengers: order.passengers,
    seatType: order.seatType || '',
    price: order.price,
    highwayFee: order.highwayFee,
    highwayBy: order.highwayBy,
    note: order.note,
    rawText: order.rawText,
  };
  formOpen.value = true;
}

function onRemove(order) {
  if (confirm('删除这笔订单？')) removeOrder(order.id);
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
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  busyImage.value = true;
  try {
    const parsed = await recognizeOrderImage(file, state.settings.vision);
    openFromParsed(parsed, '[截图识别]');
  } catch (err) {
    flash(err?.message || '截图识别失败');
  } finally {
    busyImage.value = false;
  }
}
</script>

<template>
  <TripCard @changed="scheduleEvaluateAll" />

  <div v-if="toast" class="notice info">{{ toast }}</div>

  <div class="card tight">
    <div class="quick-add">
      <button class="btn soft" @click="openPaste">📋 粘贴订单</button>
      <button class="btn soft" :disabled="busyImage" @click="pickImage">
        {{ busyImage ? '识别中…' : '📷 截图识别' }}
      </button>
      <button class="btn" @click="openManual">✏️ 手动录入</button>
    </div>
    <input ref="fileInput" type="file" accept="image/*" hidden @change="onFile" />
    <div class="hint" style="margin-top: 8px">
      截图识别：手机上也可以在相册/输入法里长按“提取文字”，复制后点左边「粘贴订单文本」。
    </div>
  </div>

  <section class="col">
    <div class="card-title" style="padding: 0 2px">
      <h2>候选订单（{{ state.orders.length }}）</h2>
      <button class="btn sm ghost" :disabled="!state.orders.length" @click="evaluateAll()">↻ 重算全部</button>
    </div>

    <div v-if="!state.orders.length" class="card empty">
      还没有订单。<br />把乘客发的订单文案粘贴进来，或者手动录入。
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
    />
  </section>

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
    :title="editingId ? '编辑订单' : '录入订单'"
    @save="onSave"
    @close="formOpen = false"
  />
</template>
