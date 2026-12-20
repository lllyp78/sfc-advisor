import { describe, it, expect, beforeAll } from 'vitest';
import {
  state,
  addOrder,
  findDuplicateOrder,
  solveCombos,
  addRecordFromOrder,
  addRecordsFromCombo,
  isOrderRecorded,
  evaluateOrderItem,
  updateRecord,
  exportData,
} from '../src/store.js';

// 注意：这个测试在 node 环境跑，store 检测不到 localStorage 时会跳过持久化，逻辑照常可用
describe('store 集成流程（估算模式 + 新求解器）', () => {
  beforeAll(() => {
    Object.assign(state.settings, {
      amapKey: '',
      routeFactor: 1.3,
      maxOrders: 3,
      minProfit: 0,
      maxTotalKm: 0,
      latestArrival: '',
      objective: 'net',
      avoidDriverToll: false,
      maxDetourKm: 15,
      seats: 3,
      timeWindowMin: 30,
      minHourly: 30,
      costPerKm: 0.12,
    });
    state.trip.originText = '杭州';
    state.trip.destText = '南京';
    state.trip.departTime = '';
    state.orders.splice(0);
    state.records.splice(0);
  });

  it('两单求解：绕路超限的被排除并给原因；合法方案下标不越界、与单笔评估一致', async () => {
    const a = addOrder({ platform: 'didi', originText: '杭州东站', destText: '南京南站', departTime: '18:30', passengers: 1, price: 128 });
    const b = addOrder({ platform: 'dida', originText: '嘉兴', destText: '南京', departTime: '19:00', passengers: 2, price: 95 });
    await new Promise((r) => setTimeout(r, 50));
    expect(a.evaluation).toBeTruthy();
    expect(b.evaluation).toBeTruthy();

    // 注意 state.orders 是 unshift，顺序为 [b, a]
    const res = await solveCombos([b, a]);
    expect(res.plans.length).toBe(1);
    expect(res.plans[0].orderIdxs).toEqual([1]); // 只有杭州东站这一单可行（嘉兴单绕路 ~101km 超上限 15）
    expect(res.plans[0].netFull).toBeCloseTo(a.evaluation.netFull, 1);
    expect(res.excluded.some((e) => e.idx === 0 && e.reason.includes('绕路'))).toBe(true);
    for (const c of res.plans) {
      for (const idx of c.orderIdxs) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(2);
      }
      for (const s of c.stops) {
        if (s.type !== 'end') {
          // 回归：stops[].idx 必须是「已选订单快照」的全局下标，且属于该方案选中的订单
          expect(c.orderIdxs).toContain(s.idx);
        }
      }
    }
  });

  it('放宽绕路上限后，两单组合成为可行方案且按净赚排第一', async () => {
    state.settings.maxDetourKm = 200;
    try {
      const b = state.orders[0];
      const a = state.orders[1];
      const res = await solveCombos([b, a]);
      expect(res.plans.length).toBe(3); // b / a / a+b
      const best = res.plans[0];
      expect(best.orderIdxs.length).toBe(2);
      expect(best.netFull).toBeGreaterThanOrEqual(res.plans[res.plans.length - 1].netFull);
      expect(res.excluded.length).toBe(0);
    } finally {
      state.settings.maxDetourKm = 15;
    }
  });

  it('maxOrders=1 时只返回单跑方案', async () => {
    state.settings.maxDetourKm = 200;
    state.settings.maxOrders = 1;
    try {
      const res = await solveCombos([state.orders[0], state.orders[1]]);
      expect(res.plans.length).toBe(2);
      expect(res.plans.every((p) => p.orderIdxs.length === 1)).toBe(true);
    } finally {
      state.settings.maxOrders = 3;
      state.settings.maxDetourKm = 15;
    }
  });

  it('记入流水并编辑记录、导出导入', () => {
    const order = state.orders[0];
    const rec = addRecordFromOrder(order);
    if (order.evaluation) expect(rec.netIncome).toBeCloseTo(order.evaluation.netFull, 1);
    updateRecord(rec.id, { status: 'done', price: 130 });
    expect(rec.netIncome).toBeCloseTo(130 - rec.fee - rec.highwaySelf - rec.elecCost, 2);
    const json = exportData();
    const parsed = JSON.parse(json);
    expect(parsed.app).toBe('sfc-advisor');
    expect(parsed.orders.length).toBe(2);
  });

  it('findDuplicateOrder 检测重复单；单笔地址异常不阻塞其余订单求解', async () => {
    const dup = findDuplicateOrder({ originText: '杭州东站', destText: '南京南站', departTime: '18:30', price: 128 });
    expect(dup).toBeTruthy();

    const bad = addOrder({ platform: 'didi', originText: '湖畔小区', destText: '南京南站', departTime: '18:30', passengers: 1, price: 88 });
    await new Promise((r) => setTimeout(r, 30));
    const good = state.orders.find((o) => o.originText === '杭州东站');
    const res = await solveCombos([bad, good]);
    expect(res.skipped.length).toBe(1);
    expect(res.skipped[0].order.id).toBe(bad.id);
    expect(res.plans.length).toBe(1);
  });

  it('开启返程空驶后，记入流水的净收益与评估全程净赚完全一致', async () => {
    state.ui.conservativeReturn = true;
    try {
      const good = state.orders.find((o) => o.originText === '杭州东站');
      await evaluateOrderItem(good);
      const rec = addRecordFromOrder(good);
      expect(rec.emptyKm).toBeGreaterThan(0);
      expect(rec.netIncome).toBeCloseTo(good.evaluation.netFull, 2);
    } finally {
      state.ui.conservativeReturn = false;
    }
  });

  it('组合一键记账：共享成本分摊且防重复记账', () => {
    const o1 = { id: 'combo-o1', platform: 'didi', originText: 'A', destText: 'B', price: 100, passengers: 1 };
    const o2 = { id: 'combo-o2', platform: 'hello', originText: 'C', destText: 'D', price: 80, passengers: 1 };
    const combo = { orderIdxs: [0, 1], elecFull: 20, returnCost: 0, hwSelf: 10, totalKm: 100, totalTimeMin: 90, returnKm: 0 };
    const r1 = addRecordsFromCombo(combo, [o1, o2]);
    expect(r1.added.length).toBe(2);
    expect(r1.skipped).toBe(0);
    expect(isOrderRecorded('combo-o1')).toBe(true);
    expect(isOrderRecorded('combo-o2')).toBe(true);
    // 再次点击应全部跳过，不重复记账
    const r2 = addRecordsFromCombo(combo, [o1, o2]);
    expect(r2.added.length).toBe(0);
    expect(r2.skipped).toBe(2);
  });
});
