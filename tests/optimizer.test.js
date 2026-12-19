import { describe, it, expect } from 'vitest';
import { optimizeCombos, validSequences } from '../src/core/optimizer.js';
import { evaluateOrder } from '../src/core/pricing.js';
import { mergeSettings, DEFAULT_SETTINGS } from '../src/core/defaults.js';

// 一维平面：坐标单位为 km，1 km = 1 分钟（60km/h），方便手算
const PTS = {
  S: [0, 0],
  E: [100, 0],
  P0: [10, 0],
  D0: [60, 0],
  P1: [55, 0],
  D1: [95, 0],
  P2: [20, 0],
  D2: [80, 0],
};
const getLeg = (a, b) => {
  const [ax, ay] = PTS[a];
  const [bx, by] = PTS[b];
  const d = Math.hypot(bx - ax, by - ay);
  return { distanceKm: d, durationMin: d };
};

const settings = mergeSettings(DEFAULT_SETTINGS);
const trip = { departTime: '' };
const orderA = { id: 'A', platform: 'didi', price: 50, passengers: 1, departTime: '' };
const orderB = { id: 'B', platform: 'didi', price: 45, passengers: 1, departTime: '' };

describe('validSequences', () => {
  it('n=1 只有 1 种', () => {
    expect(validSequences([0], () => 1, 3).length).toBe(1);
  });
  it('n=2 有 6 种合法序列', () => {
    expect(validSequences([0, 1], () => 1, 3).length).toBe(6);
  });
  it('n=3 每人 1 座、座位 3 → 90 种', () => {
    expect(validSequences([0, 1, 2], () => 1, 3).length).toBe(90);
  });
  it('座位数约束：2 人订单 + 座位 2 → 不能和其他单同车', () => {
    const seqs = validSequences([0, 1], (i) => (i === 0 ? 2 : 1), 2);
    // 只能先上 2 人单再送下（乘客 1 的单永远上不了车），或者先接 1 人单再送下、再上 2 人单
    expect(seqs.length).toBe(2);
    for (const s of seqs) {
      // 任意时刻车上不超过 2 人
      let onboard = 0;
      for (const ev of s) {
        onboard += ev.type === 'pickup' ? (ev.idx === 0 ? 2 : 1) : -(ev.idx === 0 ? 2 : 1);
        expect(onboard).toBeLessThanOrEqual(2);
      }
    }
  });
  it('每个乘客先上后下', () => {
    for (const seq of validSequences([0, 1, 2], () => 1, 3)) {
      for (const i of [0, 1, 2]) {
        const p = seq.findIndex((e) => e.idx === i && e.type === 'pickup');
        const d = seq.findIndex((e) => e.idx === i && e.type === 'dropoff');
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThan(d);
      }
    }
  });
});

describe('optimizeCombos', () => {
  it('空列表返回空数组', () => {
    expect(optimizeCombos({ trip, orders: [], getLeg, settings })).toEqual([]);
  });

  it('两单顺路：最优组合是两单一起，顺序为 接A→接B→送A→送B', () => {
    const res = optimizeCombos({ trip, orders: [orderA, orderB], getLeg, settings });
    expect(res.length).toBe(3); // A / B / A+B
    const best = res[0];
    expect(best.orderIdxs).toEqual([0, 1]);
    expect(best.totalKm).toBe(100);
    expect(best.detourKm).toBe(0);
    expect(best.totalTimeMin).toBe(100);
    expect(best.priceSum).toBe(95);
    expect(best.feeSum).toBe(9.5);
    expect(best.elecFull).toBe(12);
    expect(best.netFull).toBe(73.5);
    expect(best.hourly).toBeCloseTo(44.1, 1);
    const seq = best.stops.map((s) => `${s.type}:${s.idx}`).filter((s) => !s.startsWith('end'));
    expect(seq).toEqual(['pickup:0', 'pickup:1', 'dropoff:0', 'dropoff:1']);
    expect(best.stops[best.stops.length - 1].type).toBe('end');
  });

  it('单笔结果与 evaluateOrder 一致', () => {
    const res = optimizeCombos({ trip, orders: [orderA], getLeg, settings });
    expect(res.length).toBe(1);
    const r = res[0];
    const legs = {
      base: getLeg('S', 'E'),
      pickup: getLeg('S', 'P0'),
      ride: getLeg('P0', 'D0'),
      dropoff: getLeg('D0', 'E'),
    };
    const ev = evaluateOrder({ order: orderA, trip, legs, settings });
    expect(r.totalKm).toBeCloseTo(ev.totalKm, 2);
    expect(r.detourKm).toBeCloseTo(ev.detourKm, 2);
    expect(r.feeSum).toBeCloseTo(ev.fee, 2);
    expect(r.elecFull).toBeCloseTo(ev.elecFull, 2);
    expect(r.elecInc).toBeCloseTo(ev.elecIncremental, 2);
    expect(r.netFull).toBeCloseTo(ev.netFull, 2);
    expect(r.netIncremental).toBeCloseTo(ev.netIncremental, 2);
    expect(r.totalTimeMin).toBe(ev.totalTimeMin);
    expect(r.hourly).toBeCloseTo(ev.hourly, 2);
    expect(r.verdict).toBe(ev.verdict);
  });

  it('座位不够时两单不能同车', () => {
    const s1 = mergeSettings({ ...DEFAULT_SETTINGS, seats: 1 });
    const res = optimizeCombos({ trip, orders: [orderA, orderB], getLeg, settings: s1 });
    expect(res.length).toBe(2);
    expect(res.every((r) => r.orderIdxs.length === 1)).toBe(true);
  });

  it('时间窗：早到产生等待；晚到超出宽容记入 lateList', () => {
    const t = { departTime: '08:00' };
    // 到达 P0 = 08:10
    const early = { ...orderA, departTime: '08:40' }; // 等 30 分钟
    const r1 = optimizeCombos({ trip: t, orders: [early], getLeg, settings })[0];
    expect(r1.waitMin).toBe(30);
    expect(r1.totalTimeMin).toBe(130);
    expect(r1.lateList.length).toBe(0);

    const late = { ...orderA, departTime: '07:00' }; // 晚到 70 分钟 > 宽容 30
    const r2 = optimizeCombos({ trip: t, orders: [late], getLeg, settings })[0];
    expect(r2.lateList.length).toBe(1);
    expect(r2.lateList[0].late).toBe(70);
    expect(r2.verdict).toBe('fair');
  });

  it('保守返程口径扣掉基准里程电费', () => {
    const a = optimizeCombos({ trip, orders: [orderA], getLeg, settings })[0];
    const b = optimizeCombos({ trip, orders: [orderA], getLeg, settings, options: { conservativeReturn: true } })[0];
    expect(a.netFull - b.netFull).toBeCloseTo(100 * 0.12, 2);
    expect(b.returnCost).toBe(12);
  });

  it('高速费分摊计入组合成本', () => {
    const a = optimizeCombos({ trip, orders: [orderA], getLeg, settings })[0];
    const withToll = { ...orderA, highwayFee: 40, highwayBy: 'split' };
    const b = optimizeCombos({ trip, orders: [withToll], getLeg, settings })[0];
    expect(a.netFull - b.netFull).toBe(20);
  });

  it('超过 8 单抛出错误', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...orderA, id: String(i) }));
    expect(() => optimizeCombos({ trip, orders: many, getLeg, settings })).toThrow();
  });

  it('结果按净收益降序', () => {
    const C = { id: 'C', platform: 'didi', price: 10, passengers: 1, departTime: '' };
    const res = optimizeCombos({ trip, orders: [orderA, orderB, C], getLeg, settings });
    for (let i = 1; i < res.length; i++) {
      expect(res[i - 1].netFull).toBeGreaterThanOrEqual(res[i].netFull);
    }
    expect(res.length).toBe(7); // 2^3 - 1 个子集（座位 3 全部可拼）
  });
});
