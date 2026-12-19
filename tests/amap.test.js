import { describe, it, expect, vi } from 'vitest';
import { createAmapRouter } from '../src/core/amap.js';
import { createRouter } from '../src/core/routing.js';

const KEY = 'test-key-123';

function jsonRes(payload, ok = true, status = 200) {
  return { ok, status, json: async () => payload };
}
const noSleep = async () => {};
// 测试统一关掉最小间隔（minIntervalMs: 0），让请求立即执行
function mk(fetchImpl, extra = {}) {
  return createAmapRouter(KEY, { fetchImpl, sleepImpl: noSleep, minIntervalMs: 0, ...extra });
}

describe('createAmapRouter（Web 服务 REST 适配）', () => {
  it('缺少 key 抛错', () => {
    expect(() => createAmapRouter('')).toThrow();
  });

  it('geocode 成功：解析 location 并带出 formatted_address', async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(url).toContain('/v3/geocode/geo');
      expect(url).toContain(`key=${KEY}`);
      expect(url).toContain('address=' + encodeURIComponent('杭州东站'));
      return jsonRes({
        status: '1',
        info: 'OK',
        infocode: '10000',
        geocodes: [{ formatted_address: '浙江省杭州市上城区杭州东站', location: '120.212600,30.290851' }],
      });
    });
    const r = mk(fetchImpl);
    const p = await r.geocode('杭州东站');
    expect(p).toEqual({ name: '杭州东站', lng: 120.2126, lat: 30.290851, matched: '浙江省杭州市上城区杭州东站', source: 'amap' });
    expect(r.mode).toBe('amap');
  });

  it('geocode 地址无结果：抛出未识别', async () => {
    const r = mk(async () => jsonRes({ status: '1', info: 'OK', infocode: '10000', geocodes: [] }));
    await expect(r.geocode('不存在的地方')).rejects.toThrow(/未识别/);
  });

  it('geocode Key 类型不对：提示需要 Web服务 类型', async () => {
    const r = mk(async () => jsonRes({ status: '0', info: 'USERKEY_PLAT_NOMATCH', infocode: '10009' }));
    await expect(r.geocode('杭州')).rejects.toThrow(/Web服务/);
  });

  it('geocode Key 无效：提示 Key 无效', async () => {
    const r = mk(async () => jsonRes({ status: '0', info: 'INVALID_USER_KEY', infocode: '10001' }));
    await expect(r.geocode('杭州')).rejects.toThrow(/Key 无效/);
  });

  it('route 成功：米/秒 转成公里/分钟', async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(url).toContain('/v3/direction/driving');
      expect(url).toContain('origin=120.155,30.274');
      expect(url).toContain('destination=118.797,32.06');
      return jsonRes({ status: '1', route: { paths: [{ distance: '272196', duration: '12977' }] } });
    });
    const r = mk(fetchImpl);
    const leg = await r.route({ lng: 120.155, lat: 30.274 }, { lng: 118.797, lat: 32.06 });
    expect(leg).toEqual({ distanceKm: 272.2, durationMin: 216, source: 'amap' });
  });

  it('同一点（<50m）直接返回 0 公里，不发请求', async () => {
    const fetchImpl = vi.fn();
    const r = mk(fetchImpl);
    const leg = await r.route({ lng: 120.21, lat: 30.29 }, { lng: 120.21, lat: 30.29 });
    expect(leg).toEqual({ distanceKm: 0, durationMin: 0, source: 'amap' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('route 无路径返回：抛错', async () => {
    const r = mk(async () => jsonRes({ status: '1', route: { paths: [] } }));
    await expect(r.route({ lng: 1, lat: 2 }, { lng: 3, lat: 4 })).rejects.toThrow(/没有返回可用路线/);
  });

  it('QPS 超限（10021）会等待重试并最终成功', async () => {
    let n = 0;
    const fetchImpl = vi.fn(async () => {
      n += 1;
      if (n === 1) return jsonRes({ status: '0', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT', infocode: '10021' });
      return jsonRes({ status: '1', route: { paths: [{ distance: '10000', duration: '600' }] } });
    });
    const sleepImpl = vi.fn(async () => {});
    const r = createAmapRouter(KEY, { fetchImpl, sleepImpl, minIntervalMs: 0 });
    const leg = await r.route({ lng: 1, lat: 2 }, { lng: 3, lat: 4 });
    expect(leg.distanceKm).toBe(10);
    expect(leg.durationMin).toBe(10);
    expect(n).toBe(2);
    expect(sleepImpl).toHaveBeenCalledTimes(1);
  });

  it('网络错误重试后仍失败：抛出错误', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('Failed to fetch');
    });
    const r = mk(fetchImpl, { retries: 2 });
    await expect(r.geocode('杭州')).rejects.toThrow(/Failed to fetch/);
    expect(fetchImpl).toHaveBeenCalledTimes(3); // 首次 + 2 次重试
  });

  it('HTTP 非 200 也会重试', async () => {
    let n = 0;
    const fetchImpl = async () => {
      n += 1;
      if (n === 1) return jsonRes({}, false, 502);
      return jsonRes({ status: '1', info: 'OK', geocodes: [{ location: '120,30', formatted_address: 'x' }] });
    };
    const r = mk(fetchImpl);
    const p = await r.geocode('杭州');
    expect(p.lng).toBe(120);
  });

  it('请求串行排队：同一时刻只有一个请求在飞（即使并发调用）', async () => {
    let inflight = 0;
    let maxInflight = 0;
    const resolvers = [];
    const fetchImpl = () =>
      new Promise((resolve) => {
        inflight += 1;
        maxInflight = Math.max(maxInflight, inflight);
        resolvers.push(() => {
          inflight -= 1;
          resolve(jsonRes({ status: '1', route: { paths: [{ distance: '1000', duration: '60' }] } }));
        });
      });
    const r = mk(fetchImpl);
    const p1 = r.route({ lng: 1, lat: 2 }, { lng: 3, lat: 4 });
    const p2 = r.route({ lng: 1, lat: 2 }, { lng: 5, lat: 6 });
    await new Promise((res) => setTimeout(res, 10));
    expect(resolvers.length).toBe(1); // 第二个请求还没发出去
    resolvers[0]();
    await p1;
    await new Promise((res) => setTimeout(res, 10));
    expect(resolvers.length).toBe(2);
    resolvers[1]();
    await p2;
    expect(maxInflight).toBe(1);
  });

  it('连续请求之间至少间隔 minIntervalMs', async () => {
    const sleeps = [];
    const sleepImpl = vi.fn(async (ms) => {
      sleeps.push(ms);
    });
    const fetchImpl = async () => jsonRes({ status: '1', route: { paths: [{ distance: '1000', duration: '60' }] } });
    const r = createAmapRouter(KEY, { fetchImpl, sleepImpl, minIntervalMs: 360 });
    await r.route({ lng: 1, lat: 2 }, { lng: 3, lat: 4 });
    await r.route({ lng: 1, lat: 2 }, { lng: 5, lat: 6 });
    // 第一次无等待；第二次应等待 (0, 360] 毫秒
    expect(sleeps.length).toBe(1);
    expect(sleeps[0]).toBeGreaterThan(0);
    expect(sleeps[0]).toBeLessThanOrEqual(360);
  });
});

describe('createRouter：高德模式本地缓存（省配额）', () => {
  function memStorage() {
    const data = new Map();
    return {
      getItem: (k) => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: (k) => data.delete(k),
      _data: data,
    };
  }
  const okGeo = jsonRes({ status: '1', geocodes: [{ location: '120.2,30.3', formatted_address: '杭州' }] });
  const okRoute = jsonRes({ status: '1', route: { paths: [{ distance: '100000', duration: '3600' }] } });

  it('同一对地点第二次直接走缓存，不再发请求', async () => {
    const storage = memStorage();
    const fetchImpl = vi.fn(async (url) => (url.includes('/geocode/') ? okGeo : okRoute));
    const deps = { storage, amapDeps: { fetchImpl, sleepImpl: noSleep, minIntervalMs: 0 } };
    const r = createRouter({ amapKey: KEY, routeFactor: 1.3 }, deps);
    const p = await r.geocode('杭州');
    const p2 = await r.geocode('杭州');
    expect(p2).toBe(p);
    const a = { lng: 120.2, lat: 30.3 };
    const b = { lng: 118.8, lat: 32.0 };
    const l1 = await r.route(a, b);
    const l2 = await r.route(a, b);
    expect(l1).toEqual(l2);
    expect(l1).toEqual({ distanceKm: 100, durationMin: 60, source: 'amap' });
    expect(fetchImpl).toHaveBeenCalledTimes(2); // 1 次地理编码 + 1 次路线
  });

  it('缓存持久化：重新创建 router（等价于刷新页面）后仍命中', async () => {
    const storage = memStorage();
    const fetchImpl = vi.fn(async (url) => (url.includes('/geocode/') ? okGeo : okRoute));
    const deps = { storage, amapDeps: { fetchImpl, sleepImpl: noSleep, minIntervalMs: 0 } };
    const r1 = createRouter({ amapKey: KEY }, deps);
    await r1.geocode('杭州');
    const a = { lng: 120.2, lat: 30.3 };
    const b = { lng: 118.8, lat: 32.0 };
    await r1.route(a, b);
    // 等待防抖写入（persistSoon 400ms）
    await new Promise((res) => setTimeout(res, 500));
    expect(storage.getItem('sfc-advisor-route-cache-v1')).toBeTruthy();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const r2 = createRouter({ amapKey: KEY }, deps);
    await r2.geocode('杭州');
    await r2.route(a, b);
    expect(fetchImpl).toHaveBeenCalledTimes(2); // 没有新增请求
  });

  it('估算模式不写缓存键', async () => {
    const storage = memStorage();
    const r = createRouter({ amapKey: '', routeFactor: 1.3 }, { storage });
    expect(r.mode).toBe('estimate');
    const p = await r.geocode('杭州');
    expect(p.source).toBe('estimate');
    await new Promise((res) => setTimeout(res, 500));
    expect(storage.getItem('sfc-advisor-route-cache-v1')).toBeNull();
  });
});

describe('distances（一对多距离测量，v3/distance）', () => {
  it('解析 origin_id 并保持与 origins 同序；URL 带多个起点和 type=1', async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(url).toContain('/v3/distance');
      expect(url).toContain('type=1');
      expect(url).toContain('destination=118.8,32');
      expect(decodeURIComponent(url)).toContain('origins=120,30|121,31');
      return jsonRes({
        status: '1',
        results: [
          { origin_id: '2', dest_id: '1', distance: '20000', duration: '1200' },
          { origin_id: '1', dest_id: '1', distance: '10000', duration: '600' },
        ],
      });
    });
    const r = mk(fetchImpl);
    const legs = await r.distances({ lng: 118.8, lat: 32 }, [{ lng: 120, lat: 30 }, { lng: 121, lat: 31 }]);
    expect(legs[0]).toEqual({ distanceKm: 10, durationMin: 10, source: 'amap' });
    expect(legs[1]).toEqual({ distanceKm: 20, durationMin: 20, source: 'amap' });
  });

  it('返回不完整 → 抛错', async () => {
    const r = mk(async () => jsonRes({ status: '1', results: [{ origin_id: '1', distance: '100', duration: '60' }] }));
    await expect(r.distances({ lng: 1, lat: 2 }, [{ lng: 3, lat: 4 }, { lng: 5, lat: 6 }])).rejects.toThrow(/不完整/);
  });

  it('超过 50 个起点自动分批请求', async () => {
    const fetchImpl = vi.fn(async (url) => {
      const m = decodeURIComponent(url).match(/origins=([^&]+)/);
      const n = m[1].split('|').length;
      expect(n).toBeLessThanOrEqual(50);
      return jsonRes({
        status: '1',
        results: Array.from({ length: n }, (_, k) => ({ origin_id: String(k + 1), distance: '5000', duration: '300' })),
      });
    });
    const r = mk(fetchImpl);
    const origins = Array.from({ length: 120 }, (_, i) => ({ lng: 120 + i * 0.01, lat: 30 }));
    const legs = await r.distances({ lng: 118, lat: 32 }, origins);
    expect(fetchImpl).toHaveBeenCalledTimes(3); // 50 + 50 + 20
    expect(legs.length).toBe(120);
    expect(legs.every((l) => l && l.distanceKm === 5)).toBe(true);
  });
});

describe('createRouter.buildMatrix', () => {
  function memStorage() {
    const data = new Map();
    return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  }

  it('估算模式：所有点对都有值，对角线为 0', async () => {
    const r = createRouter({ amapKey: '', routeFactor: 1.3 });
    const pts = [{ lng: 120.15, lat: 30.27 }, { lng: 118.79, lat: 32.06 }, { lng: 120.08, lat: 30.89 }];
    const calls = [];
    const mat = await r.buildMatrix(pts, (d, t) => calls.push([d, t]));
    expect(mat.length).toBe(3);
    expect(mat[0][0]).toEqual({ distanceKm: 0, durationMin: 0, source: 'estimate' });
    expect(mat[0][1].distanceKm).toBeGreaterThan(100);
    expect(mat[1][0].distanceKm).toBeGreaterThan(100);
    expect(mat[0][2].distanceKm).toBeGreaterThan(0);
    expect(calls.length).toBeGreaterThanOrEqual(1);
  });

  it('高德模式：每个终点只发 1 次一对多请求（N 个点 ≤ N 次，而不是 N²），同坐标对不请求', async () => {
    const storage = memStorage();
    const fetchImpl = vi.fn(async (url) => {
      const m = decodeURIComponent(url).match(/origins=([^&]+)/);
      const n = m[1].split('|').length;
      return jsonRes({
        status: '1',
        results: Array.from({ length: n }, (_, k) => ({ origin_id: String(k + 1), distance: '10000', duration: '600' })),
      });
    });
    const r = createRouter({ amapKey: KEY }, { storage, amapDeps: { fetchImpl, sleepImpl: noSleep, minIntervalMs: 0 } });
    // p0 与 p2 同坐标
    const pts = [{ lng: 120, lat: 30 }, { lng: 121, lat: 31 }, { lng: 120, lat: 30 }, { lng: 122, lat: 32 }];
    const prog = [];
    const mat = await r.buildMatrix(pts, (d, t) => prog.push([d, t]));
    // 4 个点：每个终点最多 1 次请求（少掉同坐标对）→ 4 次；逐段算要 12 次
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(prog[prog.length - 1]).toEqual([4, 4]);
    // 同坐标 → 0 且没发请求
    expect(mat[0][2]).toEqual({ distanceKm: 0, durationMin: 0, source: 'amap' });
    expect(mat[2][0].distanceKm).toBe(0);
    // 其他点对都填上了
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) expect(mat[i][j]).toBeTruthy();
    expect(mat[0][1]).toEqual({ distanceKm: 10, durationMin: 10, source: 'amap' });
    expect(mat[3][1].distanceKm).toBe(10);
  });

  it('第二次 buildMatrix 命中内存缓存：不再发请求', async () => {
    const storage = memStorage();
    const fetchImpl = vi.fn(async (url) => {
      const m = decodeURIComponent(url).match(/origins=([^&]+)/);
      const n = m[1].split('|').length;
      return jsonRes({ status: '1', results: Array.from({ length: n }, (_, k) => ({ origin_id: String(k + 1), distance: '10000', duration: '600' })) });
    });
    const r = createRouter({ amapKey: KEY }, { storage, amapDeps: { fetchImpl, sleepImpl: noSleep, minIntervalMs: 0 } });
    const pts = [{ lng: 120, lat: 30 }, { lng: 121, lat: 31 }, { lng: 122, lat: 32 }];
    await r.buildMatrix(pts);
    const n1 = fetchImpl.mock.calls.length;
    expect(n1).toBe(3);
    await r.buildMatrix(pts);
    expect(fetchImpl.mock.calls.length).toBe(n1);
  });
});
