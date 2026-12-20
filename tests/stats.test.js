import { describe, it, expect } from 'vitest';
import { summarize, dailySeries, calibrationSummary, weekRange, monthRange, dayKey, DAY_MS } from '../src/core/stats.js';

const NOW = new Date(2026, 11, 19, 12, 0, 0).getTime(); // 2026-12-19 周六 12:00 本地时间

function rec(over = {}) {
  return {
    createdAt: NOW,
    status: 'done',
    platform: 'didi',
    price: 100, fee: 10, highwaySelf: 0, elecCost: 12, netIncome: 78,
    distanceKm: 100, durationMin: 90, emptyKm: 0,
    ...over,
  };
}

describe('weekRange / monthRange', () => {
  it('2026-12-19（周六）所在周：周一到下周一', () => {
    const { from, to } = weekRange(NOW);
    expect(new Date(from).getDay()).toBe(1); // 周一
    expect(dayKey(from)).toBe('2026-12-14');
    expect(to - from).toBe(7 * DAY_MS);
    expect(NOW >= from && NOW < to).toBe(true);
  });
  it('本月范围', () => {
    const { from, to } = monthRange(NOW);
    expect(dayKey(from)).toBe('2026-12-01');
    expect(dayKey(to)).toBe('2027-01-01');
  });
});

describe('summarize', () => {
  const records = [
    rec(),
    rec({ platform: 'hello', price: 50, fee: 5, highwaySelf: 10, elecCost: 6, netIncome: 29, distanceKm: 40, durationMin: 30, emptyKm: 20 }),
    rec({ status: 'planned', price: 999, netIncome: 999 }), // 不算
    rec({ status: 'cancelled', price: 888, netIncome: 888 }), // 不算
  ];

  it('只统计已完成记录，汇总各字段', () => {
    const s = summarize(records);
    expect(s.count).toBe(2);
    expect(s.revenue).toBe(150);
    expect(s.fee).toBe(15);
    expect(s.highway).toBe(10);
    expect(s.elec).toBe(18);
    expect(s.net).toBe(107);
    expect(s.km).toBe(140);
    expect(s.minutes).toBe(120);
    expect(s.emptyKm).toBe(20);
    expect(s.hourly).toBeCloseTo(53.5, 1); // 107 / 2h
    expect(s.perKm).toBeCloseTo(0.764, 2);
  });

  it('按平台分组', () => {
    const s = summarize(records);
    expect(s.byPlatform.didi).toEqual({ count: 1, revenue: 100, net: 78 });
    expect(s.byPlatform.hello).toEqual({ count: 1, revenue: 50, net: 29 });
  });

  it('时间范围过滤', () => {
    const old = rec({ createdAt: NOW - 40 * DAY_MS, netIncome: 500, price: 520 });
    const s = summarize([...records, old], NOW - 7 * DAY_MS, NOW + DAY_MS);
    expect(s.count).toBe(2);
    expect(s.net).toBe(107);
    const all = summarize([...records, old]);
    expect(all.count).toBe(3);
  });

  it('无记录时全 0 不除零', () => {
    const s = summarize([]);
    expect(s.count).toBe(0);
    expect(s.hourly).toBe(0);
    expect(s.perKm).toBe(0);
  });
});

describe('dailySeries', () => {
  it('返回最近 N 天并累加当天净收益', () => {
    const records = [
      rec({ createdAt: NOW, netIncome: 78 }),
      rec({ createdAt: NOW - 3600 * 1000, netIncome: 22 }),
      rec({ createdAt: NOW - 2 * DAY_MS, netIncome: 50 }),
      rec({ createdAt: NOW - 30 * DAY_MS, netIncome: 999 }),
      rec({ createdAt: NOW, status: 'planned', netIncome: 100 }),
    ];
    const s = dailySeries(records, 14, NOW);
    expect(s.length).toBe(14);
    expect(s[13].date).toBe('2026-12-19');
    expect(s[13].net).toBe(100);
    expect(s[13].count).toBe(2);
    expect(s[11].net).toBe(50);
    expect(s[0].date).toBe('2026-12-06');
  });
});

describe('calibrationSummary', () => {
  it('按已完成流水计算实际平均平台费率与每公里电费', () => {
    const c = calibrationSummary([
      rec({ platform: 'didi', price: 100, fee: 8, elecCost: 15, distanceKm: 100 }),
      rec({ platform: 'didi', price: 100, fee: 10, elecCost: 15, distanceKm: 100 }),
      rec({ platform: 'hello', price: 80, fee: 12, elecCost: 12, distanceKm: 100 }),
      rec({ status: 'planned', platform: 'didi', price: 100, fee: 50, elecCost: 99, distanceKm: 10 }), // 未完成不计
    ]);
    expect(c.doneCount).toBe(3);
    expect(c.platformRates.didi).toBe(9); // (8+10)/200 = 9%
    expect(c.platformRates.hello).toBe(15); // 12/80 = 15%
    expect(c.costPerKm).toBe(0.14); // 42/300 = 0.14
  });
});
