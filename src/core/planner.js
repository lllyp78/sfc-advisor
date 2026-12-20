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
    stats: { candidates: n, feasible: 0, mode: 'exact', objective: c.objective },
  };
  if (n === 0) return result;
  if (n > 60) throw new Error('候选订单太多（最多 60 单）');

  const costPerKm = num(settings.costPerKm, 0);
  const conservativeReturn = !!options.conservativeReturn;
  const maxResults = options.maxResults ?? 8;
  const tripStart = toMinOfDay(trip?.departTime);
  const latestMin = toMinOfDay(c.latestArrival);
  // 最晚到达：相对行程出发时间的最大分钟数（跨天修正：如 23:00 出发、最晚 02:00 到 → 180 分钟）
  let latestOffset = Infinity;
  if (tripStart !== null && latestMin !== null) {
    latestOffset = (((latestMin - tripStart) % 1440) + 1440) % 1440;
  }
  const maxOrders = c.maxOrders > 0 ? c.maxOrders : Infinity;

  const baseLeg = getLeg(0, 1);
  const baseKm = baseLeg.distanceKm;
  const baseMin = baseLeg.durationMin;

  // 单跑预筛：明显不可行的单直接排除并记原因
  const candByG = new Map(); // gIdx -> { gIdx, pax, price, fee, hwSelf, departMin }
  const viable = [];
  orders.forEach((o, gIdx) => {
    const pax = Number(o.passengers) || 1;
    const price = Number(o.price) || 0;
    if (price <= 0) {
      result.excluded.push({ idx: gIdx, reason: '未填价格' });
      return;
    }
    if (pax > c.seats) {
      result.excluded.push({ idx: gIdx, reason: `${pax} 人超过座位数 ${c.seats}` });
      return;
    }
    if (c.avoidDriverToll && (o.highwayBy === 'driver' || o.highwayBy === 'split')) {
      result.excluded.push({ idx: gIdx, reason: '高速费需车主承担（已设置不接受）' });
      return;
    }
    const cd = {
      gIdx,
      pax,
      price,
      fee: platformFee(o, settings),
      hwSelf: highwaySelfCost(o),
      departMin: toMinOfDay(o.departTime),
      departEndMin: toMinOfDay(o.departEnd),
      exclusive: o.seatType === 'exclusive', // 独享单：不能和其他单拼
    };
    candByG.set(gIdx, cd);
    viable.push(cd);
  });

  /**
   * 评估一个完整接送序列。不可行（晚到超宽容 / 超最晚到达 / 绕路超上限 / 超总里程）返回 null。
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
    let paxSum = 0;
    let priceSum = 0;
    let feeSum = 0;
    let hwSum = 0;
    const counts = new Map(); // gIdx -> 出现次数（上车时累加收入，下车时不计）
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
          if (failInfo) failInfo.reason = `预计晚到 ${wt.lateMin} 分钟（宽容 ${c.timeWindowMin} 分钟）`;
          return null;
        }
        if (!counts.has(ev.gIdx)) {
          counts.set(ev.gIdx, 1);
          priceSum += cd.price;
          feeSum += cd.fee;
          hwSum += cd.hwSelf;
          paxSum += cd.pax;
        }
      } else {
        onboard -= cd.pax;
      }
      stops.push(stop);
      cur = target;
    }

    const endLeg = getLeg(cur, 1);
    km += endLeg.distanceKm;
    driveMin += endLeg.durationMin;
    elapsed += endLeg.durationMin;
    stops.push({ type: 'end', idx: -1, legKm: round2(endLeg.distanceKm), legMin: Math.round(endLeg.durationMin), etaMin: Math.round(elapsed) });

    if (elapsed > latestOffset) {
      if (failInfo) failInfo.reason = `超过最晚到达时间 ${c.latestArrival}`;
      return null;
    }
    const totalKm = km;
    const detourKm = Math.max(0, round2(totalKm - baseKm));
    const detourMin = Math.max(0, Math.round(driveMin - baseMin));
    if (detourKm > c.maxDetourKm) {
      if (failInfo) failInfo.reason = `绕路 ${detourKm}km 超过上限 ${c.maxDetourKm}km`;
      return null;
    }
    if (c.maxTotalKm > 0 && totalKm > c.maxTotalKm) {
      if (failInfo) failInfo.reason = `总里程 ${round2(totalKm)}km 超过上限 ${c.maxTotalKm}km`;
      return null;
    }

    const orderIdxs = [...counts.keys()].sort((a, b) => a - b);
    const elecFull = round2(totalKm * costPerKm);
    const elecInc = round2(detourKm * costPerKm);
    const returnCost = conservativeReturn ? round2(baseKm * costPerKm) : 0;
    const netFull = round2(priceSum - feeSum - hwSum - elecFull - returnCost);
    const netIncremental = round2(priceSum - feeSum - hwSum - elecInc - returnCost);
    const hours = Math.max(elapsed, 1) / 60;
    const hourly = round2(netFull / hours);
    const perKm = totalKm > 0 ? round2(netFull / totalKm) : 0;

    const plan = {
      orderIdxs,
      ordersCount: orderIdxs.length,
      pax: paxSum,
      stops,
      totalKm: round2(totalKm),
      detourKm,
      detourMin,
      driveMin: Math.round(driveMin),
      waitMin,
      totalTimeMin: Math.round(elapsed),
      priceSum: round2(priceSum),
      feeSum: round2(feeSum),
      hwSelf: round2(hwSum),
      elecFull,
      elecInc,
      returnCost,
      netFull,
      netIncremental,
      hourly,
      perKm,
      lateList: [],
      lateTotal: 0,
      verdict: netFull <= 0 ? 'bad' : hourly < c.minHourly ? 'fair' : 'good',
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
      result.excluded.push({ idx: cd.gIdx, reason: fail.reason || '不满足约束' });
      cd.dead = true;
    } else {
      cd.single = single;
    }
  }
  const alive = viable.filter((cd) => !cd.dead);
  result.stats.feasible = alive.length;
  if (!alive.length) return result;

  // 「独享」单独占整趟：不能和其他单拼，只作为单跑方案参与；组合只在「愿拼/未指定」单里找
  const sharedAlive = alive.filter((cd) => !cd.exclusive);

  const plansMap = new Map(); // "1,3" -> plan（同一订单集合取最优序列）
  const better = (a, b) => a.score > b.score || (a.score === b.score && (a.netFull > b.netFull || (a.netFull === b.netFull && a.hourly > b.hourly)));
  function addPlan(plan) {
    if (!plan) return;
    if (plan.orderIdxs.length > maxOrders) return;
    const key = plan.orderIdxs.join(',');
    const old = plansMap.get(key);
    if (!old || better(plan, old)) plansMap.set(key, plan);
  }

  // 独享单：只能单独成单
  for (const cd of alive) {
    if (cd.exclusive) addPlan(cd.single);
  }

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
      const seqs = enumerateSequences(gs, paxOf, c.seats);
      for (const seq of seqs) {
        addPlan(evalSeq(seq));
      }
    }
  } else {
    // ---------- beam search（> 8 单可拼单）----------
    result.stats.mode = 'beam';
    const sorted = [...sharedAlive].sort((a, b) => b.single.score - a.single.score || a.gIdx - b.gIdx);
    const stateScore = (s) => (s.plan ? s.plan.score : 0);
    let beam = [{ seq: [], plan: null }]; // 空状态：还没接任何单
    const seenPlans = new Map(); // 所有出现过的可行方案（按订单集合去重取最优）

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
      // 空状态（还没接单）始终保留，保证后面的单还有机会作为起点
      if (!beam.some((s) => !s.plan)) {
        if (beam.length < BEAM_WIDTH) beam.push({ seq: [], plan: null });
        else beam[beam.length - 1] = { seq: [], plan: null };
      }
    }
    for (const plan of seenPlans.values()) addPlan(plan);
  }

  // 最终过滤（最少总利润）并按目标函数排序
  const plans = [...plansMap.values()].filter((p) => p.netFull >= c.minProfit);
  plans.sort((a, b) => b.score - a.score || b.netFull - a.netFull || b.hourly - a.hourly);
  result.plans = plans.slice(0, maxResults);
  return result;
}
