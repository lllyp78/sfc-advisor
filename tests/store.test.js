import { describe, it, expect, beforeAll } from 'vitest';
import { state, addOrder, computeCombos, addRecordFromOrder, updateRecord, importData, exportData } from '../src/store.js';

// 注意：这个测试在 node 环境跑，store 检测不到 localStorage 时会跳过持久化，逻辑照常可用
describe('store 集成流程（估算模式）', () => {
  beforeAll(() => {
    state.settings.amapKey = '';
    state.settings.routeFactor = 1.3;
    state.trip.originText = '杭州';
    state.trip.destText = '南京';
    state.trip.departTime = '';
    state.orders.splice(0);
    state.records.splice(0);
  });

  it('录入两单后可以算出凑单组合，且 orderIdxs 不越界', async () => {
    const a = addOrder({ platform: 'didi', originText: '杭州东站', destText: '南京南站', departTime: '18:30', passengers: 1, price: 128 });
    const b = addOrder({ platform: 'dida', originText: '嘉兴', destText: '南京', departTime: '19:00', passengers: 2, price: 95 });
    await new Promise((r) => setTimeout(r, 50));
    expect(a.evaluation).toBeTruthy();
    expect(b.evaluation).toBeTruthy();

    const combos = await computeCombos([b, a]);
    expect(combos.length).toBe(3);
    for (const c of combos) {
      for (const idx of c.orderIdxs) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(2);
      }
      for (const s of c.stops) {
        if (s.type !== 'end') {
          // 回归：stops[].idx 必须是「已选订单快照」的全局下标，且属于该组合选中的订单
          expect(c.orderIdxs).toContain(s.idx);
        }
      }
    }
    const best = combos[0];
    expect(best.netFull).toBeGreaterThanOrEqual(combos[combos.length - 1].netFull);
    expect(combos.some((c) => c.orderIdxs.length === 1 && c.orderIdxs[0] === 1)).toBe(true);
  });

  it('记入流水并编辑记录、导出导入', () => {
    const order = state.orders[0];
    const rec = addRecordFromOrder(order);
    expect(rec.netIncome).toBeCloseTo(order.evaluation.netFull, 1);
    updateRecord(rec.id, { status: 'done', price: 130 });
    expect(rec.netIncome).toBeCloseTo(130 - rec.fee - rec.highwaySelf - rec.elecCost, 2);
    const json = exportData();
    const parsed = JSON.parse(json);
    expect(parsed.app).toBe('sfc-advisor');
    expect(parsed.orders.length).toBe(2);
  });
});
