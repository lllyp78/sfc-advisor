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

/** 车主自己承担的高速费（元）：passenger=乘客承担 → 0；driver=车主全出；split=平摊 */
export function highwaySelfCost(order) {
  const fee = Number(order.highwayFee) || 0;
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

  // ---- 时间窗：预计到达上客点时间 vs 乘客约定出发时间 ----
  const tol = num(settings.timeWindowMin, 30);
  let waitMin = 0;
  let lateMin = 0;
  const tripStart = toMinOfDay(trip?.departTime);
  const orderStart = toMinOfDay(order.departTime);
  if (tripStart !== null && orderStart !== null) {
    const arrive = tripStart + legs.pickup.durationMin;
    let diff = orderStart - arrive;
    if (diff < -12 * 60) diff += 24 * 60; // 跨天（如 23:00 出发接次日 01:00 的单）
    if (diff >= 0) {
      waitMin = diff;
    } else {
      const late = -diff;
      if (late > tol) lateMin = late;
      // 宽容范围内的晚到忽略，不扣时间
    }
  }
  const totalTimeMin = travelMin + waitMin;

  const fee = platformFee(order, settings);
  const highwaySelf = highwaySelfCost(order);
  const costPerKm = num(settings.costPerKm, 0);
  const elecFull = round2(totalKm * costPerKm);
  const elecIncremental = round2(detourKm * costPerKm);
  // 返程空驶：按"从终点空驶回起点"的距离 ≈ 基准行程里程估算
  const returnCost = conservativeReturn ? round2(baseKm * costPerKm) : 0;

  // 口径 A（增量）：我本来就要走 A→B，只算多绕出来的电费
  const netIncremental = round2(price - fee - highwaySelf - elecIncremental - returnCost);
  // 口径 B（全程）：把这趟全部里程的电费都算进去（自由接单"跑一趟"的视角）
  const netFull = round2(price - fee - highwaySelf - elecFull - returnCost);

  const hours = Math.max(totalTimeMin, 1) / 60;
  const hourly = round2(netFull / hours);
  const hourlyIncremental = round2(netIncremental / hours);
  const perKm = totalKm > 0 ? round2(netFull / totalKm) : 0;

  // ---- 结论标签 ----
  const maxDetourKm = num(settings.maxDetourKm, 15);
  const minHourly = num(settings.minHourly, 30);
  const reasons = [];
  let verdict = 'good'; // good=值得抢 / fair=可考虑 / bad=不划算
  if (price <= 0) {
    verdict = 'bad';
    reasons.push('未填价格');
  } else if (netFull <= 0) {
    verdict = 'bad';
    reasons.push('跑一趟净收益≤0');
  } else if (detourKm > maxDetourKm) {
    verdict = 'bad';
    reasons.push(`绕路 ${detourKm.toFixed(1)}km，超过上限 ${maxDetourKm}km`);
  } else if (lateMin > 0) {
    verdict = 'fair';
    reasons.push(`预计晚到 ${lateMin} 分钟（时间窗宽容 ${tol} 分钟），乘客可能等不了`);
  } else if (hourly < minHourly) {
    verdict = 'fair';
    reasons.push(`时薪 ${hourly} 元，低于目标 ${minHourly} 元/小时`);
  }

  return {
    price,
    fee,
    highwaySelf,
    baseKm: round2(baseKm),
    baseMin: Math.round(baseMin),
    totalKm: round2(totalKm),
    travelMin: Math.round(travelMin),
    detourKm,
    detourMin,
    waitMin,
    lateMin,
    totalTimeMin: Math.round(totalTimeMin),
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
