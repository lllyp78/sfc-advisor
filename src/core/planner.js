// 多单决策求解器（凑单 2.0）
// - 候选订单 ≤ 8：精确穷举所有子集 × 所有合法接送序列（保证全局最优）
// - 候选订单 > 8（最多 60）：beam search 启发式（按单跑得分排序，逐个决定“跳过 / 插入当前路线的最佳位置”，每步保留前 BEAM_WIDTH 个方案）
// - 硬约束：座位数、本趟最多接单数、最少总利润、最大总里程、最大绕路、时间窗（晚到超宽容的单不可行）、最晚到达终点、高速费偏好（不接需车主承担的单）
// - 目标函数：净赚优先 / 时薪优先 / 每公里优先
//
// 点编号约定（与 store.solveCombos 构建的矩阵一致）：
//   0 = 行程起点 S，1 = 行程终点 E；第 gIdx 笔订单：上车点 = 2 + 2*gIdx，下车点 = 3 + 2*gIdx
import { highwaySelfCost, platformFee, round2, toMinOfDay, windowTiming } from './pricing.js';
import { num } from './defaults.js';

export const MAX_EXACT = 8;
export const BEAM_WIDTH = 40;

export const OBJECTIVES = [
  { key: 'net', label: '净赚优先' },
  { key: 'hourly', label: '时薪优先' },
  { key: 'perKm', label: '每公里优先' },
];

/** 从 settings 读取约束（空串/非法值回退默认值；0 是合法值） */
export function readConstraints(settings = {}) {
  const objective = ['net', 'hourly', 'perKm'].includes(settings.objective) ? settings.objective : 'net';
  const latestArrival = /^\d{1,2}:\d{2}$/.test(String(settings.latestArrival || '')) ? String(settings.latestArrival) : '';
  return {
    seats: Math.max(1, Math.round(num(settings.seats, 3)) || 3),
    maxOrders: Math.max(0, Math.round(num(settings.maxOrders, 3))), // 0 = 不限
    minProfit: num(settings.minProfit, 0),
    maxTotalKm: Math.max(0, num(settings.maxTotalKm, 0)), // 0 = 不限
    latestArrival,
    objective,
    avoidDriverToll: !!settings.avoidDriverToll,
    maxDetourKm: num(settings.maxDetourKm, 15),
    minHourly: num(settings.minHourly, 30),
    timeWindowMin: num(settings.timeWindowMin, 30),
    maxOnboardWaitMin: Math.max(0, Math.round(num(settings.maxOnboardWaitMin, 20))), // 0 = 不限
    stopBufferMin: Math.max(0, Math.round(num(settings.stopBufferMin, 3))), // 0 = 不限
    maxPaxDetourRatio: Math.max(0, num(settings.maxPaxDetourRatio, 1.5)), // 0 = 不限
    defaultHighwayFee: Math.max(0, num(settings.defaultHighwayFee, 0)),
  };
}

function scoreOf(plan, objective) {
  if (objective === 'hourly') return plan.hourly;
  if (objective === 'perKm') return plan.perKm;
  return plan.netFull;
}

/** 生成 gs（全局订单下标）的所有合法接送序列：先上后下、任意时刻车上人数 ≤ seats */
export function enumerateSequences(gs, paxOf, seats) {
  const out = [];
  const picked = new Set();
  const dropped = new Set();
  const seq = [];
  let onboard = 0;
  function rec() {
    if (dropped.size === gs.length) {
      out.push(seq.slice());
      return;
    }
    for (const g of gs) {
      if (!picked.has(g)) {
        const pax = paxOf(g);
        if (onboard + pax <= seats) {
          picked.add(g);
          onboard += pax;
          seq.push({ type: 'pickup', gIdx: g });
          rec();
          seq.pop();
          onboard -= pax;
          picked.delete(g);
        }
      } else if (!dropped.has(g)) {
        dropped.add(g);
        onboard -= paxOf(g);
        seq.push({ type: 'dropoff', gIdx: g });
        rec();
        seq.pop();
        onboard += paxOf(g);
        dropped.delete(g);
      }
    }
  }
  rec();
  return out;
}

/**
 * 求解多单凑单方案。
 * @param {object} p
 * @param {object} p.trip  { departTime: 'HH:mm' }
 * @param {Array} p.orders 候选订单数组（price, platform, passengers, highwayFee, highwayBy, departTime）
 * @param {function} p.getLeg (fromPointId, toPointId) => { distanceKm, durationMin }
 * @param {object} p.settings
 * @param {object} [p.options] { conservativeReturn, maxResults }
 * @returns {{plans: Array, excluded: Array<{idx:number, reason:string}>, stats: object}}
 */
export function planCombos({ trip, orders, getLeg, settings, options = {} }) {
  const c = readConstraints(settings);
  const n = orders.length;
  const result = {
    plans: [],
    excluded: [],
    warnings: [],
    suggestions: [], // 无解时的放宽建议：[{ key, value, label }]
    lockedBase: null,
    stats: { candidates: n, feasible: 0, mode: 'exact', objective: c.objective },
  };
  if (n === 0) return result;
  if (n > 60) throw new Error('候选订单太多（最多 60 单）');

  const costPerKm = num(settings.costPerKm, 0);
  const conservativeReturn = !!options.conservativeReturn;
  const freeMode = !!options.freeMode || trip?.mode === 'free';
  const maxResults = options.maxResults ?? 8;
  const tripStart = toMinOfDay(trip?.departTime);
  const tripDay = trip?.departDay || 'today';
  const latestMin = toMinOfDay(c.latestArrival);
  // 最晚到达：相对行程出发时间的最大分钟数（跨天修正：如 23:00 出发、最晚 02:00 到 → 180 分钟）
  let latestOffset = Infinity;
  if (tripStart !== null && latestMin !== null) {
    latestOffset = (((latestMin - tripStart) % 1440) + 1440) % 1440;
  } else if (latestMin !== null && tripStart === null) {
    result.warnings.push(`已设置最晚到达 ${c.latestArrival}，但未填「计划出发时间」，该时间约束未生效`);
  }
  const maxOrders = c.maxOrders > 0 ? c.maxOrders : Infinity;

  const baseLeg = freeMode ? { distanceKm: 0, durationMin: 0 } : getLeg(0, 1);
  const baseKm = baseLeg.distanceKm;
  const baseMin = baseLeg.durationMin;

  // 单跑预筛：明显不可行的单直接排除并记原因
  const candByG = new Map(); // gIdx -> { gIdx, pax, price, fee, hwSelf, departMin, ... }
  const viable = [];
  orders.forEach((o, gIdx) => {
    const pax = Number(o.passengers) || 1;
    const price = Number(o.price) || 0;
    const locked = !!o.locked || o.status === 'locked';
    if (price <= 0) {
      result.excluded.push({ idx: gIdx, reason: '未填价格' });
      return;
    }
    if (pax > c.seats) {
      result.excluded.push({ idx: gIdx, reason: `${pax} 人超过座位数 ${c.seats}` });
      return;
    }
    if (c.avoidDriverToll && (o.highwayBy === 'driver' || o.highwayBy === 'split')) {
      result.excluded.push({ idx: gIdx, reason: '高速费需车主承担（已设置不接受）', code: 'avoidDriverToll' });
      return;
    }
    // 跨日期防护：今天行程（非深夜 21:00 后出发）默认不混入明天订单
    const orderDay = o.departDay || 'today';
    if (orderDay !== tripDay && !(tripDay === 'today' && orderDay === 'tomorrow' && tripStart !== null && tripStart >= 21 * 60)) {
      result.excluded.push({ idx: gIdx, reason: `非当天订单（${orderDay === 'tomorrow' ? '明天' : '今天'}出发）` });
      return;
    }
    const hwSelf = highwaySelfCost(o, settings);
    const tollRisk = (o.highwayBy === 'driver' || o.highwayBy === 'split') && hwSelf === 0;
    const directMin = getLeg(2 + 2 * gIdx, 3 + 2 * gIdx)?.durationMin || 0;
    const cd = {
      gIdx,
      pax,
      price,
      fee: platformFee(o, settings),
      hwSelf,
      tollRisk,
      directMin,
      locked,
      departMin: toMinOfDay(o.departTime),
      departEndMin: toMinOfDay(o.departEnd),
      exclusive: o.seatType === 'exclusive', // 独享单：不能和其他单拼
    };
    candByG.set(gIdx, cd);
    viable.push(cd);
  });

  /**
   * 评估一个完整接送序列。不可行（晚到超宽容 / 超最晚到达 / 绕路超上限 / 超总里程 / 乘客超绕路）返回 null。
   * @param {Array} seq [{type:'pickup'|'dropoff', gIdx}]
   * @param {object} [failInfo] 传入时写入不可行原因（用于排除说明）
   */
  function evalSeq(seq, failInfo) {
    let cur = 0; // 行程起点
    let km = 0;
    let driveMin = 0;
    let waitMin = 0;
    let elapsed = 0;
    let onboard = 0;
    let maxOnboard = 0;
    let paxSum = 0;
    let priceSum = 0;
    let feeSum = 0;
    let hwSum = 0;
    let hasTollRisk = false;
    const counts = new Map(); // gIdx -> 出现次数（上车时累加收入，下车时不计）
    const pickupAt = new Map(); // gIdx -> 上车时刻 elapsed
    const paxDelays = {}; // gIdx -> 相对直达多花的分钟数
    let maxPaxDelayMin = 0;
    const stops = [];

    for (const ev of seq) {
      const cd = candByG.get(ev.gIdx);
      const target = ev.type === 'pickup' ? 2 + 2 * ev.gIdx : 3 + 2 * ev.gIdx;
      const leg = getLeg(cur, target);
      km += leg.distanceKm;
      driveMin += leg.durationMin;
      elapsed += leg.durationMin;
      const stop = {
        type: ev.type,
        idx: ev.gIdx,
        legKm: round2(leg.distanceKm),
        legMin: Math.round(leg.durationMin),
        waitMin: 0,
        lateMin: 0,
        etaMin: Math.round(elapsed),
      };
      if (ev.type === 'pickup') {
        const hadOnboard = onboard > 0;
        onboard += cd.pax;
        if (onboard > maxOnboard) maxOnboard = onboard;
        if (onboard > c.seats) return null;
        // 时间窗 [departTime, departEnd]（没填 departEnd 就是单时间点）：早到要等，晚于结束超宽容不可行
        const wt = windowTiming(tripStart, elapsed, cd.departMin, cd.departEndMin, c.timeWindowMin);
        if (hadOnboard && c.maxOnboardWaitMin > 0 && wt.waitMin > c.maxOnboardWaitMin) {
          if (failInfo) failInfo.reason = `车上已有乘客，需干等 ${wt.waitMin} 分钟（上限 ${c.maxOnboardWaitMin} 分钟）`;
          return null;
        }
        if (wt.waitMin > 0) {
          waitMin += wt.waitMin;
          elapsed += wt.waitMin;
          stop.waitMin = wt.waitMin;
          stop.etaMin = Math.round(elapsed);
        }
        if (wt.lateMin > 0) {
          stop.lateMin = wt.lateMin;
          if (failInfo) {
            failInfo.reason = `预计晚到 ${wt.lateMin} 分钟（宽容 ${c.timeWindowMin} 分钟）`;
            failInfo.code = 'late';
            failInfo.need = wt.lateMin;
          }
          return null;
        }
        pickupAt.set(ev.gIdx, elapsed);
        if (c.stopBufferMin > 0) elapsed += c.stopBufferMin;
        if (!counts.has(ev.gIdx)) {
          counts.set(ev.gIdx, 1);
          priceSum += cd.price;
          feeSum += cd.fee;
          hwSum += cd.hwSelf;
          if (cd.tollRisk) hasTollRisk = true;
          paxSum += cd.pax;
        }
      } else {
        const boarded = pickupAt.get(ev.gIdx) ?? elapsed;
        const actualRideMin = Math.max(0, elapsed - boarded);
        const delayMin = Math.max(0, Math.round(actualRideMin - cd.directMin));
        paxDelays[ev.gIdx] = delayMin;
        if (delayMin > maxPaxDelayMin) maxPaxDelayMin = delayMin;
        // 乘客绕路/延迟体验约束（直达 ≥ 10 分钟才校验比例，避免短途被上下车缓冲误杀）
        if (c.maxPaxDetourRatio > 0 && cd.directMin >= 10 && actualRideMin > cd.directMin * c.maxPaxDetourRatio) {
          if (failInfo) failInfo.reason = `乘客乘车 ${Math.round(actualRideMin)} 分钟，超过直达的 ${c.maxPaxDetourRatio} 倍`;
          return null;
        }
        onboard -= cd.pax;
        if (c.stopBufferMin > 0) elapsed += c.stopBufferMin;
      }
      stops.push(stop);
      cur = target;
    }

    let returnLeg = { distanceKm: 0, durationMin: 0 };
    if (freeMode) {
      // 出门挣钱（无固定终点）：以最后一个下车点为结束；勾选空返时算从最后下车点返回出发地/家
      if (conservativeReturn) {
        returnLeg = getLeg(cur, 0);
      }
      stops.push({
        type: 'end',
        idx: -1,
        legKm: round2(returnLeg.distanceKm),
        legMin: Math.round(returnLeg.durationMin),
        etaMin: Math.round(elapsed + returnLeg.durationMin),
      });
    } else {
      const endLeg = getLeg(cur, 1);
      km += endLeg.distanceKm;
      driveMin += endLeg.durationMin;
      elapsed += endLeg.durationMin;
      stops.push({ type: 'end', idx: -1, legKm: round2(endLeg.distanceKm), legMin: Math.round(endLeg.durationMin), etaMin: Math.round(elapsed) });
      if (conservativeReturn) {
        returnLeg = { distanceKm: baseKm, durationMin: baseMin };
      }
    }

    const totalCheckTime = elapsed + (freeMode ? returnLeg.durationMin : 0);
    if (totalCheckTime > latestOffset) {
      if (failInfo) {
        failInfo.reason = `超过最晚到达时间 ${c.latestArrival}`;
        failInfo.code = 'latestArrival';
        failInfo.need = Math.ceil(totalCheckTime - latestOffset);
      }
      return null;
    }
    const totalKm = km;
    const detourKm = freeMode ? 0 : Math.max(0, round2(totalKm - baseKm));
    const detourMin = freeMode ? 0 : Math.max(0, Math.round(driveMin - baseMin));
    if (!freeMode && detourKm > c.maxDetourKm) {
      if (failInfo) {
        failInfo.reason = `绕路 ${detourKm}km 超过上限 ${c.maxDetourKm}km`;
        failInfo.code = 'detour';
        failInfo.need = detourKm;
      }
      return null;
    }
    const returnKm = conservativeReturn ? round2(returnLeg.distanceKm) : 0;
    const returnMin = conservativeReturn ? Math.round(returnLeg.durationMin) : 0;
    const returnCost = conservativeReturn ? round2(returnLeg.distanceKm * costPerKm) : 0;
    const effectiveKm = round2(totalKm + returnKm);
    if (c.maxTotalKm > 0 && effectiveKm > c.maxTotalKm) {
      if (failInfo) {
        failInfo.reason = `总里程 ${effectiveKm}km 超过上限 ${c.maxTotalKm}km`;
        failInfo.code = 'totalKm';
        failInfo.need = effectiveKm;
      }
      return null;
    }

    const orderIdxs = [...counts.keys()].sort((a, b) => a - b);
    const elecFull = round2(totalKm * costPerKm);
    const elecInc = round2(detourKm * costPerKm);
    const effectiveTimeMin = Math.round(elapsed + returnMin);
    const netFull = round2(priceSum - feeSum - hwSum - elecFull - returnCost);
    const netIncremental = freeMode ? netFull : round2(priceSum - feeSum - hwSum - elecInc - returnCost);
    const hours = Math.max(effectiveTimeMin, 1) / 60;
    const hourly = totalKm <= 0 ? 0 : round2(netFull / hours);
    const perKm = effectiveKm > 0 ? round2(netFull / effectiveKm) : 0;

    const plan = {
      orderIdxs,
      ordersCount: orderIdxs.length,
      pax: paxSum,
      seatsLeft: Math.max(0, c.seats - maxOnboard),
      stops,
      totalKm: effectiveKm,
      returnKm,
      returnMin,
      detourKm,
      detourMin,
      driveMin: Math.round(driveMin),
      waitMin,
      totalTimeMin: effectiveTimeMin,
      priceSum: round2(priceSum),
      feeSum: round2(feeSum),
      hwSelf: round2(hwSum),
      tollRisk: hasTollRisk,
      elecFull,
      elecInc,
      returnCost,
      netFull,
      netIncremental,
      hourly,
      perKm,
      paxDelays,
      maxPaxDelayMin,
      lateList: [],
      lateTotal: 0,
      verdict: netFull <= 0 ? 'bad' : totalKm <= 0 || hourly < c.minHourly ? 'fair' : 'good',
    };
    plan.score = scoreOf(plan, c.objective);
    return plan;
  }

  // 逐单预筛：把单跑就不可行的单排除，并留下单跑方案给后续排序用
  for (const cd of viable) {
    const fail = {};
    const single = evalSeq(
      [
        { type: 'pickup', gIdx: cd.gIdx },
        { type: 'dropoff', gIdx: cd.gIdx },
      ],
      fail,
    );
    if (!single) {
      result.excluded.push({ idx: cd.gIdx, reason: fail.reason || '不满足约束', code: fail.code, need: fail.need });
      cd.dead = true;
    } else {
      cd.single = single;
    }
  }
  const alive = viable.filter((cd) => !cd.dead);
  result.stats.feasible = alive.length;

  // 辅助：根据排除记录生成放宽建议
  function buildExcludeSuggestions() {
    const out = [];
    const byCode = (code) => result.excluded.filter((e) => e.code === code);
    const detours = byCode('detour').map((e) => e.need).filter(Number.isFinite);
    if (detours.length) {
      const minD = Math.min(...detours);
      const target = Math.ceil(minD);
      out.push({
        key: 'maxDetourKm',
        value: target,
        label: `最大绕路放宽到 ${target}km（当前 ${c.maxDetourKm}km，差 +${round2(minD - c.maxDetourKm)}km）`,
      });
    }
    const kms = byCode('totalKm').map((e) => e.need).filter(Number.isFinite);
    if (kms.length) {
      const minK = Math.min(...kms);
      const target = Math.ceil(minK);
      out.push({
        key: 'maxTotalKm',
        value: target,
        label: `最大总里程放宽到 ${target}km（当前 ${c.maxTotalKm}km）`,
      });
    }
    const arrivals = byCode('latestArrival').map((e) => e.need).filter(Number.isFinite);
    if (arrivals.length && latestMin !== null) {
      const minOver = Math.min(...arrivals);
      const newMin = (latestMin + minOver) % 1440;
      const hhmm = `${String(Math.floor(newMin / 60)).padStart(2, '0')}:${String(newMin % 60).padStart(2, '0')}`;
      out.push({
        key: 'latestArrival',
        value: hhmm,
        label: `最晚到达放宽 ${minOver} 分钟到 ${hhmm}`,
      });
    }
    const lates = byCode('late').map((e) => e.need).filter(Number.isFinite);
    if (lates.length) {
      const minLate = Math.min(...lates);
      const target = Math.ceil(minLate / 5) * 5;
      out.push({
        key: 'timeWindowMin',
        value: target,
        label: `时间窗宽容放宽到 ${target} 分钟（当前 ${c.timeWindowMin} 分钟）`,
      });
    }
    if (byCode('avoidDriverToll').length) {
      out.push({
        key: 'avoidDriverToll',
        value: false,
        label: `关闭「不接车主出高速费」（有 ${byCode('avoidDriverToll').length} 单因此被排除）`,
      });
    }
    return out;
  }

  if (!alive.length) {
    result.suggestions = buildExcludeSuggestions();
    return result;
  }

  // 「独享」单独占整趟：不能和其他单拼，只作为单跑方案参与；组合只在「愿拼/未指定」单里找
  const lockedAll = orders.map((o, i) => (o.locked || o.status === 'locked' ? i : -1)).filter((i) => i >= 0);
  const lockedSet = new Set(lockedAll);
  // 如果有已锁定订单被预筛淘汰，直接提示并返回空方案
  const deadLocked = lockedAll.filter((g) => !alive.some((cd) => cd.gIdx === g));
  if (deadLocked.length) {
    result.warnings.push(`已锁定的订单（${deadLocked.map((g) => `${g + 1}号单`).join('、')}）不满足当前约束，请先放宽约束或取消锁定`);
    return result;
  }

  const sharedAlive = alive.filter((cd) => !cd.exclusive);
  const lockedExclusive = alive.filter((cd) => cd.locked && cd.exclusive);

  const plansMap = new Map(); // "1,3" -> plan（同一订单集合取最优序列）
  const better = (a, b) => a.score > b.score || (a.score === b.score && (a.netFull > b.netFull || (a.netFull === b.netFull && a.hourly > b.hourly)));
  function addPlan(plan) {
    if (!plan) return;
    if (plan.orderIdxs.length > maxOrders) return;
    for (const lg of lockedAll) {
      if (!plan.orderIdxs.includes(lg)) return;
    }
    const key = plan.orderIdxs.join(',');
    const old = plansMap.get(key);
    if (!old || better(plan, old)) plansMap.set(key, plan);
  }

  // 计算仅含已锁定订单的基准方案（用于"多接这一单值不值"增量分析）
  let lockedBaseSeq = [];
  let lockedBasePlan = null;
  if (lockedAll.length) {
    if (lockedExclusive.length) {
      if (lockedAll.length === 1) {
        lockedBasePlan = lockedExclusive[0].single;
        addPlan(lockedBasePlan);
      } else {
        result.warnings.push('已锁定订单中包含「独享」单，无法与其他锁定单拼单');
        return result;
      }
    } else {
      const paxOf = (g) => candByG.get(g).pax;
      const seqs = enumerateSequences(lockedAll, paxOf, c.seats);
      for (const seq of seqs) {
        const pl = evalSeq(seq);
        if (pl && (!lockedBasePlan || better(pl, lockedBasePlan))) {
          lockedBasePlan = pl;
          lockedBaseSeq = seq;
        }
      }
      if (!lockedBasePlan) {
        result.warnings.push('已锁定的多笔订单无法同时满足当前绕路/座位/时间约束');
        return result;
      }
      result.lockedBase = lockedBasePlan;
      addPlan(lockedBasePlan);
    }
  }

  // 没有锁定单时，独享单可以各自作为单跑方案参与排名
  if (!lockedAll.length) {
    for (const cd of alive) {
      if (cd.exclusive) addPlan(cd.single);
    }
  }

  if (!lockedExclusive.length) {
    if (sharedAlive.length <= MAX_EXACT) {
      // ---------- 精确枚举（只在可拼单里找组合）----------
      result.stats.mode = 'exact';
      const m = sharedAlive.length;
      const paxOf = (g) => candByG.get(g).pax;
      for (let mask = 1; mask < 1 << m; mask++) {
        const gs = [];
        let paxSum = 0;
        for (let i = 0; i < m; i++) {
          if (mask & (1 << i)) {
            gs.push(sharedAlive[i].gIdx);
            paxSum += sharedAlive[i].pax;
          }
        }
        if (gs.length > maxOrders || paxSum > c.seats) continue;
        if (lockedAll.length && lockedAll.some((lg) => !gs.includes(lg))) continue;
        const seqs = enumerateSequences(gs, paxOf, c.seats);
        for (const seq of seqs) {
          addPlan(evalSeq(seq));
        }
      }
    } else {
      // ---------- beam search（> 8 单可拼单）----------
      result.stats.mode = 'beam';
      const freeShared = sharedAlive.filter((cd) => !lockedSet.has(cd.gIdx));
      const sorted = [...freeShared].sort((a, b) => b.single.score - a.single.score || a.gIdx - b.gIdx);
      const stateScore = (s) => (s.plan ? s.plan.score : 0);
      const initState = lockedBasePlan ? { seq: lockedBaseSeq, plan: lockedBasePlan } : { seq: [], plan: null };
      let beam = [initState];
      const seenPlans = new Map(); // 所有出现过的可行方案（按订单集合去重取最优）
      if (lockedBasePlan) seenPlans.set(lockedBasePlan.orderIdxs.join(','), lockedBasePlan);

      for (const cd of sorted) {
        const next = new Map(); // key(orderIdxs) -> state
        const putState = (st) => {
          const key = st.plan ? st.plan.orderIdxs.join(',') : '';
          const old = next.get(key);
          if (!old || stateScore(st) > stateScore(old)) next.set(key, st);
        };
        for (const st of beam) putState(st); // 分支一：跳过这一单
        for (const st of beam) {
          const count = st.plan ? st.plan.orderIdxs.length : 0;
          if (count >= maxOrders) continue;
          const seq = st.seq;
          const L = seq.length;
          // 分支二：把这一单插进当前接送序列的任意合法位置（上车位 p，下车位 q > p）
          for (let p = 0; p <= L; p++) {
            for (let q = p + 1; q <= L + 1; q++) {
              const ns = [
                ...seq.slice(0, p),
                { type: 'pickup', gIdx: cd.gIdx },
                ...seq.slice(p, q - 1),
                { type: 'dropoff', gIdx: cd.gIdx },
                ...seq.slice(q - 1),
              ];
              // 容量检查
              let onboard = 0;
              let ok = true;
              for (const ev of ns) {
                onboard += ev.type === 'pickup' ? candByG.get(ev.gIdx).pax : -candByG.get(ev.gIdx).pax;
                if (onboard > c.seats) {
                  ok = false;
                  break;
                }
              }
              if (!ok) continue;
              const plan = evalSeq(ns);
              if (!plan) continue;
              if (plan.orderIdxs.length > maxOrders) continue;
              putState({ seq: ns, plan });
              const key = plan.orderIdxs.join(',');
              const old = seenPlans.get(key);
              if (!old || better(plan, old)) seenPlans.set(key, plan);
            }
          }
        }
        beam = [...next.values()].sort((a, b) => stateScore(b) - stateScore(a)).slice(0, BEAM_WIDTH);
        // 保留基准状态（空或仅锁定单），保证后面的单还有机会从头搭上
        const baseKey = initState.plan ? initState.plan.orderIdxs.join(',') : '';
        if (!beam.some((s) => (s.plan ? s.plan.orderIdxs.join(',') : '') === baseKey)) {
          if (beam.length < BEAM_WIDTH) beam.push(initState);
          else beam[beam.length - 1] = initState;
        }
      }
      for (const plan of seenPlans.values()) addPlan(plan);
    }
  }

  // 最终过滤（最少总利润）并按目标函数排序；有锁定基准时附加「多接这一单值不值」增量分析
  const allCandidatePlans = [...plansMap.values()];
  const plans = allCandidatePlans.filter((p) => p.netFull >= c.minProfit);
  if (!plans.length) {
    if (allCandidatePlans.length && c.minProfit > 0) {
      const bestNet = Math.max(...allCandidatePlans.map((p) => p.netFull));
      const gap = round2(c.minProfit - bestNet);
      const target = Math.max(0, Math.floor(bestNet));
      result.suggestions.push({
        key: 'minProfit',
        value: target,
        label: `距离最低利润还差 ¥${gap}，将「最少总利润」调为 ¥${target} 即可有解（最高 ¥${round2(bestNet)}）`,
      });
    }
    for (const s of buildExcludeSuggestions()) result.suggestions.push(s);
  }
  if (lockedBasePlan) {
    for (const p of plans) {
      const addedIdxs = p.orderIdxs.filter((g) => !lockedSet.has(g));
      if (!addedIdxs.length) continue;
      const netDiff = round2(p.netFull - lockedBasePlan.netFull);
      const kmDiff = round2(p.totalKm - lockedBasePlan.totalKm);
      const minDiff = Math.round(p.totalTimeMin - lockedBasePlan.totalTimeMin);
      const incHourly = minDiff > 0 ? round2((netDiff / minDiff) * 60) : 0;
      let lockedMaxDelayMin = 0;
      for (const lg of lockedAll) {
        const d = (p.paxDelays?.[lg] || 0) - (lockedBasePlan.paxDelays?.[lg] || 0);
        if (d > lockedMaxDelayMin) lockedMaxDelayMin = d;
      }
      p.delta = {
        addedIdxs,
        netDiff,
        kmDiff,
        minDiff,
        incHourly,
        lockedMaxDelayMin,
        seatsLeft: p.seatsLeft,
      };
    }
  }
  plans.sort((a, b) => b.score - a.score || b.netFull - a.netFull || b.hourly - a.hourly);
  result.plans = plans.slice(0, maxResults);
  return result;
}
