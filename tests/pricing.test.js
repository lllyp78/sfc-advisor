import { describe, it, expect } from 'vitest';
import { evaluateOrder, platformFee, highwaySelfCost, toMinOfDay } from '../src/core/pricing.js';
import { DEFAULT_SETTINGS, mergeSettings } from '../src/core/defaults.js';

const settings = mergeSettings(DEFAULT_SETTINGS);

function makeLegs({ base = [100, 90], pickup = [10, 10], ride = [100, 90], dropoff = [5, 5] } = {}) {
  const mk = ([distanceKm, durationMin]) => ({ distanceKm, durationMin, source: 'estimate' });
  return { base: mk(base), pickup: mk(pickup), ride: mk(ride), dropoff: mk(dropoff) };
}

describe('platformFee / highwaySelfCost', () => {
  it('按平台费率计算服务费', () => {
    expect(platformFee({ platform: 'didi', price: 100 }, settings)).toBe(10);
    expect(platformFee({ platform: 'other', price: 35.5 }, settings)).toBe(3.55);
  });
  it('feeOverride 优先', () => {
    expect(platformFee({ platform: 'didi', price: 100, feeOverride: 8 }, settings)).toBe(8);
  });
  it('高速费承担方', () => {
    expect(highwaySelfCost({ highwayFee: 50, highwayBy: 'passenger' })).toBe(0);
    expect(highwaySelfCost({ highwayFee: 50, highwayBy: 'driver' })).toBe(50);
    expect(highwaySelfCost({ highwayFee: 50, highwayBy: 'split' })).toBe(25);
    expect(highwaySelfCost({ highwayFee: 0 })).toBe(0);
  });
  it('toMinOfDay', () => {
    expect(toMinOfDay('08:00')).toBe(480);
    expect(toMinOfDay('8:05')).toBe(485);
    expect(toMinOfDay('23:59')).toBe(1439);
    expect(toMinOfDay('25:00')).toBeNull();
    expect(toMinOfDay('')).toBeNull();
    expect(toMinOfDay(undefined)).toBeNull();
  });
});

describe('evaluateOrder', () => {
  const baseOrder = { platform: 'didi', price: 100, departTime: '08:15', passengers: 1 };
  const trip = { departTime: '08:00' };

  it('基本收益计算（增量 / 全程两种口径）', () => {
    const r = evaluateOrder({ order: baseOrder, trip, legs: makeLegs(), settings });
    expect(r.totalKm).toBe(115);
    expect(r.travelMin).toBe(105);
    expect(r.detourKm).toBe(15);
    expect(r.detourMin).toBe(15);
    // 到达上客点 08:10，乘客 08:15 → 等 5 分钟
    expect(r.waitMin).toBe(5);
    expect(r.totalTimeMin).toBe(110);
    expect(r.fee).toBe(10);
    expect(r.elecFull).toBeCloseTo(13.8, 2);
    expect(r.elecIncremental).toBeCloseTo(1.8, 2);
    expect(r.netFull).toBeCloseTo(76.2, 2);
    expect(r.netIncremental).toBeCloseTo(88.2, 2);
    expect(r.hourly).toBeCloseTo(41.56, 1);
    expect(r.verdict).toBe('good');
  });

  it('净收益为负 → bad', () => {
    const r = evaluateOrder({ order: { ...baseOrder, price: 10 }, trip, legs: makeLegs(), settings });
    expect(r.netFull).toBeLessThan(0);
    expect(r.verdict).toBe('bad');
  });

  it('绕路超过上限 → bad', () => {
    const r = evaluateOrder({
      order: baseOrder, trip,
      legs: makeLegs({ pickup: [30, 40], ride: [100, 90], dropoff: [30, 40] }),
      settings,
    });
    expect(r.detourKm).toBe(60);
    expect(r.verdict).toBe('bad');
    expect(r.reasons.join()).toContain('绕路');
  });

  it('时薪低于目标 → fair', () => {
    const r = evaluateOrder({
      order: { ...baseOrder, price: 45 }, trip,
      legs: makeLegs({ pickup: [0, 0], ride: [100, 90], dropoff: [0, 0] }),
      settings,
    });
    // 45 - 4.5 - 12 = 28.5，约 1.5 小时 → 时薪约 19 < 30
    expect(r.verdict).toBe('fair');
    expect(r.reasons.join()).toContain('时薪');
  });

  it('晚到超出宽容 → fair 且提示', () => {
    const r = evaluateOrder({
      order: { ...baseOrder, departTime: '07:40' }, trip, legs: makeLegs(), settings,
    });
    // 08:10 才到，乘客 07:40 → 晚 30 分钟，等于宽容值不算超
    expect(r.lateMin).toBe(0);
    const r2 = evaluateOrder({
      order: { ...baseOrder, departTime: '07:30' }, trip, legs: makeLegs(), settings,
    });
    expect(r2.lateMin).toBe(40);
    expect(r2.verdict).toBe('fair');
  });

  it('跨天时间修正：23:00 出发接次日 01:00 的单', () => {
    const r = evaluateOrder({
      order: { ...baseOrder, departTime: '01:00' },
      trip: { departTime: '23:00' },
      legs: makeLegs(),
      settings,
    });
    // 23:00 + 10min = 23:10 到，乘客次日 01:00 → 等 110 分钟
    expect(r.waitMin).toBe(110);
    expect(r.lateMin).toBe(0);
  });

  it('高速费分摊/车主承担 计入成本；乘客承担不计', () => {
    const legs = makeLegs();
    const a = evaluateOrder({ order: { ...baseOrder, highwayFee: 60, highwayBy: 'passenger' }, trip, legs, settings });
    const b = evaluateOrder({ order: { ...baseOrder, highwayFee: 60, highwayBy: 'split' }, trip, legs, settings });
    const c = evaluateOrder({ order: { ...baseOrder, highwayFee: 60, highwayBy: 'driver' }, trip, legs, settings });
    expect(a.netFull - b.netFull).toBe(30);
    expect(a.netFull - c.netFull).toBe(60);
  });

  it('保守返程口径把基准里程的电费也算进成本', () => {
    const legs = makeLegs();
    const a = evaluateOrder({ order: baseOrder, trip, legs, settings });
    const b = evaluateOrder({ order: baseOrder, trip, legs, settings, conservativeReturn: true });
    expect(a.netFull - b.netFull).toBeCloseTo(100 * 0.12, 2); // 12 元
    expect(b.returnCost).toBe(12);
  });

  it('未填价格 → bad', () => {
    const r = evaluateOrder({ order: { ...baseOrder, price: 0 }, trip, legs: makeLegs(), settings });
    expect(r.verdict).toBe('bad');
  });

  it('缺省时间不影响计算', () => {
    const r = evaluateOrder({ order: { ...baseOrder, departTime: '' }, trip: { departTime: '' }, legs: makeLegs(), settings });
    expect(r.waitMin).toBe(0);
    expect(r.lateMin).toBe(0);
    expect(r.totalTimeMin).toBe(105);
  });
});
