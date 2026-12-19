// 粘贴文本解析：从各平台订单分享文案里提取字段（结果只是预填表单，用户确认后才入库）

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4 };

function cleanPlace(s) {
  return String(s || '')
    .replace(/^[\s:：,，、\-—>→]+/, '')
    .replace(/[\s:：,，、;；。.!！?？]+$/, '')
    .replace(/^(?:从|由|自)/, '')
    .trim()
    .slice(0, 40);
}

/** 从文本中提取起终点 */
function extractPlaces(text) {
  // 1) 显式字段："起点：xxx" / "目的地：xxx"
  const lineOrigin = text.match(/(?:起点|出发地|上车点|出发位置|上车位置)\s*[:：]\s*([^\n，,;；]{2,40})/);
  const lineDest = text.match(/(?:终点|目的地|下车点|到达地|目的地位置)\s*[:：]\s*([^\n，,;；]{2,40})/);
  if (lineOrigin || lineDest) {
    return { origin: cleanPlace(lineOrigin?.[1]), dest: cleanPlace(lineDest?.[1]) };
  }
  // 2) "从A到B" / "由A至B"（地址遇到空白即止，后面的"愿意支付 128元"之类不吞进来）
  const fromTo = text.match(/(?:从|由)\s*([^，,。；;\n\s]{2,30}?)\s*(?:到|去|至|前往)\s*([^，,。；;\n\s]{2,30})/);
  if (fromTo) {
    return { origin: cleanPlace(fromTo[1]), dest: cleanPlace(fromTo[2]) };
  }
  // 3) 箭头："A → B" / "A -> B"
  const arrow = text.match(/([^\s，,。；;→\-—>]{2,30})\s*(?:→|->|—>|⟶|➡)\s*([^\s，,。；;→\-—>]{2,30})/);
  if (arrow) {
    return { origin: cleanPlace(arrow[1]), dest: cleanPlace(arrow[2]) };
  }
  return { origin: '', dest: '' };
}

/**
 * 解析订单分享文本。
 * @returns {{platform: string|null, origin: string, dest: string, departTime: string,
 *            passengers: number|null, price: number|null, highwayFee: number|null,
 *            highwayBy: 'passenger'|'driver'|'split'|null}}
 */
export function parseOrderText(raw) {
  const text = String(raw || '').replace(/ /g, ' ').trim();
  const out = {
    platform: null,
    origin: '',
    dest: '',
    departTime: '',
    passengers: null,
    price: null,
    highwayFee: null,
    highwayBy: null,
  };
  if (!text) return out;

  // 平台
  if (/滴滴/.test(text)) out.platform = 'didi';
  else if (/嘀嗒|滴答/.test(text)) out.platform = 'dida';
  else if (/哈啰|哈罗/.test(text)) out.platform = 'hello';
  else if (/高德/.test(text)) out.platform = 'gaode';

  // 起终点
  const { origin, dest } = extractPlaces(text);
  out.origin = origin;
  out.dest = dest;

  // 时间 "18:30" / "18：30"
  const tm = text.match(/(\d{1,2})[:：](\d{2})/);
  if (tm) {
    const h = Number(tm[1]);
    const m = Number(tm[2]);
    if (h <= 23 && m <= 59) out.departTime = `${String(h).padStart(2, '0')}:${tm[2]}`;
  }

  // 价格：优先 "¥35.5" / "35.5元"；避开"高速费xx元"
  const withoutToll = text.replace(/高速费?\s*[:：]?\s*\d+(?:\.\d+)?\s*元?/g, ' ');
  const pm = withoutToll.match(/[¥￥]\s*(\d+(?:\.\d+)?)/) || withoutToll.match(/(\d+(?:\.\d+)?)\s*元/);
  if (pm) out.price = Number(pm[1]);

  // 人数："1人" "2位" "3座" "一人"，或"独享"
  const pax = text.match(/([1-4一二两三四])\s*(?:人|位|座)/);
  if (pax) {
    const v = CN_NUM[pax[1]] ?? Number(pax[1]);
    if (v >= 1 && v <= 4) out.passengers = v;
  } else if (/独享/.test(text)) {
    out.passengers = 1;
  } else if (/拼座|拼车/.test(text)) {
    out.passengers = 1;
  }

  // 高速费
  const hw = text.match(/高速费?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*元?/);
  if (hw) out.highwayFee = Number(hw[1]);
  // 只看"高速费"附近的一小段上下文，判断谁承担
  const hwContext = /高速[费路]?[^。；\n]{0,12}/.exec(text)?.[0] || '';
  if (/平摊|分摊|AA|aa/.test(hwContext)) out.highwayBy = 'split';
  else if (/(?:车主|司机|我)(?:承担|出|付)/.test(hwContext)) out.highwayBy = 'driver';
  else if (/乘客|对方/.test(hwContext)) out.highwayBy = 'passenger';
  else if (/愿(?:意)?(?:承担|出|付)高速|高速费?自理|承担高速/.test(text)) out.highwayBy = 'passenger';
  else if (out.highwayFee !== null) out.highwayBy = 'passenger'; // 有金额没写归属 → 默认乘客出

  return out;
}
