// 可选的视觉大模型识图：上传订单截图 → 提取订单字段（OpenAI 兼容的 chat/completions 接口）
import { parseOrderText } from './parser.js';

const PROMPT = `你是顺风车订单截图解析器。请从图片中提取订单信息，只输出一个 JSON 对象，不要输出任何其他文字。
字段：
- platform: 平台，取值只能是 didi(滴滴) / dida(嘀嗒) / hello(哈啰) / gaode(高德) / other
- origin: 出发地（尽量完整，如"杭州市余杭区XX小区"）
- dest: 目的地
- departTime: 出发时间，格式 HH:mm（24小时制，没有则空字符串）
- passengers: 乘客人数（整数，没有则 1）
- price: 乘客支付金额（数字，元）
- highwayFee: 高速费（数字，元，没有则 0）
- highwayBy: 高速费谁出：passenger(乘客) / driver(车主) / split(平摊) / 未知则 passenger
- note: 其他有用信息（如"独享""可带宠物"等，简短）`;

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

/** 把模型返回的字段规整成与 parseOrderText 相同结构 */
export function normalizeVisionResult(obj) {
  const out = {
    platform: null, origin: '', dest: '', departTime: '', passengers: null,
    price: null, highwayFee: null, highwayBy: null, note: '',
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
  const tm = String(obj.departTime || '').match(/(\d{1,2})[:：](\d{1,2})/);
  if (tm && Number(tm[1]) <= 23 && Number(tm[2]) <= 59) {
    out.departTime = `${String(Number(tm[1])).padStart(2, '0')}:${String(Number(tm[2])).padStart(2, '0')}`;
  }
  const pax = Number(obj.passengers);
  if (Number.isFinite(pax) && pax >= 1 && pax <= 6) out.passengers = Math.round(pax);
  const price = Number(obj.price);
  if (Number.isFinite(price) && price >= 0) out.price = price;
  const hw = Number(obj.highwayFee);
  if (Number.isFinite(hw) && hw >= 0) out.highwayFee = hw;
  const by = String(obj.highwayBy || '').toLowerCase();
  if (['passenger', 'driver', 'split'].includes(by)) out.highwayBy = by;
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
