// 路线计算抽象：统一 geocode / route 接口，分「估算模式」和「高德模式」
// 高德模式会把解析出的地址和算过的路线持久化到 localStorage（省配额、二次计算秒出）
import { haversineKm, estimateDurationMin, geocodeByCity } from './geo.js';
import { createAmapRouter } from './amap.js';

const round1 = (n) => Math.round(n * 10) / 10;

/** 估算模式：城市坐标 + 直线距离×系数 + 分档时速（无 key 可用） */
export function createEstimateRouter(settings = {}) {
  const routeFactor = Number(settings.routeFactor) > 0 ? Number(settings.routeFactor) : 1.3;
  return {
    mode: 'estimate',
    async geocode(text) {
      return geocodeByCity(text);
    },
    async route(a, b) {
      if (!a || !b) throw new Error('地点未解析');
      const d = haversineKm(a, b) * routeFactor;
      return {
        distanceKm: round1(d),
        durationMin: Math.round(estimateDurationMin(d)),
        source: 'estimate',
      };
    },
  };
}

const CACHE_KEY = 'sfc-advisor-route-cache-v1';
const CACHE_MAX = 2000;

/**
 * 根据设置返回 router。设置里填了高德 key 就用高德模式，否则估算模式。
 * @param {object} settings
 * @param {{ storage?: Storage|null, amapDeps?: object }} [deps] 测试注入用
 */
export function createRouter(settings = {}, { storage, amapDeps } = {}) {
  const isAmap = !!settings.amapKey;
  const base = isAmap ? createAmapRouter(settings.amapKey, amapDeps) : createEstimateRouter(settings);
  const mem = new Map();
  const store = storage !== undefined ? storage : typeof localStorage !== 'undefined' ? localStorage : null;

  // 高德模式：启动时读回上次缓存（键形如 "geo:杭州东站" / "120.15,30.27|118.8,32.06"）
  if (isAmap && store) {
    try {
      const saved = JSON.parse(store.getItem(CACHE_KEY) || '{}');
      if (saved && typeof saved === 'object') {
        for (const [k, v] of Object.entries(saved)) mem.set(k, v);
      }
    } catch {
      /* 缓存损坏忽略 */
    }
  }

  let saveTimer = null;
  function persistSoon() {
    if (!isAmap || !store) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        const entries = [...mem.entries()].slice(-CACHE_MAX);
        store.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
      } catch {
        /* 空间不足忽略 */
      }
    }, 400);
  }

  return {
    mode: base.mode,
    async geocode(text) {
      const k = 'geo:' + String(text ?? '').trim();
      if (isAmap && mem.has(k)) return mem.get(k);
      const p = await base.geocode(text);
      if (isAmap && p) {
        mem.set(k, p);
        persistSoon();
      }
      return p;
    },
    async route(a, b) {
      if (!a || !b) throw new Error('地点未解析');
      const key = `${a.lng},${a.lat}|${b.lng},${b.lat}`;
      if (mem.has(key)) return mem.get(key);
      const leg = await base.route(a, b);
      mem.set(key, leg);
      if (isAmap) persistSoon();
      return leg;
    },
  };
}
