// 凑单组合优化（纯同步函数，距离数据由调用方通过 getLeg 提供）
import { highwaySelfCost, platformFee, round2, toMinOfDay } from './pricing.js';
import { num } from './defaults.js';

/**
 * 生成合法接送序列：先上后下；任意时刻车上人数 ≤ seats。
 * idxs 为 orders 的下标数组。
 */
export function validSequences(idxs, passengersOf, seats) {
  const out = [];
  const picked = new Set();
  const dropped = new Set();
  const seq = [];
  let onboard = 0;
  function rec() {
    if (dropped.size === idxs.length) {
      out.push(seq.slice());
      return;
    }
    for (const i of idxs) {
      if (!picked.has(i)) {
        const pax = passengersOf(i);
        if (onboard + pax <= seats) {
          picked.add(i);
          onboard += pax;
          seq.push({ type: 'pickup', idx: i });
          rec();
          seq.pop();
          onboard -= pax;
          picked.delete(i);
        }
      } else if (!dropped.has(i)) {
        dropped.add(i);
        onboard -= passengersOf(i);
        seq.push({ type: 'dropoff', idx: i });
        rec();
        seq.pop();
        onboard += passengersOf(i);
        dropped.delete(i);
      }
    }
  }
  rec();
  return out;
}

/**
 * 评估一个具体接送序列。
 * 点 key：'S' 行程起点, 'E' 行程终点, 'P{i}' 第 i 单上车点, 'D{i}' 第 i 单下车点
 */
function evalSequence({ seq, idxs, orders, getLeg, settings, tripStart, baseKm, baseMin, conservativeReturn }) {
  const tol = num(settings.timeWindowMin, 30);
  const costPerKm = num(settings.costPerKm, 0);
  const maxDetourKm = num(settings.maxDetourKm, 15);
  const minHourly = num(settings.minHourly, 30);
  let cur = 'S';
  let km = 0;
  let driveMin = 0;
  let waitMin = 0;
  let elapsed = 0;
  const stops = [];
  const lateList = [];

  for (const ev of seq) {
    const o = orders[ev.idx];
    const target = (ev.type === 'pickup' ? 'P' : 'D') + ev.idx;
    const leg = getLeg(cur, target);
    km += leg.distanceKm;
    driveMin += leg.durationMin;
    elapsed += leg.durationMin;
    const stop = {
      type: ev.type,
      idx: ev.idx,
      at: target,
      legKm: round2(leg.distanceKm),
      legMin: Math.round(leg.durationMin),
      waitMin: 0,
      lateMin: 0,
      etaMin: Math.round(elapsed), // 相对行程出发的时间
    };
    if (ev.type === 'pickup' && tripStart !== null) {
      const os = toMinOfDay(o.departTime);
      if (os !== null) {
        let diff = os - (tripStart + elapsed);
        if (diff < -12 * 60) diff += 24 * 60;
        if (diff >= 0) {
          waitMin += diff;
          elapsed += diff;
          stop.waitMin = diff;
          stop.etaMin = Math.round(elapsed);
        } else {
          const late = -diff;
          stop.lateMin = late;
          if (late > tol) lateList.push({ idx: ev.idx, late });
        }
      }
    }
    stops.push(stop);
    cur = target;
  }

  const endLeg = getLeg(cur, 'E');
  km += endLeg.distanceKm;
  driveMin += endLeg.durationMin;
  elapsed += endLeg.durationMin;
  stops.push({
    type: 'end',
    at: 'E',
    legKm: round2(endLeg.distanceKm),
    legMin: Math.round(endLeg.durationMin),
    etaMin: Math.round(elapsed),
  });

  const totalKm = km;
  const totalTimeMin = elapsed;
  const detourKm = Math.max(0, round2(totalKm - baseKm));
  const detourMin = Math.max(0, Math.round(driveMin - baseMin));

  let priceSum = 0;
  let feeSum = 0;
  let hwSelf = 0;
  let pax = 0;
  for (const i of idxs) {
    const o = orders[i];
    priceSum += Number(o.price) || 0;
    feeSum += platformFee(o, settings);
    hwSelf += highwaySelfCost(o);
    pax += Number(o.passengers) || 1;
  }
  feeSum = round2(feeSum);
  hwSelf = round2(hwSelf);

  const elecFull = round2(totalKm * costPerKm);
  const elecInc = round2(detourKm * costPerKm);
  const returnCost = conservativeReturn ? round2(baseKm * costPerKm) : 0;
  const netFull = round2(priceSum - feeSum - hwSelf - elecFull - returnCost);
  const netIncremental = round2(priceSum - feeSum - hwSelf - elecInc - returnCost);
  const hours = Math.max(totalTimeMin, 1) / 60;
  const hourly = round2(netFull / hours);
  const lateTotal = lateList.reduce((s, x) => s + x.late, 0);

  let verdict = 'good';
  if (netFull <= 0) verdict = 'bad';
  else if (detourKm > maxDetourKm || lateList.length > 0) verdict = 'fair';
  else if (hourly < minHourly) verdict = 'fair';

  return {
    orderIdxs: idxs.slice(),
    stops,
    totalKm: round2(totalKm),
    detourKm,
    detourMin,
    driveMin: Math.round(driveMin),
    waitMin,
    totalTimeMin: Math.round(totalTimeMin),
    priceSum: round2(priceSum),
    feeSum,
    hwSelf,
    elecFull,
    elecInc,
    returnCost,
    netFull,
    netIncremental,
    hourly,
    perKm: totalKm > 0 ? round2(netFull / totalKm) : 0,
    pax,
    lateList,
    lateTotal,
    verdict,
  };
}

/**
 * 枚举订单组合，返回按净收益（全程口径）降序的 Top 组合。
 * @param {object} p
 * @param {object} p.trip { departTime: 'HH:mm' }
 * @param {Array} p.orders 订单数组（id, passengers, price, platform, highwayFee, highwayBy, departTime）
 * @param {function} p.getLeg (fromKey, toKey) => { distanceKm, durationMin }
 * @param {object} p.settings
 * @param {object} [p.options] { conservativeReturn, maxResults }
 */
export function optimizeCombos({ trip, orders, getLeg, settings, options = {} }) {
  const n = orders.length;
  if (n === 0) return [];
  if (n > 8) throw new Error('一次最多对比 8 笔订单');
  const seats = num(settings.seats, 3) > 0 ? num(settings.seats, 3) : 3;
  const tripStart = toMinOfDay(trip?.departTime);
  const baseLeg = getLeg('S', 'E');
  const baseKm = baseLeg.distanceKm;
  const baseMin = baseLeg.durationMin;
  const conservativeReturn = !!options.conservativeReturn;
  const passengersOf = (i) => Number(orders[i].passengers) || 1;

  const results = [];
  for (let mask = 1; mask < 1 << n; mask++) {
    const idxs = [];
    let paxSum = 0;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        idxs.push(i);
        paxSum += passengersOf(i);
      }
    }
    if (paxSum > seats) continue;
    const seqs = validSequences(idxs, passengersOf, seats);
    let best = null;
    for (const seq of seqs) {
      const r = evalSequence({
        seq, idxs, orders, getLeg, settings, tripStart, baseKm, baseMin, conservativeReturn,
      });
      if (!best || r.netFull > best.netFull || (r.netFull === best.netFull && r.netIncremental > best.netIncremental)) {
        best = r;
      }
    }
    if (best) results.push(best);
  }
  results.sort((a, b) => b.netFull - a.netFull || b.hourly - a.hourly);
  return results.slice(0, options.maxResults ?? 10);
}
