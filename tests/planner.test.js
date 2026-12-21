import { describe, it, expect } from 'vitest';
import { planCombos, readConstraints, enumerateSequences, BEAM_WIDTH } from '../src/core/planner.js';
import { mergeSettings, DEFAULT_SETTINGS } from '../src/core/defaults.js';

/**
 * 造一个 2D 平面世界（单位 km；1km = 1 分钟 → 60km/h）：
 * 行程起点 S=(0,0)，行程终点 E=(100,0)。
 * orders[i] 的坐标 [px, py, dx, dy]。
 */
function makeWorld(orders, baseSettings = {}) {
  const coords = [[0, 0], [100, 0]];
  for (const o of orders) coords.push([o.px, o.py], [o.dx, o.dy]);
  const dist = (i, j) => Math.hypot(coords[i][0] - coords[j][0], coords[i][1] - coords[j][1]);
  const getLeg = (a, b) => ({ distanceKm: dist(a, b), durationMin: dist(a, b) });
  const settings = mergeSettings({ ...DEFAULT_SETTINGS, seats: 3, maxDetourKm: 15, minHourly: 30, minProfit: 0, maxTotalKm: 0, maxOrders: 3, latestArrival: '', objective: 'net', avoidDriverToll: false, timeWindowMin: 30, stopBufferMin: 0, maxPaxDetourRatio: 0, ...baseSettings });
  const norm = orders.map((o) => ({ platform: 'didi', price: 50, passengers: 1, departTime: '', highwayFee: 0, highwayBy: 'passenger', ...o }));
  return { orders: norm, getLeg, settings };
}

const A = { px: 10, py: 0, dx: 60, dy: 0, price: 50 }; // 顺路 100km 净赚 33
const B = { px: 55, py: 0, dx: 95, dy: 0, price: 45 }; // 顺路 100km 净赚 28.5
const F = { px: 50, py: 30, dx: 50, dy: 30, price: 30 }; // 单跑绕路 16.6km

describe('readConstraints', () => {
  it('默认值来自 DEFAULT_SETTINGS', () => {
    const c = readConstraints(mergeSettings(DEFAULT_SETTINGS));
    expect(c.seats).toBe(3);
    expect(c.maxOrders).toBe(3);
    expect(c.minProfit).toBe(0);
    expect(c.maxTotalKm).toBe(0);
    expect(c.objective).toBe('net');
    expect(c.avoidDriverToll).toBe(false);
  });
  it('0 是合法值（maxOrders=0 表示不限），空串回退默认', () => {
    expect(readConstraints({ maxOrders: 0 }).maxOrders).toBe(0);
    expect(readConstraints({ maxOrders: '' }).maxOrders).toBe(3);
    expect(readConstraints({ maxOrders: '2' }).maxOrders).toBe(2);
    expect(readConstraints({ seats: 0 }).seats).toBe(3);
    expect(readConstraints({ objective: 'hourly' }).objective).toBe('hourly');
    expect(readConstraints({ objective: 'xxx' }).objective).toBe('net');
    expect(readConstraints({ latestArrival: '23:30' }).latestArrival).toBe('23:30');
    expect(readConstraints({ latestArrival: 'xx' }).latestArrival).toBe('');
  });
});

describe('enumerateSequences', () => {
  it('2 单 1 人 3 座 → 6 种合法序列', () => {
    expect(enumerateSequences([0, 1], () => 1, 3).length).toBe(6);
  });
  it('3 单 1 人 3 座 → 90 种', () => {
    expect(enumerateSequences([0, 1, 2], () => 1, 3).length).toBe(90);
  });
  it('每个乘客先上后下', () => {
    for (const seq of enumerateSequences([0, 1, 2], () => 1, 3)) {
      for (const g of [0, 1, 2]) {
        const p = seq.findIndex((e) => e.gIdx === g && e.type === 'pickup');
        const d = seq.findIndex((e) => e.gIdx === g && e.type === 'dropoff');
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThan(d);
      }
    }
  });
});

describe('planCombos 精确路径（≤8 单）', () => {
  it('两单顺路：最优组合是两单一起，顺序 接A→接B→送A→送B，数值与旧优化器一致', () => {
    const w = makeWorld([A, B]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.stats.mode).toBe('exact');
    expect(r.plans.length).toBe(3); // A / B / A+B
    const best = r.plans[0];
    expect(best.orderIdxs).toEqual([0, 1]);
    expect(best.totalKm).toBeCloseTo(100, 1);
    expect(best.detourKm).toBeCloseTo(0, 1);
    expect(best.totalTimeMin).toBe(100);
    expect(best.priceSum).toBe(95);
    expect(best.feeSum).toBe(9.5);
    expect(best.elecFull).toBe(12);
    expect(best.netFull).toBe(73.5);
    expect(best.netIncremental).toBe(85.5); // 95-9.5-0
    expect(best.hourly).toBeCloseTo(44.1, 1);
    const seq = best.stops.filter((s) => s.type !== 'end').map((s) => `${s.type}:${s.idx}`);
    expect(seq).toEqual(['pickup:0', 'pickup:1', 'dropoff:0', 'dropoff:1']);
    expect(best.stops[best.stops.length - 1].type).toBe('end');
    expect(best.verdict).toBe('good');
  });

  it('单跑结果与旧定价口径一致：A 单 netFull=33、netIncremental=45、时薪 19.8', () => {
    const w = makeWorld([A]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(1);
    const p = r.plans[0];
    expect(p.netFull).toBeCloseTo(33, 1);
    expect(p.netIncremental).toBeCloseTo(45, 1);
    expect(p.totalTimeMin).toBe(100);
    expect(p.hourly).toBeCloseTo(19.8, 1);
    expect(p.verdict).toBe('fair'); // 时薪 19.8 < 30
  });

  it('maxOrders=1 → 只能单选', () => {
    const w = makeWorld([A, B], { maxOrders: 1 });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(2);
    expect(r.plans.every((p) => p.orderIdxs.length === 1)).toBe(true);
    expect(r.plans[0].orderIdxs).toEqual([0]); // A 33 > B 28.5
  });

  it('minProfit=40 → 只留组合（73.5），单跑被过滤', () => {
    const w = makeWorld([A, B], { minProfit: 40 });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(1);
    expect(r.plans[0].orderIdxs).toEqual([0, 1]);
  });

  it('单跑绕路超上限 → 排除并给出原因', () => {
    const w = makeWorld([A, F]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.every((p) => !p.orderIdxs.includes(1))).toBe(true);
    const ex = r.excluded.find((e) => e.idx === 1);
    expect(ex).toBeTruthy();
    expect(ex.reason).toContain('绕路');
    expect(r.stats.feasible).toBe(1);
  });

  it('maxTotalKm：总里程超上限全部排除', () => {
    const w = makeWorld([A], { maxTotalKm: 90 });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(0);
    expect(r.excluded[0].reason).toContain('总里程');
  });

  it('avoidDriverToll：车主承担/平摊的单被排除，乘客承担保留', () => {
    const w = makeWorld([
      { ...A, highwayFee: 50, highwayBy: 'driver' },
      { ...B, highwayFee: 50, highwayBy: 'split' },
      { ...A, price: 60, highwayFee: 50, highwayBy: 'passenger' },
    ], { avoidDriverToll: true });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.excluded.map((e) => e.idx).sort()).toEqual([0, 1]);
    expect(r.excluded[0].reason).toContain('高速费');
    expect(r.plans.every((p) => !p.orderIdxs.includes(0) && !p.orderIdxs.includes(1))).toBe(true);
    expect(r.plans.some((p) => p.orderIdxs.includes(2))).toBe(true);
  });

  it('不开启 avoidDriverToll 时车主承担的单正常参与（成本计入）', () => {
    const w = makeWorld([{ ...A, highwayFee: 20, highwayBy: 'driver' }]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(1);
    expect(r.plans[0].hwSelf).toBe(20);
    expect(r.plans[0].netFull).toBeCloseTo(33 - 20, 1);
  });

  it('objective：net 优先 vs hourly 优先 排序不同', () => {
    // P1：净赚高但等待久（时薪低）；P2：净赚低但无等待（时薪高）
    const P1 = { px: 0, py: 0, dx: 95, dy: 0, price: 105, departTime: '10:00' }; // 08:00 到点 → 等 120 分
    const P2 = { px: 0, py: 0, dx: 95, dy: 0, price: 70, departTime: '' };
    const wNet = makeWorld([P1, P2], { maxOrders: 1, objective: 'net' });
    const rNet = planCombos({ trip: { departTime: '08:00' }, orders: wNet.orders, getLeg: wNet.getLeg, settings: wNet.settings });
    expect(rNet.plans[0].orderIdxs).toEqual([0]); // P1 净赚 82.5 > 50
    const wHour = makeWorld([P1, P2], { maxOrders: 1, objective: 'hourly' });
    const rHour = planCombos({ trip: { departTime: '08:00' }, orders: wHour.orders, getLeg: wHour.getLeg, settings: wHour.settings });
    expect(rHour.plans[0].orderIdxs).toEqual([1]); // P2 时薪 30 > 22.5
    expect(rHour.plans[0].hourly).toBeGreaterThan(rHour.plans[1].hourly);
  });

  it('objective=perKm：按每公里净赚排序', () => {
    const w = makeWorld([A, F], { objective: 'perKm', maxDetourKm: 30 });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    for (let i = 1; i < r.plans.length; i++) {
      expect(r.plans[i - 1].perKm).toBeGreaterThanOrEqual(r.plans[i].perKm);
    }
  });

  it('latestArrival：最晚到达早于正常到达 → 全部排除并给原因', () => {
    const w = makeWorld([A], { latestArrival: '09:00' }); // 08:00 出发，正常 09:40 到
    const r = planCombos({ trip: { departTime: '08:00' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(0);
    expect(r.excluded[0].reason).toContain('最晚到达');
  });

  it('latestArrival：放宽到 10:00 → 可行；跨天（23:00 出发，最晚 01:00）也生效', () => {
    const w = makeWorld([A], { latestArrival: '10:00' });
    const r = planCombos({ trip: { departTime: '08:00' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(1);

    const w2 = makeWorld([A], { latestArrival: '01:00' }); // 23:00 出发 → 允许 120 分钟
    const r2 = planCombos({ trip: { departTime: '23:00' }, orders: w2.orders, getLeg: w2.getLeg, settings: w2.settings });
    expect(r2.plans.length).toBe(1); // 100 分钟 ≤ 120
    const w3 = makeWorld([A], { latestArrival: '00:30' }); // 允许 90 分钟
    const r3 = planCombos({ trip: { departTime: '23:00' }, orders: w3.orders, getLeg: w3.getLeg, settings: w3.settings });
    expect(r3.plans.length).toBe(0);
  });

  it('组合里会晚到 → 该组合不可行（单跑可行）', () => {
    const L1 = { px: 10, py: 30, dx: 15, dy: 30, price: 60, departTime: '' }; // 单跑绕路 26.7km（上限设 30）
    const L2 = { px: 50, py: 0, dx: 60, dy: 0, price: 40, departTime: '09:05' };
    const w = makeWorld([L1, L2], { maxDetourKm: 30, timeWindowMin: 10 });
    const trip = { departTime: '08:00' };
    // 单独 L2：到达 08:50，等 15 分钟 → 可行
    const rSingle = planCombos({ trip, orders: [w.orders[1]], getLeg: (a, b) => w.getLeg(a, b), settings: w.settings });
    expect(rSingle.plans.length).toBe(1);
    // 两单一起：先接 L1 绕路后到 L2 上车点约 09:21 → 晚 16 分 > 宽容 10 → 组合不可行
    const r = planCombos({ trip, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.some((p) => p.orderIdxs.length === 2)).toBe(false);
    expect(r.plans.some((p) => p.orderIdxs.join() === '0')).toBe(true);
    expect(r.plans.some((p) => p.orderIdxs.join() === '1')).toBe(true);
  });

  it('晚到超宽容的单在预筛阶段被排除并给原因', () => {
    const Late = { ...A, departTime: '07:00' }; // 08:10 到 → 晚 70 分 > 30
    const w = makeWorld([Late]);
    const r = planCombos({ trip: { departTime: '08:00' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(0);
    expect(r.excluded[0].reason).toContain('晚到');
  });

  it('人数超座位、未填价格 → 排除并给原因', () => {
    const w = makeWorld([{ ...A, passengers: 4 }, { ...B, price: 0 }]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBe(0);
    expect(r.excluded.find((e) => e.idx === 0).reason).toContain('座位');
    expect(r.excluded.find((e) => e.idx === 1).reason).toContain('价格');
  });

  it('跨城保守口径：返程空驶扣基准里程电费', () => {
    const w = makeWorld([A]);
    const p1 = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings }).plans[0];
    const p2 = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings, options: { conservativeReturn: true } }).plans[0];
    expect(p1.netFull - p2.netFull).toBeCloseTo(100 * 0.12, 1);
  });
});

describe('planCombos beam search（>8 单）', () => {
  // 12 笔顺路单：沿 0→100 线分布，全部 detour=0
  const positions = [5, 12, 20, 28, 35, 42, 50, 58, 66, 74, 82, 90];
  const many = positions.map((x) => ({ px: x, py: 0, dx: Math.min(100, x + 8), dy: 0, price: 20 }));

  it('12 单在 3 座 / 最多 3 单约束下：beam 模式，最优方案 3 单，约束全部满足', () => {
    const w = makeWorld(many, { seats: 3, maxOrders: 3 });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.stats.mode).toBe('beam');
    expect(r.stats.candidates).toBe(12);
    expect(r.plans.length).toBeGreaterThan(0);
    const best = r.plans[0];
    expect(best.ordersCount).toBe(3);
    expect(best.orderIdxs.length).toBe(3);
    expect(best.netFull).toBeCloseTo(3 * 20 - 3 * 2 - 100 * 0.12, 1); // 60-6-12=42
    for (const p of r.plans) {
      expect(p.ordersCount).toBeLessThanOrEqual(3);
      expect(p.pax).toBeLessThanOrEqual(3);
      expect(p.detourKm).toBeLessThanOrEqual(15);
      // 每个订单先上后下
      for (const g of p.orderIdxs) {
        const pick = p.stops.findIndex((s) => s.type === 'pickup' && s.idx === g);
        const drop = p.stops.findIndex((s) => s.type === 'dropoff' && s.idx === g);
        expect(pick).toBeGreaterThanOrEqual(0);
        expect(pick).toBeLessThan(drop);
      }
      expect(p.stops[p.stops.length - 1].type).toBe('end');
    }
    for (let i = 1; i < r.plans.length; i++) {
      expect(r.plans[i - 1].netFull).toBeGreaterThanOrEqual(r.plans[i].netFull);
    }
    // 订单集合不重复
    const keys = r.plans.map((p) => p.orderIdxs.join(','));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('maxOrders=2 → 最多 2 单', () => {
    const w = makeWorld(many, { seats: 3, maxOrders: 2 });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.stats.mode).toBe('beam');
    expect(r.plans.every((p) => p.orderIdxs.length <= 2)).toBe(true);
    expect(r.plans[0].orderIdxs.length).toBe(2);
  });

  it('30 单也能在合理时间内算完，且可行性差的单被排除', () => {
    const orders30 = Array.from({ length: 30 }, (_, i) => ({
      px: 3 + i * 3,
      py: 0,
      dx: Math.min(99, 9 + i * 3),
      dy: 0,
      price: 15 + (i % 5) * 3,
      passengers: 1,
    }));
    orders30.push({ px: 50, py: 40, dx: 50, dy: 40, price: 100 }); // 绕路大
    orders30.push({ px: 50, py: 0, dx: 60, dy: 0, price: 0 }); // 没价格
    const w = makeWorld(orders30, { seats: 3, maxOrders: 3 });
    const t0 = Date.now();
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    const ms = Date.now() - t0;
    expect(r.stats.mode).toBe('beam');
    expect(r.plans.length).toBeGreaterThan(0);
    expect(r.plans[0].ordersCount).toBe(3);
    expect(r.excluded.some((e) => e.idx === 30 && e.reason.includes('绕路'))).toBe(true);
    expect(r.excluded.some((e) => e.idx === 31 && e.reason.includes('价格'))).toBe(true);
    expect(ms).toBeLessThan(3000);
    console.log('[planner] 30 单求解耗时', ms, 'ms, plans:', r.plans.length);
  });

  it('minProfit 过滤在 beam 模式下也生效', () => {
    const w = makeWorld(many, { seats: 3, maxOrders: 3, minProfit: 40 });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.length).toBeGreaterThan(0);
    expect(r.plans.every((p) => p.netFull >= 40)).toBe(true);
    expect(r.plans.every((p) => p.orderIdxs.length === 3)).toBe(true);
  });

  it('BEAM_WIDTH 是正整数', () => {
    expect(BEAM_WIDTH).toBeGreaterThanOrEqual(10);
  });
});

describe('planCombos：愿拼 / 独享', () => {
  const A = { px: 10, py: 0, dx: 60, dy: 0, price: 50 };
  const B = { px: 55, py: 0, dx: 95, dy: 0, price: 45 };

  it('独享单只能单独成单，不能和其他单拼', () => {
    const w = makeWorld([{ ...A, seatType: 'exclusive' }, B]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.some((p) => p.orderIdxs.join() === '0')).toBe(true); // 独享单自己可行
    expect(r.plans.some((p) => p.orderIdxs.join() === '1')).toBe(true); // 另一单自己可行
    expect(r.plans.some((p) => p.orderIdxs.length === 2)).toBe(false); // 不能一起
    expect(r.plans.every((p) => !(p.orderIdxs.includes(0) && p.orderIdxs.length > 1))).toBe(true);
  });

  it('愿拼单之间可以拼；独享不参与组合', () => {
    const C = { px: 20, py: 0, dx: 70, dy: 0, price: 40, seatType: 'share' };
    const w = makeWorld([{ ...A, seatType: 'exclusive' }, { ...B, seatType: 'share' }, C]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.some((p) => p.orderIdxs.join() === '1,2')).toBe(true); // 两个愿拼组合
    expect(r.plans.every((p) => !(p.orderIdxs.includes(0) && p.orderIdxs.length > 1))).toBe(true);
  });

  it('只有独享单时也能出单跑方案（exact 模式不报错）', () => {
    const w = makeWorld([{ ...A, seatType: 'exclusive' }]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.stats.mode).toBe('exact');
    expect(r.plans.length).toBe(1);
    expect(r.plans[0].orderIdxs).toEqual([0]);
  });

  it('>8 单 beam 模式下，独享单仍只单独成单、不混进组合', () => {
    const positions = [5, 12, 20, 28, 35, 42, 50, 58, 66, 74, 82, 90];
    const many = positions.map((x, i) => ({
      px: x, py: 0, dx: Math.min(100, x + 8), dy: 0, price: 20,
      seatType: i === 0 ? 'exclusive' : 'share',
    }));
    const w = makeWorld(many, { seats: 3, maxOrders: 3 });
    // maxResults 放宽，确认独享单单跑方案也在结果集合里（默认 Top 8 会被高分三单组合挤掉）
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings, options: { maxResults: 200 } });
    expect(r.stats.mode).toBe('beam');
    expect(r.plans.every((p) => !(p.orderIdxs.includes(0) && p.orderIdxs.length > 1))).toBe(true);
    expect(r.plans.some((p) => p.orderIdxs.join() === '0')).toBe(true); // 独享单单跑也在候选里
    expect(r.plans[0].ordersCount).toBe(3); // 最优仍是 3 个愿拼单
    expect(r.plans[0].orderIdxs.includes(0)).toBe(false);
  });
});

describe('planCombos：出发时间段 [departTime, departEnd]', () => {
  it('到达早于窗口开始 → 等待；窗口内 → 不等不晚', () => {
    // trip 08:00；P 在 10km 处 → 08:10 到
    const o1 = { px: 10, py: 0, dx: 60, dy: 0, price: 50, departTime: '08:20', departEnd: '08:40' };
    const w1 = makeWorld([o1]);
    const r1 = planCombos({ trip: { departTime: '08:00' }, orders: w1.orders, getLeg: w1.getLeg, settings: w1.settings });
    expect(r1.plans.length).toBe(1);
    expect(r1.plans[0].waitMin).toBe(10);
    expect(r1.plans[0].totalTimeMin).toBe(110);

    const o2 = { ...o1, departTime: '08:05', departEnd: '08:25' };
    const w2 = makeWorld([o2]);
    const r2 = planCombos({ trip: { departTime: '08:00' }, orders: w2.orders, getLeg: w2.getLeg, settings: w2.settings });
    expect(r2.plans[0].waitMin).toBe(0);
    expect(r2.plans[0].totalTimeMin).toBe(100);
  });

  it('到达晚于窗口结束：宽容内可接受，超过宽容判不可行并给原因', () => {
    const o = { px: 10, py: 0, dx: 60, dy: 0, price: 50, departTime: '07:50', departEnd: '07:55' };
    // 08:10 到 → 晚 15；宽容 30 → 可行
    const w1 = makeWorld([o], { timeWindowMin: 30 });
    const r1 = planCombos({ trip: { departTime: '08:00' }, orders: w1.orders, getLeg: w1.getLeg, settings: w1.settings });
    expect(r1.plans.length).toBe(1);
    expect(r1.plans[0].waitMin).toBe(0);
    // 宽容 10 → 晚 15 > 10 → 排除
    const w2 = makeWorld([o], { timeWindowMin: 10 });
    const r2 = planCombos({ trip: { departTime: '08:00' }, orders: w2.orders, getLeg: w2.getLeg, settings: w2.settings });
    expect(r2.plans.length).toBe(0);
    expect(r2.excluded[0].reason).toContain('晚到');
  });
});

describe('planCombos：载客等待上限 & 零金额车主高速费', () => {
  it('车上已有乘客时，接下一单干等超过 maxOnboardWaitMin → 该组合不可行', () => {
    const o1 = { px: 0, py: 0, dx: 95, dy: 0, price: 100, departTime: '13:35', departEnd: '13:50' };
    const o2 = { px: 0, py: 0, dx: 95, dy: 0, price: 95, departTime: '16:15', departEnd: '16:30' };
    // 默认 maxOnboardWaitMin=20：13:35 接 o1 后带着乘客干等 160 分钟接 o2 → 不可拼，只能各自单跑
    const w = makeWorld([o1, o2], { maxOnboardWaitMin: 20 });
    const r = planCombos({ trip: { departTime: '13:30' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.plans.some((p) => p.orderIdxs.length === 2)).toBe(false);
    expect(r.plans.some((p) => p.orderIdxs.join() === '0')).toBe(true);
    expect(r.plans.some((p) => p.orderIdxs.join() === '1')).toBe(true);

    // 设为 0（不限）时允许拼
    const w0 = makeWorld([o1, o2], { maxOnboardWaitMin: 0 });
    const r0 = planCombos({ trip: { departTime: '13:30' }, orders: w0.orders, getLeg: w0.getLeg, settings: w0.settings });
    expect(r0.plans.some((p) => p.orderIdxs.length === 2)).toBe(true);
  });

  it('avoidDriverToll 对 highwayFee=0 的“不出高速费”单也生效', () => {
    const w = makeWorld([
      { ...A, highwayFee: 0, highwayBy: 'driver' },
      { ...B, highwayFee: 0, highwayBy: 'passenger' },
    ], { avoidDriverToll: true });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.excluded.map((e) => e.idx)).toEqual([0]);
    expect(r.plans.every((p) => !p.orderIdxs.includes(0))).toBe(true);
  });
});

describe('planCombos：Phase 1 & 2（锁定已接单 / 增量收益 / 跨日期 / 乘客体验 / 缓冲）', () => {
  it('锁定已接单：所有方案必含锁定单，且给出加单增量分析 delta', () => {
    const L = { px: 10, py: 0, dx: 60, dy: 0, price: 60, locked: true };
    const C = { px: 55, py: 0, dx: 95, dy: 0, price: 50 };
    const w = makeWorld([L, C]);
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.lockedBase).toBeTruthy();
    expect(r.plans.length).toBe(2); // [0,1] 和 [0]，不包含单独 [1]
    expect(r.plans.every((p) => p.orderIdxs.includes(0))).toBe(true);
    const combo = r.plans.find((p) => p.orderIdxs.length === 2);
    expect(combo.delta).toBeTruthy();
    expect(combo.delta.addedIdxs).toEqual([1]);
    expect(combo.delta.netDiff).toBeCloseTo(45, 1); // 50 - 5 服务费（零绕路）
    expect(combo.delta.seatsLeft).toBe(1);
  });

  it('跨日期：今天白天的行程自动排除明天订单；21:00 后跨夜允许', () => {
    const tm = { ...A, departDay: 'tomorrow', departTime: '08:20' };
    const w = makeWorld([tm, B]);
    const rDay = planCombos({ trip: { departTime: '13:00', departDay: 'today' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(rDay.excluded.some((e) => e.idx === 0 && e.reason.includes('明天'))).toBe(true);
    expect(rDay.plans.every((p) => !p.orderIdxs.includes(0))).toBe(true);

    const tmNight = { ...A, departDay: 'tomorrow', departTime: '00:30' };
    const wNight = makeWorld([tmNight]);
    const rNight = planCombos({ trip: { departTime: '23:30', departDay: 'today' }, orders: wNight.orders, getLeg: wNight.getLeg, settings: wNight.settings });
    expect(rNight.plans.length).toBe(1);
  });

  it('stopBufferMin 计入上下车时间；maxPaxDetourRatio 拦截乘客超长绕路', () => {
    const wBuf = makeWorld([A], { stopBufferMin: 3 });
    const rBuf = planCombos({ trip: { departTime: '' }, orders: wBuf.orders, getLeg: wBuf.getLeg, settings: wBuf.settings });
    expect(rBuf.plans[0].totalTimeMin).toBe(106); // 100 + 3(接) + 3(送)

    // P1 从 10→30（直达 20 分），若中途绕去接送 P2（30→80 再回来），乘车时间超 1.5 倍应被拦
    const P1 = { px: 10, py: 0, dx: 30, dy: 0, price: 40 };
    const P2 = { px: 15, py: 20, dx: 25, dy: 20, price: 40 };
    const wRatio = makeWorld([P1, P2], { maxDetourKm: 80, maxPaxDetourRatio: 1.5 });
    const rRatio = planCombos({ trip: { departTime: '' }, orders: wRatio.orders, getLeg: wRatio.getLeg, settings: wRatio.settings });
    // 不能先接 P1 再去绕 P2 再送 P1（P1 乘车时间会远超 30 分），只允许先送完 P1 再接 P2 或单跑
    const two = rRatio.plans.find((p) => p.orderIdxs.length === 2);
    if (two) {
      expect(two.paxDelays[0]).toBeLessThanOrEqual(10);
    }
  });

  it('设了最晚到达但没填计划出发时间 → 返回 warnings 提示', () => {
    const w = makeWorld([A], { latestArrival: '09:00' });
    const r = planCombos({ trip: { departTime: '' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings });
    expect(r.warnings.some((s) => s.includes('计划出发时间'))).toBe(true);
  });

  it('无解时给出可一键应用的放宽建议（minProfit / maxDetourKm / latestArrival / avoidDriverToll）', () => {
    // 1) minProfit 过高（A+B 最高净赚 73.5，设 80 → 建议降到 73）
    const w1 = makeWorld([A, B], { minProfit: 80 });
    const r1 = planCombos({ trip: { departTime: '' }, orders: w1.orders, getLeg: w1.getLeg, settings: w1.settings });
    expect(r1.plans.length).toBe(0);
    const s1 = r1.suggestions.find((s) => s.key === 'minProfit');
    expect(s1).toBeTruthy();
    expect(s1.value).toBe(73);

    // 2) 绕路超限（F 单跑绕路 ~16.6km，上限 15 → 建议放宽到 17km）
    const w2 = makeWorld([F], { maxDetourKm: 15 });
    const r2 = planCombos({ trip: { departTime: '' }, orders: w2.orders, getLeg: w2.getLeg, settings: w2.settings });
    expect(r2.plans.length).toBe(0);
    const s2 = r2.suggestions.find((s) => s.key === 'maxDetourKm');
    expect(s2).toBeTruthy();
    expect(s2.value).toBeGreaterThanOrEqual(17);

    // 3) 最晚到达太早（08:00 出发，100 分钟到 = 09:40，设 09:00 → 建议放宽 40 分钟到 09:40）
    const w3 = makeWorld([A], { latestArrival: '09:00' });
    const r3 = planCombos({ trip: { departTime: '08:00' }, orders: w3.orders, getLeg: w3.getLeg, settings: w3.settings });
    expect(r3.plans.length).toBe(0);
    const s3 = r3.suggestions.find((s) => s.key === 'latestArrival');
    expect(s3).toBeTruthy();
    expect(s3.value).toBe('09:40');

    // 4) avoidDriverToll 排除全部单 → 建议关闭
    const w4 = makeWorld([{ ...A, highwayBy: 'driver' }], { avoidDriverToll: true });
    const r4 = planCombos({ trip: { departTime: '' }, orders: w4.orders, getLeg: w4.getLeg, settings: w4.settings });
    expect(r4.plans.length).toBe(0);
    expect(r4.suggestions.some((s) => s.key === 'avoidDriverToll' && s.value === false)).toBe(true);
  });

  it('freeMode（出门挣钱）：不限固定终点，开启空返时按最后下车点返回出发地扣成本与时长', () => {
    // S=(0,0)；订单从 (10,0) 到 (60,0)，单程 60km/60分，返回 (0,0) 再 +60km/+60分
    const O = { px: 10, py: 0, dx: 60, dy: 0, price: 80 };
    const w = makeWorld([O], { maxDetourKm: 5 });
    const rOneWay = planCombos({ trip: { departTime: '', mode: 'free' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings, options: { freeMode: true } });
    expect(rOneWay.plans.length).toBe(1);
    expect(rOneWay.plans[0].totalKm).toBeCloseTo(60, 1);
    expect(rOneWay.plans[0].returnKm).toBe(0);

    const rRet = planCombos({ trip: { departTime: '', mode: 'free' }, orders: w.orders, getLeg: w.getLeg, settings: w.settings, options: { freeMode: true, conservativeReturn: true } });
    expect(rRet.plans.length).toBe(1);
    expect(rRet.plans[0].returnKm).toBeCloseTo(60, 1);
    expect(rRet.plans[0].totalKm).toBeCloseTo(120, 1);
    expect(rRet.plans[0].totalTimeMin).toBe(120);
  });
});
