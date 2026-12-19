// 展示格式化工具
export function yuan(n, digits = 2) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  return String(r);
}

export function fmtMin(min) {
  const m = Math.round(Number(min) || 0);
  if (m < 60) return `${m}分钟`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h}小时${rest}分` : `${h}小时`;
}

/** "18:30" + 分钟数 → "20:15"（跨天自动取模） */
export function addMinToClock(hhmm, addMin) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return '';
  const total = Number(m[1]) * 60 + Number(m[2]) + Math.round(Number(addMin) || 0);
  const day = ((total % 1440) + 1440) % 1440;
  const h = Math.floor(day / 60);
  const mm = day % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

const pad = (n) => String(n).padStart(2, '0');
export function fmtDateTime(ms) {
  const d = new Date(ms);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const VERDICT_META = {
  good: { label: '值得抢', icon: '✓' },
  fair: { label: '可考虑', icon: '≈' },
  bad: { label: '不划算', icon: '✕' },
};

export const STATUS_META = {
  planned: { label: '已接', cls: 'fair' },
  done: { label: '已完成', cls: 'good' },
  cancelled: { label: '已取消', cls: 'bad' },
};

export const HIGHWAY_BY_LABEL = {
  passenger: '乘客承担',
  split: '平摊',
  driver: '车主承担',
  negotiable: '可协商（按乘客承担）',
};

export const SEAT_TYPE_LABEL = {
  share: '愿拼',
  exclusive: '独享',
};
