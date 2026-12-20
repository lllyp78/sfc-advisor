// 单笔订单收益评估（纯函数，不依赖网络，便于测试）
// legs: { base, pickup, ride, dropoff } 均为 { distanceKm, durationMin }
import { num } from './defaults.js';

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** 平台服务费（元）：按各平台费率（%）计算；也支持订单直接给 feeOverride */
export function platformFee(order, settings) {
  if (typeof order.feeOverride === 'number' && Number.isFinite(order.feeOverride)) {
    return round2(order.feeOverride);
  }
  const rate = num(settings?.platforms?.[order.platform]?.feeRate, 0);
  const price = Number(order.price) || 0;
  return round2((price * rate) / 100);
}

/** 车主自己承担的高速费（元）：passenger=乘客承担 → 0；driver=车主全出；split=平摊；金额未填时可按 settings.defaultHighwayFee 估算 */
export function highwaySelfCost(order, settings) {
  let fee = Number(order.highwayFee) || 0;
  if (fee <= 0 && (order.highwayBy === 'driver' || order.highwayBy === 'split')) {
    const est = num(settings?.defaultHighwayFee, 0);
    if (est > 0) fee = est;
  }
  if (fee <= 0) return 0;
  if (order.highwayBy === 'driver') return round2(fee);
  if (order.highwayBy === 'split') return round2(fee / 2);
  return 0;
}

/** "HH:mm" → 当天分钟数；非法返回 null */
export function toMinOfDay(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * 时间窗计算（单笔评估和 planner 共用）。
 * 乘客时间窗 [startMin, endMin]（如 16:35-16:50）；没有结束时间就当作单时间点 startMin=endMin。
 * - 到达早于开始 → waitMin（要等）
 * - 到达晚于结束 → lateMin（超过 tol 才记；宽容范围内忽略）
 * @param {number|null} tripStart 行程出发时间（当天分钟，null = 不校验）
 * @param {number} travelMin 从行程出发到抵达上客点已用分钟（planner 用累计 elapsed）
 * @param {number|null} startMin 时间窗开始（分钟）
 * @param {number|null} endMin 时间窗结束（分钟；null 表示单时间点）
 * @param {number} tol 晚到宽容分钟
 * @returns {{waitMin:number, lateMin:number}}
 */
export function windowTiming(tripStart, travelMin, startMin, endMin, tol) {
  if (tripStart === null || startMin === null) return { waitMin: 0, lateMin: 0 };
  const arrive = tripStart + travelMin;
  const arriveClock = ((arrive % 1440) + 1440) % 1440;
  // 把乘客时间对齐到离到达时刻最近的那一天（±12 小时内）
  const align = (m) => {
    let d = m - arriveClock;
    if (d < -720) d += 1440;
    if (d > 720) d -= 1440;
    return arrive + d;
  };
  const startAbs = align(startMin);
  let endAbs;
  if (endMin === null || endMin === undefined) {
    endAbs = startAbs;
  } else {
    endAbs = align(endMin);
    if (endAbs < startAbs) endAbs += 1440; // 时间段跨午夜（如 23:50-00:05）
  }
  if (arrive < startAbs) return { waitMin: startAbs - arrive, lateMin: 0 };
  if (arrive > endAbs) {
    const late = arrive - endAbs;
    return { waitMin: 0, lateMin: late > tol ? late : 0 };
  }
  return { waitMin: 0, lateMin: 0 };
}

/**
 * 评估一笔订单。
 * @param {object} p
 * @param {object} p.order   订单（price, platform, highwayFee, highwayBy, departTime）
 * @param {object} p.trip    计划行程（departTime）
 * @param {object} p.legs    { base, pickup, ride, dropoff } 每段 { distanceKm, durationMin }
 * @param {object} p.settings 设置
 * @param {boolean} [p.conservativeReturn] 跨城"返程空驶"保守口径：把基准行程里程的电费也算进成本
 */
export function evaluateOrder({ order, trip, legs, settings, conservativeReturn = false }) {
  const price = Number(order.price) || 0;
  const baseKm = legs.base.distanceKm;
  const baseMin = legs.base.durationMin;
  const totalKm = legs.pickup.distanceKm + legs.ride.distanceKm + legs.dropoff.distanceKm;
  const travelMin = legs.pickup.durationMin + legs.ride.durationMin + legs.dropoff.durationMin;

  const detourKm = Math.max(0, round2(totalKm - baseKm));
  const detourMin = Math.max(0, Math.round(travelMin - baseMin));

  // ---- 时间窗：预计到达上客点时间 vs 乘客时间窗 [departTime, departEnd] ----
  // 有 departEnd（如 16:35-16:50）时：16:35 前到要等，晚于 16:50 才算晚到；没有就按单时间点算
  const tol = num(settings.timeWindowMin, 30);
  const tripStart = toMinOfDay(trip?.departTime);
  const orderStart = toMinOfDay(order.departTime);
  const orderEnd = toMinOfDay(order.departEnd);
  const { waitMin, lateMin } = windowTiming(tripStart, legs.pickup.durationMin, orderStart, orderEnd, tol);
  const totalTimeMin = travelMin + waitMin;

  const fee = platformFee(order, settings);
  const rawHwFee = Number(order.highwayFee) || 0;
  const needDriverToll = order.highwayBy === 'driver' || order.highwayBy === 'split';
  const highwaySelf = highwaySelfCost(order, settings);
  const tollEstimated = needDriverToll && rawHwFee <= 0 && highwaySelf > 0;
  const tollRisk = needDriverToll && highwaySelf === 0;
  const costPerKm = num(settings.costPerKm, 0);
  const elecFull = round2(totalKm * costPerKm);
  const elecIncremental = round2(detourKm * costPerKm);
  // 返程空驶：按"从终点空驶回起点"的距离和时长 ≈ 基准行程估算，里程、用时、电费同步计入
  const returnKm = conservativeReturn ? round2(baseKm) : 0;
  const returnMin = conservativeReturn ? Math.round(baseMin) : 0;
  const returnCost = conservativeReturn ? round2(baseKm * costPerKm) : 0;
  const effectiveKm = round2(totalKm + returnKm);
  const effectiveTimeMin = Math.round(totalTimeMin + returnMin);
  const distanceUnreliable = totalKm <= 0;

  // 口径 A（增量）：我本来就要走 A→B，只算多绕出来的电费
  const netIncremental = round2(price - fee - highwaySelf - elecIncremental - returnCost);
  // 口径 B（全程）：把这趟全部里程（含空返时含返程）的电费都算进去
  const netFull = round2(price - fee - highwaySelf - elecFull - returnCost);

  const hours = Math.max(effectiveTimeMin, 1) / 60;
  const hourly = distanceUnreliable ? 0 : round2(netFull / hours);
  const hourlyIncremental = distanceUnreliable ? 0 : round2(netIncremental / hours);
  const perKm = effectiveKm > 0 ? round2(netFull / effectiveKm) : 0;

  // ---- 结论标签 ----
  const seats = Math.max(1, Math.round(num(settings.seats, 3)) || 3);
  const pax = Number(order.passengers) || 1;
  const maxDetourKm = num(settings.maxDetourKm, 15);
  const minHourly = num(settings.minHourly, 30);
  const reasons = [];
  let verdict = 'good'; // good=值得抢 / fair=可考虑 / bad=不划算
  if (price <= 0) {
    verdict = 'bad';
    reasons.push('未填价格');
  } else if (pax > seats) {
    verdict = 'bad';
    reasons.push(`乘客 ${pax} 人超过可拼座位数 ${seats}`);
  } else if (netFull <= 0) {
    verdict = 'bad';
    reasons.push('跑一趟净收益≤0');
  } else if (detourKm > maxDetourKm) {
    verdict = 'bad';
    reasons.push(`绕路 ${detourKm.toFixed(1)}km，超过上限 ${maxDetourKm}km`);
  } else if (distanceUnreliable) {
    verdict = 'fair';
    reasons.push('⚠️ 同城估算距离为 0km，无法可靠算绕路与时薪（建议配高德 Key 或手动核对）');
  } else if (lateMin > 0) {
    verdict = 'fair';
    reasons.push(`预计晚到 ${lateMin} 分钟（时间窗宽容 ${tol} 分钟），乘客可能等不了`);
  } else if (hourly < minHourly) {
    verdict = 'fair';
    reasons.push(`时薪 ${hourly} 元，低于目标 ${minHourly} 元/小时`);
  }

  // 车主承担/平摊高速费但未填具体金额 → 额外醒目提醒（避免把实际赔钱单误判为高净利）
  if (tollRisk) {
    reasons.push(`⚠️ 需车主${order.highwayBy === 'split' ? '平摊' : '承担'}高速费（未填金额，实际利润更低）`);
  } else if (tollEstimated) {
    reasons.push(`高速费按默认估算 ¥${highwaySelf} 计入`);
  }

  return {
    price,
    fee,
    highwaySelf,
    tollRisk,
    tollEstimated,
    distanceUnreliable,
    baseKm: round2(baseKm),
    baseMin: Math.round(baseMin),
    totalKm: effectiveKm,
    travelMin: Math.round(travelMin),
    detourKm,
    detourMin,
    waitMin,
    lateMin,
    returnKm,
    returnMin,
    totalTimeMin: effectiveTimeMin,
    elecFull,
    elecIncremental,
    returnCost,
    netIncremental,
    netFull,
    hourly,
    hourlyIncremental,
    perKm,
    verdict,
    reasons,
    legs,
    source: legs.pickup.source || 'estimate',
  };
}
