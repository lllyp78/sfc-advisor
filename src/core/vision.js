// 可选的视觉大模型识图：上传单张/多张订单截图 → 提取全部订单字段（OpenAI 兼容的 chat/completions 接口）
import { parseOrderText } from './parser.js';

const PROMPT = `顺风车截图解析器。提取图中**所有可见订单**，只输出**单行紧凑JSON**（无换行无空格无markdown），省去空值/默认值。
格式：{"t":["常用路线起点","终点"],"o":[{...}]}（无顶部路线则省去t）。
每单字段严格来自同一卡片，不跨单拼凑：
- p:平台(didi/dida/hello/gaode，看不出省略)
- a:起点, b:终点(截断省略号可保留前缀)
- d:日期("tm"明天/次日；今天省略)
- s:出发开始HH:mm, e:出发结束HH:mm(单时间省略e)
- n:人数(1人省略)
- st:拼座("s"愿拼/"e"独享)
- pr:车费数字(元，取总价非平台奖；被按钮遮挡填可见数字并加"pu":1)
- hf:高速费数字(无金额省略)
- hb:高速费谁出("d"不出高速费或车主出/"n"可协商/"s"平摊；乘客出或未提省略)
- pd:1(有"已支付"或"立即同行"才填，否则省略)
- bn:平台奖数字(无省略)
- pk:起点旁距离km, dk:终点旁距离km, ok:订单里程km(无省略)
- nt:其他简短备注如"请勿抽烟"(无省略，勿重复上面字段)`;

/** 清理列表截图被截断的省略号和末尾未闭合括号（方便高德解析和展示） */
export function cleanAddressText(s) {
  let t = String(s || '').trim();
  if (!t) return '';
  // 去掉末尾省略号
  t = t.replace(/(?:\.{2,}|…+)\s*$/, '').trim();
  // 如果末尾有未闭合的左括号（如 "中国农业银行(德安"），截掉未闭合部分
  const lastOpen = Math.max(t.lastIndexOf('('), t.lastIndexOf('（'));
  const lastClose = Math.max(t.lastIndexOf(')'), t.lastIndexOf('）'));
  if (lastOpen > lastClose && lastOpen > 2) {
    t = t.slice(0, lastOpen).trim();
  }
  return t.replace(/[-–—·\s]+$/, '').trim();
}

/** 浏览器端缩放压缩图片（最长边压到 maxSide，JPEG 0.8），大幅减少上传体积与视觉 token */
async function fileToDataUrl(file, maxSide = 1280, quality = 0.8) {
  const rawUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('图片读取失败'));
    fr.readAsDataURL(file);
  });
  if (typeof document === 'undefined' || typeof Image === 'undefined') return rawUrl;
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = rawUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return rawUrl;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawUrl;
    ctx.drawImage(img, 0, 0, tw, th);
    const compressed = canvas.toDataURL('image/jpeg', quality);
    return compressed.length < rawUrl.length ? compressed : rawUrl;
  } catch {
    return rawUrl;
  }
}

/** 从模型回复文本里抠出 JSON 对象或数组 */
export function extractJson(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/```json|```/gi, '').trim();
  // 优先匹配最外层 {...} 或 [...]
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let start = -1;
  let end = -1;
  if (firstArr >= 0 && (firstObj < 0 || firstArr < firstObj)) {
    start = firstArr;
    end = cleaned.lastIndexOf(']');
  } else if (firstObj >= 0) {
    start = firstObj;
    end = cleaned.lastIndexOf('}');
  }
  if (start < 0 || end <= start) return null;
  const slice = cleaned.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    try {
      return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}

/** "H:mm" / "HH:mm" → "HH:mm"；非法返回 '' */
function normHm(v) {
  const m = String(v || '').match(/(\d{1,2})[:：](\d{1,2})/);
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function posNumOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** 把短字段名展开成标准字段（同时兼容旧版完整字段名） */
function expandShortOrder(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const hbMap = { d: 'driver', p: 'passenger', n: 'negotiable', s: 'split' };
  const stMap = { s: 'share', e: 'exclusive' };
  const hbRaw = obj.highwayBy ?? obj.hb;
  const stRaw = obj.seatType ?? obj.st;
  return {
    platform: obj.platform ?? obj.p,
    origin: obj.origin ?? obj.a,
    dest: obj.dest ?? obj.b,
    departDay: obj.departDay ?? (obj.d === 'tm' || obj.d === 'tomorrow' || /明天|次日/.test(String(obj.d || '')) ? 'tomorrow' : undefined),
    departTime: obj.departTime ?? obj.s,
    departEnd: obj.departEnd ?? obj.e,
    passengers: obj.passengers ?? obj.n,
    seatType: stMap[stRaw] || stRaw,
    price: obj.price ?? obj.pr,
    priceUncertain: obj.priceUncertain ?? (obj.pu === 1 || obj.pu === true ? true : undefined),
    highwayFee: obj.highwayFee ?? obj.hf,
    highwayBy: hbMap[hbRaw] || hbRaw,
    paid: obj.paid ?? (obj.pd === 1 || obj.pd === true ? true : undefined),
    bonus: obj.bonus ?? obj.bn,
    pickupKm: obj.pickupKm ?? obj.pk,
    dropoffKm: obj.dropoffKm ?? obj.dk,
    orderKm: obj.orderKm ?? obj.ok,
    matchPct: obj.matchPct ?? obj.mp,
    note: obj.note ?? obj.nt,
  };
}

/** 把模型返回的字段规整成与 parseOrderText 相同结构 */
export function normalizeVisionResult(rawObj) {
  const out = {
    platform: null, origin: '', dest: '', departTime: '', departEnd: '', passengers: null,
    seatType: null, price: null, highwayFee: null, highwayBy: null, note: '',
  };
  if (!rawObj || typeof rawObj !== 'object') return out;
  const obj = expandShortOrder(rawObj);
  const p = String(obj.platform || '').toLowerCase();
  if (['didi', 'dida', 'hello', 'gaode', 'other'].includes(p)) out.platform = p;
  else {
    const guess = parseOrderText(String(obj.platform || ''));
    out.platform = guess.platform;
  }
  out.origin = cleanAddressText(obj.origin);
  out.dest = cleanAddressText(obj.dest);
  // departTime 可能是单时间，也可能被模型写成 "16:35-16:50" → 拆成 departTime + departEnd
  const dtRaw = String(obj.departTime || '');
  const range = dtRaw.match(/(\d{1,2}[:：]\d{1,2})\s*[-–—~～至到]\s*(\d{1,2}[:：]\d{1,2})/);
  if (range) {
    out.departTime = normHm(range[1]);
    out.departEnd = normHm(range[2]);
  } else {
    out.departTime = normHm(dtRaw);
    out.departEnd = normHm(obj.departEnd);
  }
  const pax = Number(obj.passengers);
  if (Number.isFinite(pax) && pax >= 1 && pax <= 6) out.passengers = Math.round(pax);
  const st = String(obj.seatType || '').toLowerCase();
  if (['share', 'exclusive'].includes(st)) out.seatType = st;
  else if (/独享/.test(String(obj.seatType || ''))) out.seatType = 'exclusive';
  else if (/愿拼|拼座|拼车/.test(String(obj.seatType || ''))) out.seatType = 'share';
  const price = Number(obj.price);
  if (Number.isFinite(price) && price >= 0) out.price = price;
  const hw = Number(obj.highwayFee);
  if (Number.isFinite(hw) && hw >= 0) out.highwayFee = hw;
  const by = String(obj.highwayBy || '').toLowerCase();
  if (['passenger', 'driver', 'split', 'negotiable'].includes(by)) out.highwayBy = by;
  out.note = String(obj.note || '').trim().slice(0, 80);

  // 兜底纠偏：模型若把"不出高速费"写进 note 却误标成 passenger，自动纠正为 driver
  if ((!out.highwayBy || out.highwayBy === 'passenger') && /不出高速费|不承担高速费/.test(out.note)) {
    out.highwayBy = 'driver';
  }

  // 扩展字段：仅在源数据包含时附带，保持基础结构兼容
  if (obj.departDay === 'tomorrow') out.departDay = 'tomorrow';
  if (typeof obj.paid === 'boolean') out.paid = obj.paid;
  else if (/已支付|立即同行/.test(out.note)) out.paid = true;
  const bonus = posNumOrNull(obj.bonus);
  if (bonus !== null && bonus > 0) out.bonus = bonus;
  const pickupKm = posNumOrNull(obj.pickupKm);
  if (pickupKm !== null) out.pickupKm = pickupKm;
  const dropoffKm = posNumOrNull(obj.dropoffKm);
  if (dropoffKm !== null) out.dropoffKm = dropoffKm;
  const orderKm = posNumOrNull(obj.orderKm);
  if (orderKm !== null) out.orderKm = orderKm;
  const matchPct = posNumOrNull(obj.matchPct);
  if (matchPct !== null && matchPct <= 100) out.matchPct = Math.round(matchPct);
  if (obj.priceUncertain === true) out.priceUncertain = true;

  return out;
}

/** 把批量/单笔返回统一规整为 { trip, orders } */
export function normalizeVisionBatch(raw) {
  if (!raw || typeof raw !== 'object') return { trip: null, orders: [] };
  let trip = null;
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (Array.isArray(raw.orders) || Array.isArray(raw.o)) {
    list = raw.orders || raw.o;
    if (Array.isArray(raw.t) && raw.t.length >= 2) {
      const o = cleanAddressText(raw.t[0]);
      const d = cleanAddressText(raw.t[1]);
      if (o || d) trip = { origin: o, dest: d };
    } else if (raw.trip && typeof raw.trip === 'object') {
      const o = cleanAddressText(raw.trip.origin);
      const d = cleanAddressText(raw.trip.dest);
      if (o || d) trip = { origin: o, dest: d };
    }
  } else {
    list = [raw];
  }
  const orders = list
    .map((item) => normalizeVisionResult(item))
    .filter((o) => o.origin || o.dest || o.price !== null);
  return { trip, orders };
}

/** 多张列表截图去重：同一“起点前缀 + 终点前缀 + 出发时间”合并，优先保留价格完整的一条 */
export function dedupeOrders(orders) {
  const map = new Map();
  const normKey = (o) => {
    const a = String(o.origin || '').replace(/[·\s]/g, '').slice(0, 12);
    const b = String(o.dest || '').replace(/[·\s]/g, '').slice(0, 12);
    return `${a}|${b}|${o.departTime || ''}`;
  };
  for (const o of orders || []) {
    const k = normKey(o);
    const prev = map.get(k);
    if (!prev) {
      map.set(k, o);
    } else if (prev.priceUncertain && !o.priceUncertain) {
      map.set(k, o);
    }
  }
  return [...map.values()];
}

async function callVisionApi(dataUrl, config) {
  if (!config?.endpoint || !config?.apiKey || !config?.model) {
    throw new Error('请先在设置页填写视觉模型 API 地址、Key 和模型名');
  }
  const res = await fetch(config.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: PROMPT },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`视觉模型调用失败 (${res.status})：${body.slice(0, 120)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map((c) => c.text || '').join('') : content;
  const obj = extractJson(text);
  if (!obj) throw new Error('模型返回的内容无法解析为订单 JSON');
  return obj;
}

/** 识别单张截图（返回全部订单 + 可选行程） */
export async function recognizeOrderImageBatch(file, config) {
  const dataUrl = await fileToDataUrl(file);
  const obj = await callVisionApi(dataUrl, config);
  return normalizeVisionBatch(obj);
}

/**
 * 兼容单笔调用：识别单张截图并返回第一笔订单。
 */
export async function recognizeOrderImage(file, config) {
  const batch = await recognizeOrderImageBatch(file, config);
  if (!batch.orders.length) throw new Error('未在截图中识别到订单');
  return batch.orders[0];
}

/**
 * 并行识别多张截图（控制并发，避免打爆接口/限流），合并去重后返回 { trip, orders, errors }。
 */
export async function recognizeOrderImages(files, config, { concurrency = 5, onProgress } = {}) {
  const list = Array.from(files || []);
  const total = list.length;
  if (!total) return { trip: null, orders: [], errors: [] };
  if (!config?.endpoint || !config?.apiKey || !config?.model) {
    throw new Error('请先在设置页填写视觉模型 API 地址、Key 和模型名');
  }
  const results = new Array(total);
  const errors = [];
  let nextIdx = 0;
  let done = 0;
  let ordersFound = 0;

  async function worker() {
    while (nextIdx < total) {
      const i = nextIdx++;
      try {
        const res = await recognizeOrderImageBatch(list[i], config);
        results[i] = res;
        ordersFound += res.orders.length;
      } catch (e) {
        errors.push(`第 ${i + 1} 张：${e?.message || e}`);
      } finally {
        done += 1;
        if (onProgress) onProgress({ done, total, ordersFound });
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
  await Promise.all(workers);

  let trip = null;
  const allOrders = [];
  for (const r of results) {
    if (!r) continue;
    if (!trip && r.trip && (r.trip.origin || r.trip.dest)) trip = r.trip;
    allOrders.push(...r.orders);
  }
  return { trip, orders: dedupeOrders(allOrders), errors };
}
