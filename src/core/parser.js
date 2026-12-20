// 粘贴文本解析：从各平台订单分享文案 / OCR 文本里提取字段（结果只是预填表单，用户确认后才入库）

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
 * 解析订单分享/OCR 文本。
 * @returns {{platform: string|null, origin: string, dest: string, departTime: string, departEnd: string,
 *            passengers: number|null, seatType: 'share'|'exclusive'|null, price: number|null,
 *            highwayFee: number|null, highwayBy: 'passenger'|'driver'|'split'|'negotiable'|null}}
 */
export function parseOrderText(raw) {
  const text = String(raw || '').replace(/ /g, ' ').trim();
  const out = {
    platform: null,
    origin: '',
    dest: '',
    departDay: 'today',
    departTime: '',
    departEnd: '',
    passengers: null,
    seatType: null,
    price: null,
    highwayFee: null,
    highwayBy: null,
  };
  if (!text) return out;

  // 日期：明天/明日/次日/明早 → tomorrow，否则 today
  if (/明天|明日|次日|明早/.test(text)) out.departDay = 'tomorrow';

  // 平台
  if (/滴滴/.test(text)) out.platform = 'didi';
  else if (/嘀嗒|滴答/.test(text)) out.platform = 'dida';
  else if (/哈啰|哈罗/.test(text)) out.platform = 'hello';
  else if (/高德/.test(text)) out.platform = 'gaode';

  // 起终点
  const { origin, dest } = extractPlaces(text);
  out.origin = origin;
  out.dest = dest;

  // 时间：优先时间段 "16:35-16:50" / "16:35~16:50" / "16:35至16:50" → departTime + departEnd；
  // 否则单个时间点 "18:30" / "18：30"
  const win = text.match(/(\d{1,2})[:：](\d{2})\s*[-–—~～至到]\s*(\d{1,2})[:：](\d{2})/);
  if (win) {
    const h1 = Number(win[1]);
    const m1 = Number(win[2]);
    const h2 = Number(win[3]);
    const m2 = Number(win[4]);
    if (h1 <= 23 && m1 <= 59) out.departTime = `${String(h1).padStart(2, '0')}:${String(m1).padStart(2, '0')}`;
    if (h2 <= 23 && m2 <= 59) out.departEnd = `${String(h2).padStart(2, '0')}:${String(m2).padStart(2, '0')}`;
  } else {
    const tm = text.match(/(\d{1,2})[:：](\d{2})/);
    if (tm) {
      const h = Number(tm[1]);
      const m = Number(tm[2]);
      if (h <= 23 && m <= 59) out.departTime = `${String(h).padStart(2, '0')}:${tm[2]}`;
    }
  }

  // 价格：优先 "¥35.5" / "35.5元"；避开"高速费xx元"和"平台奖xx元"（奖励含在车费里）
  // 注意：先去掉「可以协商高速费/承担全部高速费/不出高速费」这种标签短语，否则后面的价格会被当成高速费金额吃掉
  const withoutNoise = text
    .replace(/可以协商高速费|承担全部高速费|全部高速费|协商高速费|不承担高速费|不出高速费/g, ' ')
    .replace(/高速费?\s*[:：]?\s*\d+(?:\.\d+)?\s*元?/g, ' ')
    .replace(/平台奖\s*[:：]?\s*\d+(?:\.\d+)?\s*元?/g, ' ');
  const pm = withoutNoise.match(/[¥￥]\s*(\d+(?:\.\d+)?)/) || withoutNoise.match(/(\d+(?:\.\d+)?)\s*元/);
  if (pm) out.price = Number(pm[1]);

  // 拼座类型：独享 / 愿拼（拼座）
  if (/独享/.test(text)) out.seatType = 'exclusive';
  else if (/愿拼|拼座|拼车/.test(text)) out.seatType = 'share';

  // 人数："1人" "2位" "3座" "一人"；没有写但写了独享/拼座 → 按 1 人
  const pax = text.match(/([1-4一二两三四])\s*(?:人|位|座)/);
  if (pax) {
    const v = CN_NUM[pax[1]] ?? Number(pax[1]);
    if (v >= 1 && v <= 4) out.passengers = v;
  } else if (out.seatType) {
    out.passengers = 1;
  }

  // 高速费金额（先剔除标签短语，避免把「可以协商高速费 82.3元」的 82.3 当高速费金额）
  const forToll = text.replace(/可以协商高速费|承担全部高速费|全部高速费|协商高速费|不承担高速费|不出高速费/g, ' ');
  const hw = forToll.match(/高速费?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*元?/);
  if (hw) out.highwayFee = Number(hw[1]);
  // 滴滴顺风车标签：「承担全部高速费」= 乘客承担；「不出高速费」= 车主承担；「可以协商高速费」= 可协商（按乘客承担、不计成本）
  if (/不出高速费|不承担高速费/.test(text)) out.highwayBy = 'driver';
  else if (/承担全部高速费|全部高速费/.test(text)) out.highwayBy = 'passenger';
  else if (/可以协商高速费|协商高速费|协商高速/.test(text)) out.highwayBy = 'negotiable';
  // 其它“谁承担”的文字识别
  if (out.highwayBy === null) {
    const hwContext = /高速[费路]?[^。；\n]{0,12}/.exec(text)?.[0] || '';
    if (/平摊|分摊|AA|aa/.test(hwContext)) out.highwayBy = 'split';
    else if (/(?:车主|司机|我)(?:承担|出|付)/.test(hwContext)) out.highwayBy = 'driver';
    else if (/乘客|对方/.test(hwContext)) out.highwayBy = 'passenger';
    else if (/愿(?:意)?(?:承担|出|付)高速|高速费?自理|承担高速/.test(text)) out.highwayBy = 'passenger';
    else if (out.highwayFee !== null) out.highwayBy = 'passenger'; // 有金额没写归属 → 默认乘客出
  }

  return out;
}
