// 全局状态 + 本地持久化 + 评估/凑单/记录的业务动作
import { reactive, watch, toRaw } from 'vue';
import { mergeSettings } from './core/defaults.js';
import { createRouter } from './core/routing.js';
import { evaluateOrder, platformFee, round2 } from './core/pricing.js';
import { optimizeCombos } from './core/optimizer.js';
import { extractImportText } from './core/importUrl.js';

const STORAGE_KEY = 'sfc-advisor-v1';
const hasStorage = typeof localStorage !== 'undefined';

function loadSaved() {
  if (!hasStorage) return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch (e) {
    console.warn('[顺风车参谋] 读取本地数据失败，已使用默认设置：', e);
    return null;
  }
}

export function uid(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function blankOrder() {
  return {
    id: uid('o'),
    platform: 'didi',
    originText: '',
    destText: '',
    origin: null,
    dest: null,
    departTime: '',
    passengers: 1,
    price: 0,
    highwayFee: 0,
    highwayBy: 'passenger', // passenger 乘客出 / split 平摊 / driver 车主出
    note: '',
    rawText: '',
    evaluation: null,
    error: '',
    evaluating: false,
    createdAt: Date.now(),
  };
}

export function blankRecord() {
  return {
    id: uid('r'),
    createdAt: Date.now(),
    platform: 'didi',
    originText: '',
    destText: '',
    departTime: '',
    passengers: 1,
    price: 0,
    fee: 0,
    highwaySelf: 0,
    elecCost: 0,
    distanceKm: 0,
    durationMin: 0,
    emptyKm: 0,
    netIncome: 0,
    status: 'planned', // planned 已接 / done 已完成 / cancelled 已取消
    note: '',
  };
}

const saved = loadSaved();
const savedTrip = saved && typeof saved.trip === 'object' && saved.trip ? saved.trip : {};
const savedUi = saved && typeof saved.ui === 'object' && saved.ui ? saved.ui : {};

export const state = reactive({
  settings: mergeSettings(saved?.settings),
  trip: {
    originText: '',
    destText: '',
    origin: null,
    dest: null,
    departTime: '',
    ...savedTrip,
  },
  orders: Array.isArray(saved?.orders)
    ? saved.orders.map((o) => reactive({ ...blankOrder(), ...o, evaluating: false }))
    : [],
  records: Array.isArray(saved?.records) ? saved.records.map((r) => reactive({ ...blankRecord(), ...r })) : [],
  ui: {
    conservativeReturn: false,
    activeTab: 'evaluate',
    ...savedUi,
  },
});

// ---------- 地址栏带参导入（?text=订单文案）----------
// 给「安卓系统分享目标（Web Share Target）」「iPhone 快捷指令」「安卓自动化工具」共用：
// 用户从平台 App 分享/复制出来的文字，经地址栏带进来，自动解析并打开录入表单。
export const pendingImport = { text: '' };
if (typeof location !== 'undefined') {
  const imported = extractImportText(location.search);
  if (imported) {
    pendingImport.text = imported;
    state.ui.activeTab = 'evaluate';
  }
}

/** 取走待导入的文本（只消费一次） */
export function consumePendingImport() {
  const t = pendingImport.text;
  pendingImport.text = '';
  return t;
}

// ---------- 持久化 ----------
let saveTimer = null;
export function persist() {
  if (!hasStorage) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('[顺风车参谋] 保存到本地失败（可能空间不足）：', e);
  }
}
if (hasStorage) {
  watch(
    state,
    () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(persist, 150);
    },
    { deep: true },
  );
  window.addEventListener('pagehide', persist);
}

// ---------- 路线服务 ----------
let routerCache = null;
let routerKey = '';
export function getRouter() {
  const s = state.settings;
  const key = [s.amapKey, s.routeFactor].join('|');
  if (!routerCache || routerKey !== key) {
    routerCache = createRouter(s);
    routerKey = key;
  }
  return routerCache;
}

/** 解析地点文本（估算：城市名/坐标；高德：任意地址） */
export async function resolvePlaceText(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  try {
    const p = await getRouter().geocode(t);
    if (!p) {
      return {
        text: t,
        resolved: false,
        error: '估算模式只识别城市名或坐标（如"杭州"、"120.15,30.27"）；配置高德 key 后可识别任意地址',
      };
    }
    return { text: t, resolved: true, lng: p.lng, lat: p.lat, matched: p.matched, source: p.source };
  } catch (e) {
    return { text: t, resolved: false, error: e?.message || '地址解析失败' };
  }
}

/** 确保 holder[placeKey] 与 holder[textKey] 同步并解析成功 */
export async function ensureResolved(holder, textKey, placeKey) {
  const text = String(holder[textKey] ?? '').trim();
  if (!text) return { ok: false, error: '未填地点' };
  const cur = holder[placeKey];
  if (cur && cur.resolved && cur.text === text) return { ok: true, place: cur };
  const p = await resolvePlaceText(text);
  holder[placeKey] = p;
  if (!p?.resolved) return { ok: false, error: p?.error || '地点未识别', place: p };
  return { ok: true, place: p };
}

// ---------- 订单 ----------
export async function evaluateOrderItem(order) {
  order.evaluating = true;
  order.error = '';
  try {
    // 行程还没填好：先不算，等行程填好后统一重算
    if (!String(state.trip.originText || '').trim() || !String(state.trip.destText || '').trim()) {
      order.evaluation = null;
      return;
    }
    const tO = await ensureResolved(state.trip, 'originText', 'origin');
    if (!tO.ok) throw new Error('行程起点：' + tO.error);
    const tD = await ensureResolved(state.trip, 'destText', 'dest');
    if (!tD.ok) throw new Error('行程终点：' + tD.error);
    const oO = await ensureResolved(order, 'originText', 'origin');
    if (!oO.ok) throw new Error('订单起点：' + oO.error);
    const oD = await ensureResolved(order, 'destText', 'dest');
    if (!oD.ok) throw new Error('订单终点：' + oD.error);
    const router = getRouter();
    const [base, pickup, ride, dropoff] = await Promise.all([
      router.route(state.trip.origin, state.trip.dest),
      router.route(state.trip.origin, order.origin),
      router.route(order.origin, order.dest),
      router.route(order.dest, state.trip.dest),
    ]);
    order.evaluation = evaluateOrder({
      order,
      trip: state.trip,
      legs: { base, pickup, ride, dropoff },
      settings: state.settings,
      conservativeReturn: state.ui.conservativeReturn,
    });
  } catch (e) {
    order.error = e?.message || String(e);
    order.evaluation = null;
  } finally {
    order.evaluating = false;
  }
}

export function addOrder(fields) {
  const order = reactive({
    ...blankOrder(),
    ...fields,
    id: uid('o'),
    createdAt: Date.now(),
    origin: null,
    dest: null,
    evaluation: null,
    error: '',
    evaluating: false,
  });
  state.orders.unshift(order);
  evaluateOrderItem(order);
  return order;
}

export function updateOrder(id, fields) {
  const order = state.orders.find((o) => o.id === id);
  if (!order) return;
  Object.assign(order, fields, { evaluation: null, error: '', origin: null, dest: null });
  evaluateOrderItem(order);
}

export function removeOrder(id) {
  const i = state.orders.findIndex((o) => o.id === id);
  if (i >= 0) state.orders.splice(i, 1);
}

export function evaluateAll() {
  return Promise.all(state.orders.map((o) => evaluateOrderItem(o)));
}

// ---------- 凑单 ----------
/**
 * @param {Array} selectedOrders 已勾选的订单（reactive 对象）
 * @param {function} [onProgress] (done, total) => void
 * @returns {Promise<Array>} optimizeCombos 的结果；orderIdxs 下标对应 selectedOrders
 */
export async function computeCombos(selectedOrders, onProgress) {
  const tO = await ensureResolved(state.trip, 'originText', 'origin');
  if (!tO.ok) throw new Error('行程起点：' + tO.error);
  const tD = await ensureResolved(state.trip, 'destText', 'dest');
  if (!tD.ok) throw new Error('行程终点：' + tD.error);
  for (const o of selectedOrders) {
    const a = await ensureResolved(o, 'originText', 'origin');
    if (!a.ok) throw new Error(`订单「${o.originText || '?'}→${o.destText || '?'}」起点：${a.error}`);
    const b = await ensureResolved(o, 'destText', 'dest');
    if (!b.ok) throw new Error(`订单「${o.originText || '?'}→${o.destText || '?'}」终点：${b.error}`);
  }
  const resolved = selectedOrders.map((o) => ({
    id: o.id,
    passengers: Number(o.passengers) || 1,
    price: Number(o.price) || 0,
    platform: o.platform,
    highwayFee: Number(o.highwayFee) || 0,
    highwayBy: o.highwayBy,
    departTime: o.departTime,
  }));

  // 点表：S 行程起点，E 行程终点，P{i} 第 i 单上车点，D{i} 第 i 单下车点
  const pointKeys = ['S', 'E'];
  const pts = { S: state.trip.origin, E: state.trip.dest };
  selectedOrders.forEach((o, i) => {
    pointKeys.push('P' + i, 'D' + i);
    pts['P' + i] = o.origin;
    pts['D' + i] = o.dest;
  });

  const router = getRouter();
  const legMap = new Map();
  const pairs = [];
  for (const a of pointKeys) for (const b of pointKeys) if (a !== b) pairs.push([a, b]);
  const total = pairs.length;
  let done = 0;
  const worker = async () => {
    while (pairs.length) {
      const [a, b] = pairs.shift();
      const leg = await router.route(pts[a], pts[b]);
      legMap.set(a + '>' + b, leg);
      done += 1;
      if (onProgress) onProgress(done, total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, total) }, () => worker()));

  const getLeg = (a, b) => {
    const leg = legMap.get(a + '>' + b);
    if (!leg) throw new Error(`路线数据缺失：${a}→${b}`);
    return leg;
  };

  return optimizeCombos({
    trip: state.trip,
    orders: resolved,
    getLeg,
    settings: state.settings,
    options: { conservativeReturn: state.ui.conservativeReturn, maxResults: 8 },
  });
}

// ---------- 流水记录 ----------
export function recalcRecord(rec) {
  rec.netIncome = round2(
    (Number(rec.price) || 0) - (Number(rec.fee) || 0) - (Number(rec.highwaySelf) || 0) - (Number(rec.elecCost) || 0),
  );
  return rec.netIncome;
}

export function addRecordFromOrder(order) {
  const ev = order.evaluation;
  const rec = reactive({
    ...blankRecord(),
    id: uid('r'),
    createdAt: Date.now(),
    platform: order.platform,
    originText: order.originText,
    destText: order.destText,
    departTime: order.departTime,
    passengers: order.passengers,
    price: Number(order.price) || 0,
    fee: ev ? ev.fee : platformFee(order, state.settings),
    highwaySelf: ev ? ev.highwaySelf : 0,
    elecCost: ev ? ev.elecFull : 0,
    distanceKm: ev ? ev.totalKm : 0,
    durationMin: ev ? ev.totalTimeMin : 0,
    emptyKm: 0,
    status: 'planned',
    note: order.note || '',
  });
  recalcRecord(rec);
  state.records.unshift(rec);
  return rec;
}

export function updateRecord(id, patch) {
  const rec = state.records.find((r) => r.id === id);
  if (!rec) return;
  Object.assign(rec, patch);
  recalcRecord(rec);
}

export function removeRecord(id) {
  const i = state.records.findIndex((r) => r.id === id);
  if (i >= 0) state.records.splice(i, 1);
}

// ---------- 备份 / 恢复 ----------
export function exportData() {
  return JSON.stringify(
    {
      app: 'sfc-advisor',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: toRaw(state.settings),
      trip: toRaw(state.trip),
      orders: toRaw(state.orders),
      records: toRaw(state.records),
    },
    null,
    2,
  );
}

export function importData(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error('文件不是合法的 JSON');
  }
  if (!data || data.app !== 'sfc-advisor') throw new Error('不是本工具导出的备份文件');
  state.settings = mergeSettings(data.settings);
  if (data.trip && typeof data.trip === 'object') {
    state.trip = { ...state.trip, ...data.trip };
  }
  state.orders.splice(0, state.orders.length, ...(data.orders || []).map((o) => reactive({ ...blankOrder(), ...o, evaluating: false })));
  state.records.splice(0, state.records.length, ...(data.records || []).map((r) => reactive({ ...blankRecord(), ...r })));
}

export function clearAllData() {
  state.orders.splice(0, state.orders.length);
  state.records.splice(0, state.records.length);
}
