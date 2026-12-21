// 全局状态 + 本地持久化 + 评估/凑单/记录的业务动作
import { reactive, watch, toRaw } from 'vue';
import { mergeSettings } from './core/defaults.js';
import { createRouter } from './core/routing.js';
import { estimateDurationMin } from './core/geo.js';
import { evaluateOrder, platformFee, round2 } from './core/pricing.js';
import { planCombos } from './core/planner.js';
import { extractImportText, extractSetupHash, cleanSetupHash } from './core/importUrl.js';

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
    departDay: 'today', // 'today' 今天 / 'tomorrow' 明天
    departTime: '',
    departEnd: '', // 出发时间段结束（"今天16:35-16:50" 的 16:50）；空 = 单时间点
    passengers: 1,
    seatType: '', // 'share' 愿拼（可拼座） / 'exclusive' 独享（独占整趟，不能和其他单拼） / '' 未指定
    status: 'candidate', // 'candidate' 候选 / 'locked' 已接锁定 / 'ignored' 暂不参与
    price: 0,
    highwayFee: 0,
    highwayBy: 'passenger', // passenger 乘客出 / split 平摊 / driver 车主出 / negotiable 可协商（按乘客承担、不计成本）
    paid: false, // 截图识别：是否已支付 / 立即同行
    bonus: 0, // 截图识别：含平台奖金额（元）
    pickupKm: null, // 截图识别：起点旁标注距离（km），估算模式下作绕路兜底
    dropoffKm: null, // 截图识别：终点旁标注距离（km），估算模式下作绕路兜底
    orderKm: null, // 截图识别：平台标注订单里程（km）
    matchPct: null, // 截图识别：顺路度（%）
    priceUncertain: false, // 截图识别：价格被悬浮按钮遮挡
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
    orderId: '', // 关联的候选订单 ID（用于防重复记账）
    comboGroupId: '', // 同一趟拼单组合的分组 ID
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
    mode: 'route', // 'route' 顺路/回家（有固定终点） / 'free' 出门挣钱（不限终点）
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
  savedRoutes: Array.isArray(saved?.savedRoutes) ? saved.savedRoutes : [],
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
export const pendingSetup = { msg: '' };
if (typeof location !== 'undefined') {
  const setup = extractSetupHash(location.hash);
  if (setup) {
    if (setup.v && typeof setup.v === 'object') {
      state.settings.vision = {
        endpoint: String(setup.v.endpoint || state.settings.vision.endpoint || ''),
        apiKey: String(setup.v.apiKey || state.settings.vision.apiKey || ''),
        model: String(setup.v.model || state.settings.vision.model || ''),
      };
    }
    if (typeof setup.useWorkerAmap === 'boolean') state.settings.useWorkerAmap = setup.useWorkerAmap;
    if (typeof setup.amapKey === 'string' && setup.amapKey) state.settings.amapKey = setup.amapKey;
    if (typeof setup.homeAddress === 'string' && setup.homeAddress) state.settings.homeAddress = setup.homeAddress;
    if (Number.isFinite(Number(setup.costPerKm)) && Number(setup.costPerKm) >= 0) state.settings.costPerKm = Number(setup.costPerKm);
    if (Number.isFinite(Number(setup.minHourly)) && Number(setup.minHourly) >= 0) state.settings.minHourly = Number(setup.minHourly);
    if (typeof setup.defaultPlatform === 'string' && setup.defaultPlatform) state.settings.defaultPlatform = setup.defaultPlatform;
    if (typeof setup.largeText === 'boolean') state.settings.largeText = setup.largeText;
    pendingSetup.msg = '✅ 专属配置已自动写入手机，现在可以直接上传订单截图使用了！';
    cleanSetupHash();
  }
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

export function consumeSetupNotice() {
  const m = pendingSetup.msg;
  pendingSetup.msg = '';
  return m;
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
  const key = [s.amapKey, s.useWorkerAmap, s.vision?.endpoint, s.vision?.apiKey, s.routeFactor].join('|');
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
    const isFree = state.trip.mode === 'free';
    // 行程还没填好：先不算，等行程填好后统一重算
    if (!String(state.trip.originText || '').trim() || (!isFree && !String(state.trip.destText || '').trim())) {
      order.evaluation = null;
      return;
    }
    const tO = await ensureResolved(state.trip, 'originText', 'origin');
    if (!tO.ok) throw new Error('行程起点：' + tO.error);
    if (!isFree) {
      const tD = await ensureResolved(state.trip, 'destText', 'dest');
      if (!tD.ok) throw new Error('行程终点：' + tD.error);
    }
    const oO = await ensureResolved(order, 'originText', 'origin');
    if (!oO.ok) throw new Error('订单起点：' + oO.error);
    const oD = await ensureResolved(order, 'destText', 'dest');
    if (!oD.ok) throw new Error('订单终点：' + oD.error);
    const router = getRouter();
    let base;
    let pickup;
    let ride;
    let dropoff;
    if (isFree) {
      [pickup, ride] = await Promise.all([
        router.route(state.trip.origin, order.origin),
        router.route(order.origin, order.dest),
      ]);
      // 自由挣钱模式：无固定终点，基准里程按单程估算（供空返口径扣返程电费与时长），不计绕路
      base = { distanceKm: ride.distanceKm + pickup.distanceKm, durationMin: ride.durationMin + pickup.durationMin, source: ride.source };
      dropoff = { distanceKm: 0, durationMin: 0, source: ride.source };
    } else {
      [base, pickup, ride, dropoff] = await Promise.all([
        router.route(state.trip.origin, state.trip.dest),
        router.route(state.trip.origin, order.origin),
        router.route(order.origin, order.dest),
        router.route(order.dest, state.trip.dest),
      ]);
    }
    // 估算模式下同城坍缩为 0km 时，用截图里平台给出的接驾/偏离/订单距离做兜底，避免绕路全显示 0km
    if (router.mode === 'estimate') {
      if (pickup.distanceKm === 0 && Number(order.pickupKm) > 0) {
        const d = Number(order.pickupKm);
        pickup = { distanceKm: d, durationMin: Math.round(estimateDurationMin(d)), source: 'screenshot' };
      }
      if (dropoff.distanceKm === 0 && Number(order.dropoffKm) > 0) {
        const d = Number(order.dropoffKm);
        dropoff = { distanceKm: d, durationMin: Math.round(estimateDurationMin(d)), source: 'screenshot' };
      }
      if (ride.distanceKm === 0 && Number(order.orderKm) > 0) {
        const d = Number(order.orderKm);
        ride = { distanceKm: d, durationMin: Math.round(estimateDurationMin(d)), source: 'screenshot' };
      }
    }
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

export function findDuplicateOrder(fields, ignoreId = null) {
  const norm = (s) => String(s || '').replace(/[·\s]/g, '').slice(0, 12);
  const o1 = norm(fields?.originText ?? fields?.origin);
  const d1 = norm(fields?.destText ?? fields?.dest);
  const t1 = String(fields?.departTime || '');
  const day1 = fields?.departDay || 'today';
  const p1 = Number(fields?.price) || 0;
  if (!o1 || !d1) return null;
  return (
    state.orders.find((o) => {
      if (ignoreId && o.id === ignoreId) return false;
      return (
        norm(o.originText) === o1 &&
        norm(o.destText) === d1 &&
        (o.departTime || '') === t1 &&
        (o.departDay || 'today') === day1 &&
        Math.abs((Number(o.price) || 0) - p1) < 0.01
      );
    }) || null
  );
}

export function setOrderStatus(id, status) {
  const order = state.orders.find((o) => o.id === id);
  if (!order) return;
  order.status = ['candidate', 'locked', 'ignored'].includes(status) ? status : 'candidate';
}

export function toggleOrderLock(id) {
  const order = state.orders.find((o) => o.id === id);
  if (!order) return;
  order.status = order.status === 'locked' ? 'candidate' : 'locked';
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

export function addOrders(list) {
  const created = [];
  // 逆序插入，保持与截图中从上到下的顺序一致
  for (let i = list.length - 1; i >= 0; i--) {
    created.unshift(addOrder(list[i]));
  }
  return created;
}

export function clearOrders() {
  state.orders.splice(0, state.orders.length);
}

// ---------- 常用路线 ----------
export function saveCurrentRoute(name) {
  const o = String(state.trip.originText || '').trim();
  const d = String(state.trip.destText || '').trim();
  if (!o || !d) return null;
  const label = String(name || '').trim() || `${o.slice(0, 8)} → ${d.slice(0, 8)}`;
  const existing = state.savedRoutes.find((r) => r.originText === o && r.destText === d);
  if (existing) {
    existing.name = label;
    existing.departTime = state.trip.departTime || '';
    return existing;
  }
  const route = { id: uid('rt'), name: label, originText: o, destText: d, departTime: state.trip.departTime || '' };
  state.savedRoutes.unshift(route);
  if (state.savedRoutes.length > 10) state.savedRoutes.splice(10);
  return route;
}

export function applySavedRoute(route) {
  if (!route) return;
  state.trip.originText = route.originText;
  state.trip.destText = route.destText;
  state.trip.origin = null;
  state.trip.dest = null;
  if (route.departTime) state.trip.departTime = route.departTime;
  evaluateAll();
}

export function removeSavedRoute(id) {
  const i = state.savedRoutes.findIndex((r) => r.id === id);
  if (i >= 0) state.savedRoutes.splice(i, 1);
}

export function evaluateAll() {
  return Promise.all(state.orders.map((o) => evaluateOrderItem(o)));
}

// ---------- 凑单（多单决策求解） ----------
/**
 * 求解凑单方案：候选订单最多 30 单（UI 限制），约束来自 state.settings。
 * 点编号约定（与 planner.js 一致）：0=行程起点，1=行程终点；第 i 笔订单：上车点=2+2i，下车点=3+2i
 * @param {Array} selectedOrders 已勾选的订单（reactive 对象），下标即订单编号
 * @param {function} [onProgress] ({ phase:'matrix', done, total }) => void
 * @returns {Promise<{plans: Array, excluded: Array<{idx:number, reason:string}>, stats: object}>}
 */
export async function solveCombos(selectedOrders, onProgress) {
  const isFree = state.trip.mode === 'free';
  const tO = await ensureResolved(state.trip, 'originText', 'origin');
  if (!tO.ok) throw new Error('行程起点：' + tO.error);
  if (!isFree) {
    const tD = await ensureResolved(state.trip, 'destText', 'dest');
    if (!tD.ok) throw new Error('行程终点：' + tD.error);
  }

  // 单笔地址解析失败不阻塞整批：跳过异常单并收集原因
  const validOrders = [];
  const skipped = [];
  for (const o of selectedOrders) {
    const a = await ensureResolved(o, 'originText', 'origin');
    if (!a.ok) {
      skipped.push({ order: o, reason: `起点未识别：${a.error}` });
      continue;
    }
    const b = await ensureResolved(o, 'destText', 'dest');
    if (!b.ok) {
      skipped.push({ order: o, reason: `终点未识别：${b.error}` });
      continue;
    }
    validOrders.push(o);
  }
  if (!validOrders.length) {
    return {
      plans: [],
      excluded: [],
      warnings: skipped.length ? [`全部 ${skipped.length} 笔订单地址均未识别，无法求解`] : [],
      lockedBase: null,
      stats: { candidates: 0, feasible: 0, mode: 'exact', objective: state.settings.objective || 'net' },
      validOrders: [],
      skipped,
    };
  }

  const resolved = validOrders.map((o) => ({
    passengers: Number(o.passengers) || 1,
    price: Number(o.price) || 0,
    platform: o.platform,
    highwayFee: Number(o.highwayFee) || 0,
    highwayBy: o.highwayBy,
    departDay: o.departDay || 'today',
    departTime: o.departTime,
    departEnd: o.departEnd || '',
    seatType: o.seatType || '',
    status: o.status || 'candidate',
    locked: o.status === 'locked',
  }));

  // 点表：0=行程起点，1=行程终点（自由模式用起点占位），订单 i：上车点 2+2i、下车点 3+2i
  const pts = [state.trip.origin, isFree ? state.trip.origin : state.trip.dest];
  for (const o of validOrders) pts.push(o.origin, o.dest);

  const router = getRouter();
  const matrix = await router.buildMatrix(pts, (done, total) => {
    if (onProgress) onProgress({ phase: 'matrix', done, total });
  });
  // 估算模式下同城坍缩为 0km 时，用截图里的接驾/送达偏离距离兜底
  if (router.mode === 'estimate') {
    validOrders.forEach((o, i) => {
      const pIdx = 2 + 2 * i;
      const dIdx = 3 + 2 * i;
      if (matrix[0][pIdx]?.distanceKm === 0 && Number(o.pickupKm) > 0) {
        const d = Number(o.pickupKm);
        matrix[0][pIdx] = { distanceKm: d, durationMin: Math.round(estimateDurationMin(d)), source: 'screenshot' };
      }
      if (matrix[dIdx][1]?.distanceKm === 0 && Number(o.dropoffKm) > 0) {
        const d = Number(o.dropoffKm);
        matrix[dIdx][1] = { distanceKm: d, durationMin: Math.round(estimateDurationMin(d)), source: 'screenshot' };
      }
    });
  }
  const getLeg = (a, b) => {
    const leg = matrix[a] && matrix[a][b];
    if (!leg) throw new Error(`路线数据缺失：${a}→${b}`);
    return leg;
  };

  const res = planCombos({
    trip: state.trip,
    orders: resolved,
    getLeg,
    settings: state.settings,
    options: { conservativeReturn: state.ui.conservativeReturn, freeMode: isFree, maxResults: 8 },
  });
  if (onProgress) onProgress({ phase: 'done', done: 1, total: 1 });
  return { ...res, validOrders, skipped };
}

// ---------- 流水记录 ----------
export function recalcRecord(rec) {
  rec.netIncome = round2(
    (Number(rec.price) || 0) - (Number(rec.fee) || 0) - (Number(rec.highwaySelf) || 0) - (Number(rec.elecCost) || 0),
  );
  return rec.netIncome;
}

export function isOrderRecorded(orderId) {
  if (!orderId) return false;
  return state.records.some((r) => r.orderId === orderId && r.status !== 'cancelled');
}

export function addRecordFromOrder(order) {
  const ev = order.evaluation;
  const rec = reactive({
    ...blankRecord(),
    id: uid('r'),
    orderId: order.id || '',
    createdAt: Date.now(),
    platform: order.platform,
    originText: order.originText,
    destText: order.destText,
    departTime: order.departTime,
    passengers: order.passengers,
    price: Number(order.price) || 0,
    fee: ev ? ev.fee : platformFee(order, state.settings),
    highwaySelf: ev ? ev.highwaySelf : 0,
    elecCost: ev ? round2(ev.elecFull + (ev.returnCost || 0)) : 0,
    distanceKm: ev ? ev.totalKm : 0,
    durationMin: ev ? ev.totalTimeMin : 0,
    emptyKm: ev ? ev.returnKm || 0 : 0,
    status: 'planned',
    note: order.note || '',
  });
  recalcRecord(rec);
  state.records.unshift(rec);
  return rec;
}

/**
 * 组合方案一键记账：按各订单平台分记收入与服务费，共享的电费/高速费/里程/时长按单均摊（首单补余数），自动跳过已记账订单。
 */
export function addRecordsFromCombo(combo, ordersSnap) {
  if (!combo || !Array.isArray(combo.orderIdxs) || !combo.orderIdxs.length) {
    return { added: [], skipped: 0 };
  }
  const groupId = uid('cg');
  const totalOrders = combo.orderIdxs.length;
  const totalElec = round2((Number(combo.elecFull) || 0) + (Number(combo.returnCost) || 0));
  const totalHw = round2(Number(combo.hwSelf) || 0);
  const totalKm = round2(Number(combo.totalKm) || 0);
  const totalMin = Math.round(Number(combo.totalTimeMin) || 0);
  const totalEmptyKm = round2(Number(combo.returnKm) || 0);

  const added = [];
  let skipped = 0;
  let elecUsed = 0;
  let hwUsed = 0;
  let kmUsed = 0;
  let minUsed = 0;
  let emptyUsed = 0;

  combo.orderIdxs.forEach((idx, pos) => {
    const o = ordersSnap[idx];
    if (!o) return;
    const isLast = pos === totalOrders - 1;
    const elecPart = isLast ? round2(totalElec - elecUsed) : round2(totalElec / totalOrders);
    const hwPart = isLast ? round2(totalHw - hwUsed) : round2(totalHw / totalOrders);
    const kmPart = isLast ? round2(totalKm - kmUsed) : round2(totalKm / totalOrders);
    const minPart = isLast ? Math.max(0, totalMin - minUsed) : Math.round(totalMin / totalOrders);
    const emptyPart = isLast ? round2(totalEmptyKm - emptyUsed) : round2(totalEmptyKm / totalOrders);
    elecUsed = round2(elecUsed + elecPart);
    hwUsed = round2(hwUsed + hwPart);
    kmUsed = round2(kmUsed + kmPart);
    minUsed += minPart;
    emptyUsed = round2(emptyUsed + emptyPart);

    if (o.id && isOrderRecorded(o.id)) {
      skipped += 1;
      return;
    }
    const rec = reactive({
      ...blankRecord(),
      id: uid('r'),
      orderId: o.id || '',
      comboGroupId: groupId,
      createdAt: Date.now(),
      platform: o.platform || 'other',
      originText: o.originText || '',
      destText: o.destText || '',
      departTime: o.departTime || '',
      passengers: Number(o.passengers) || 1,
      price: Number(o.price) || 0,
      fee: platformFee(o, state.settings),
      highwaySelf: hwPart,
      elecCost: elecPart,
      distanceKm: kmPart,
      durationMin: minPart,
      emptyKm: emptyPart,
      status: 'planned',
      note: totalOrders > 1 ? `拼单组合（共${totalOrders}单）` : '',
    });
    recalcRecord(rec);
    state.records.unshift(rec);
    added.push(rec);
  });

  return { added, skipped };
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
      savedRoutes: toRaw(state.savedRoutes),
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
  if (Array.isArray(data.savedRoutes)) {
    state.savedRoutes.splice(0, state.savedRoutes.length, ...data.savedRoutes);
  }
  state.orders.splice(0, state.orders.length, ...(data.orders || []).map((o) => reactive({ ...blankOrder(), ...o, evaluating: false })));
  state.records.splice(0, state.records.length, ...(data.records || []).map((r) => reactive({ ...blankRecord(), ...r })));
}

export function clearAllData() {
  state.orders.splice(0, state.orders.length);
  state.records.splice(0, state.records.length);
}
