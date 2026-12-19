// 流水统计（纯函数）
import { round2 } from './pricing.js';

export const DAY_MS = 24 * 60 * 60 * 1000;

/** 本周一 00:00 ~ 下周一 00:00 的时间戳范围 */
export function weekRange(nowMs = Date.now()) {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  const day = (d.getDay() + 6) % 7; // 周一=0
  const start = d.getTime() - day * DAY_MS;
  return { from: start, to: start + 7 * DAY_MS };
}

/** 本月 1 日 00:00 ~ 下月 1 日 00:00 */
export function monthRange(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  return { from: start, to: end };
}

/** 时间戳 → 本地 "YYYY-MM-DD" */
export function dayKey(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 汇总已完成（status === 'done'）的记录。
 * 净收益取记录里的 netIncome（= 车费 - 服务费 - 高速自付 - 电费）
 */
export function summarize(records, fromMs = -Infinity, toMs = Infinity) {
  const rows = records.filter((r) => r.status === 'done' && r.createdAt >= fromMs && r.createdAt < toMs);
  const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const revenue = sum('price');
  const fee = sum('fee');
  const highway = sum('highwaySelf');
  const elec = sum('elecCost');
  const net = sum('netIncome');
  const km = sum('distanceKm');
  const minutes = sum('durationMin');
  const emptyKm = sum('emptyKm');
  const byPlatform = {};
  for (const r of rows) {
    const k = r.platform || 'other';
    if (!byPlatform[k]) byPlatform[k] = { count: 0, revenue: 0, net: 0 };
    byPlatform[k].count += 1;
    byPlatform[k].revenue = round2(byPlatform[k].revenue + (Number(r.price) || 0));
    byPlatform[k].net = round2(byPlatform[k].net + (Number(r.netIncome) || 0));
  }
  return {
    count: rows.length,
    revenue: round2(revenue),
    fee: round2(fee),
    highway: round2(highway),
    elec: round2(elec),
    net: round2(net),
    km: round2(km),
    minutes: Math.round(minutes),
    emptyKm: round2(emptyKm),
    hourly: minutes > 0 ? round2(net / (minutes / 60)) : 0,
    perKm: km > 0 ? round2(net / km) : 0,
    byPlatform,
  };
}

/** 最近 days 天（含今天）每天的已完成净收益，按日期升序 */
export function dailySeries(records, days = 14, nowMs = Date.now()) {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  const todayStart = d.getTime();
  const out = [];
  const index = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const start = todayStart - i * DAY_MS;
    const item = { date: dayKey(start), label: `${new Date(start).getMonth() + 1}/${new Date(start).getDate()}`, net: 0, count: 0 };
    out.push(item);
    index.set(item.date, item);
  }
  for (const r of records) {
    if (r.status !== 'done') continue;
    const k = dayKey(r.createdAt);
    const item = index.get(k);
    if (item) {
      item.net = round2(item.net + (Number(r.netIncome) || 0));
      item.count += 1;
    }
  }
  return out;
}
