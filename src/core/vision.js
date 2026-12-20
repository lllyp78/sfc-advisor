// 可选的视觉大模型识图：上传单张/多张订单截图 → 提取全部订单字段（OpenAI 兼容的 chat/completions 接口）
import { parseOrderText } from './parser.js';

const PROMPT = `你是顺风车订单截图解析器。请从图片中提取**所有可见订单**，只输出一个 JSON 对象，不要输出任何其他文字。
输出格式：
{
  "trip": { "origin": "", "dest": "" },
  "orders": [ { ... }, { ... } ]
}
规则：
- 如果截图是订单列表页（如 2~4 笔订单），把从上到下**每一笔订单**都放进 orders 数组；如果是单笔详情页，orders 放 1 个元素。
- 每一笔订单的所有字段必须严格来自同一张卡片，不要跨单拼凑。
- 如果截图顶部有常用路线/计划行程（如"广深 全天出发 大学城南地铁站C口 → 宝安电子城"），把起点/终点填进 trip.origin / trip.dest；没有则留空字符串。
- platform 只有在截图里明确出现平台名称或 logo 时才填；看不出来就填 other，不要猜。
- 地址末尾如果被截断带省略号（"..."或"…"），直接保留前面能看清的部分即可。
orders 每项字段：
- platform: 平台：didi(滴滴) / dida(嘀嗒) / hello(哈啰) / gaode(高德) / other(看不出或不是以上平台)
- origin: 出发地（尽量完整，如"广州市·番禺区广州雅居乐花园"）
- dest: 目的地
- departTime: 出发时间段开始时间，格式 HH:mm（24小时制；"今天16:35-16:50"取 16:35；没有则空字符串）
- departEnd: 出发时间段结束时间，格式 HH:mm（"今天16:35-16:50"取 16:50；只有单个时间则空字符串）
- passengers: 乘客人数（整数；"1人愿拼"=1，"2人独享"=2；没有则 1）
- seatType: 拼座类型：share(愿拼/拼座) / exclusive(独享) / 看不出来则空字符串
- price: 乘客支付总价（数字，元；"含平台奖50元"和"93.5元"取 93.5；如果价格数字被悬浮按钮遮挡看不全，填能看到的数字并把 priceUncertain 设为 true）
- priceUncertain: 布尔值，价格数字被遮挡/截断时填 true，完整清晰填 false
- highwayFee: 高速费金额（数字，元；只写标签没写金额就填 0）
- highwayBy: 高速费谁出：写"不出高速费"/"不承担高速费"/明确写车主或司机承担 → driver；写"承担全部高速费"/乘客承担 → passenger；写"可以协商高速费" → negotiable；写"平摊/均摊" → split；没提到高速费 → passenger
- paid: 布尔值，卡片上出现"已支付"或"立即同行"填 true，否则 false
- bonus: 平台奖励金额（数字，元；如"含平台奖50元"填 50；没有填 0）
- pickupKm: 起点旁边标注的距离（数字，km，如起点后写"6.4km"填 6.4；没有填 null）
- dropoffKm: 终点旁边标注的距离（数字，km，如终点后写"5.6km"填 5.6；没有填 null）
- orderKm: "订单里程xx.xkm"里的数字（km；没有填 null）
- matchPct: "xx%顺路"里的数字（如 95；没有填 null）
- note: 其他有用信息（如"请勿抽烟""可协商出发时间""可带宠物"等，简短；不要重复上面已提取的字段）`;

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

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('图片读取失败'));
    fr.readAsDataURL(file);
  });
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

/** 把模型返回的字段规整成与 parseOrderText 相同结构 */
export function normalizeVisionResult(obj) {
  const out = {
    platform: null, origin: '', dest: '', departTime: '', departEnd: '', passengers: null,
    seatType: null, price: null, highwayFee: null, highwayBy: null, note: '',
  };
  if (!obj || typeof obj !== 'object') return out;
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
  } else if (Array.isArray(raw.orders)) {
    list = raw.orders;
    if (raw.trip && typeof raw.trip === 'object') {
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
export async function recognizeOrderImages(files, config, { concurrency = 3, onProgress } = {}) {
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
