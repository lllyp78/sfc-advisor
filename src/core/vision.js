// 可选的视觉大模型识图：上传订单截图 → 提取订单字段（OpenAI 兼容的 chat/completions 接口）
import { parseOrderText } from './parser.js';

const PROMPT = `你是顺风车订单截图解析器。请从图片中提取订单信息，只输出一个 JSON 对象，不要输出任何其他文字。
规则：
- 如果截图里有多笔订单（列表页），只提取最上面第一笔订单；所有字段必须来自同一笔订单，不要跨单拼凑。
- platform 只有在截图里明确出现平台名称或 logo 时才填；看不出来就填 other，不要猜。
字段：
- platform: 平台：didi(滴滴) / dida(嘀嗒) / hello(哈啰) / gaode(高德) / other(看不出或不是以上平台)
- origin: 出发地（尽量完整，如"广州市·黄子便利店"或"杭州市余杭区XX小区"）
- dest: 目的地
- departTime: 出发时间段开始时间，格式 HH:mm（24小时制；截图里"今天16:35-16:50"取 16:35；没有则空字符串）
- departEnd: 出发时间段结束时间，格式 HH:mm（"今天16:35-16:50"取 16:50；只有单个时间则空字符串）
- passengers: 乘客人数（整数；"1人愿拼"=1，"2人独享"=2；没有则 1）
- seatType: 拼座类型：share(愿拼/拼座) / exclusive(独享) / 看不出来则空字符串
- price: 乘客支付总价（数字，元；截图里"含平台奖51.42元"和"82.3元"取 82.3；"已支付 125.65元"取 125.65）
- highwayFee: 高速费金额（数字，元；截图里只有"可以协商高速费/承担全部高速费"标签、没有金额就填 0）
- highwayBy: 高速费谁出：截图写"承担全部高速费"→passenger；写"可以协商高速费"→negotiable；写"平摊/均摊"→split；明确写车主/司机承担→driver；没有或看不出来→passenger
- note: 其他有用信息（如"含平台奖50元""顺路度95%""已支付""可带宠物"等，简短）`;

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('图片读取失败'));
    fr.readAsDataURL(file);
  });
}

/** 从模型回复文本里抠出 JSON 对象 */
export function extractJson(text) {
  if (!text) return null;
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    // 常见情况：```json 包裹 / 尾逗号
    try {
      return JSON.parse(m[0].replace(/```json|```/g, '').replace(/,\s*([}\]])/g, '$1'));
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
  out.origin = String(obj.origin || '').trim();
  out.dest = String(obj.dest || '').trim();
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
  return out;
}

/**
 * 调视觉模型识别订单截图。
 * @param {File|Blob} file 图片
 * @param {{endpoint:string, apiKey:string, model:string}} config
 *        endpoint 示例：https://api.siliconflow.cn/v1/chat/completions（需支持浏览器跨域 CORS 且为 OpenAI 兼容格式）
 */
export async function recognizeOrderImage(file, config) {
  if (!config?.endpoint || !config?.apiKey || !config?.model) {
    throw new Error('请先在设置页填写视觉模型 API 地址、Key 和模型名');
  }
  const dataUrl = await fileToDataUrl(file);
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
  return normalizeVisionResult(obj);
}
