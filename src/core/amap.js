// 高德 Web 服务 API 适配（REST，浏览器 fetch 直连，高德已开放 CORS）
// 需要在高德开放平台创建「Web服务」类型的 Key（注意不是「Web端(JS API)」类型，类型错了会返回 USERKEY_PLAT_NOMATCH）。
// 用到的接口：
//   地理编码  https://restapi.amap.com/v3/geocode/geo
//   驾车路径  https://restapi.amap.com/v3/direction/driving
//
// 限流：个人 key 实测约 3 QPS（间隔 0.3s 稳定，0.15s 会返回 CUQPS_HAS_EXCEEDED_THE_LIMIT / 10021）。
// 这里用「全局串行队列 + 最小间隔 + 限流重试」保证不触发限流。

import { haversineKm } from './geo.js';
import { cleanAddressText } from './vision.js';

const BASE = 'https://restapi.amap.com';
// 访问过频 / QPS 超限类 infocode，等一会儿重试
const QPS_CODES = new Set(['10004', '10019', '10020', '10021']);
export const DEFAULT_MIN_INTERVAL_MS = 360;

function defaultSleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @param {string} key 高德 Web 服务 Key
 * @param {{ fetchImpl?: Function, sleepImpl?: Function, minIntervalMs?: number, retries?: number }} [deps] 便于测试注入
 */
export function createAmapRouter(key, { fetchImpl, sleepImpl, minIntervalMs = DEFAULT_MIN_INTERVAL_MS, retries = 4, proxyBaseUrl = '', proxyToken = '' } = {}) {
  const useProxy = Boolean(proxyBaseUrl && proxyToken);
  const apiBase = useProxy ? String(proxyBaseUrl).replace(/\/+$/, '') : BASE;
  const doFetch =
    fetchImpl ||
    ((url) =>
      useProxy
        ? fetch(url, { headers: { Authorization: `Bearer ${proxyToken}` } })
        : fetch(url));
  const sleep = sleepImpl || defaultSleep;
  if (!key && !useProxy) throw new Error('缺少高德 Key');

  function buildUrl(path, query) {
    const qs = useProxy ? query : `key=${encodeURIComponent(key)}&${query}`;
    return `${apiBase}${path}?${qs}`;
  }

  // 全局串行队列：同一时刻只有一个请求在飞，两个请求开始时间至少间隔 minIntervalMs
  let chain = Promise.resolve();
  let lastAt = 0;
  function schedule(fn) {
    const run = chain.then(async () => {
      const wait = lastAt + minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastAt = Date.now();
      return fn();
    });
    chain = run.then(() => {}, () => {});
    return run;
  }

  async function getJson(url) {
    return schedule(async () => {
      let lastErr = null;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await doFetch(url);
          lastAt = Date.now();
          if (!res.ok) throw new Error(`高德接口 HTTP ${res.status}`);
          const data = await res.json();
          if (data.status === '1') return data;
          if (QPS_CODES.has(String(data.infocode)) && attempt < retries) {
            await sleep(700 * (attempt + 1));
            continue;
          }
          return data; // 业务错误交给调用方转成友好提示
        } catch (e) {
          lastErr = e;
          if (attempt < retries) {
            await sleep(700 * (attempt + 1));
            continue;
          }
        }
      }
      throw lastErr || new Error('高德接口调用失败');
    });
  }

  function bizError(prefix, data) {
    const info = data?.info ? `（${data.info}${data.infocode ? ' ' + data.infocode : ''}）` : '';
    if (String(data?.infocode) === '10001' || /INVALID_USER_KEY/i.test(data?.info || '')) {
      return `${prefix}：Key 无效${info}`;
    }
    if (/USERKEY_PLAT_NOMATCH/i.test(data?.info || '')) {
      return `${prefix}：Key 类型不对，需要「Web服务」类型的 Key${info}`;
    }
    return `${prefix}${info}`;
  }

  return {
    mode: 'amap',
    async geocode(text) {
      const raw = cleanAddressText(text);
      if (!raw) return null;
      const url = buildUrl('/v3/geocode/geo', `address=${encodeURIComponent(raw)}`);
      const data = await getJson(url);
      if (data.status !== '1') throw new Error(bizError(`高德未识别该地址：${raw}`, data));
      const g = Array.isArray(data.geocodes) && data.geocodes.length ? data.geocodes[0] : null;
      const loc = g ? String(g.location || '').split(',').map(Number) : null;
      if (g && loc && loc.length === 2 && loc.every(Number.isFinite)) {
        return { name: raw, lng: loc[0], lat: loc[1], matched: g.formatted_address || raw, source: 'amap' };
      }
      throw new Error(`高德未识别该地址：${raw}`);
    },
    async route(a, b) {
      // 同一地点（如订单上车点就是行程起点）：不调接口，直接 0 公里
      if (haversineKm(a, b) < 0.05) return { distanceKm: 0, durationMin: 0, source: 'amap' };
      const url = buildUrl(
        '/v3/direction/driving',
        `origin=${a.lng},${a.lat}&destination=${b.lng},${b.lat}&extensions=base`,
      );
      const data = await getJson(url);
      if (data.status !== '1') throw new Error(bizError('高德路线规划失败', data));
      const p = data.route?.paths?.[0];
      if (p && Number.isFinite(Number(p.distance)) && Number.isFinite(Number(p.duration))) {
        return {
          distanceKm: Math.round(Number(p.distance) / 100) / 10, // 米 → 公里，保留 1 位
          durationMin: Math.max(1, Math.round(Number(p.duration) / 60)), // 秒 → 分钟
          source: 'amap',
        };
      }
      throw new Error('高德路线规划失败：没有返回可用路线');
    },
    /**
     * 距离测量（一对多）：一次请求算多个起点 → 同一个终点的驾车距离+时长（v3/distance, type=1）。
     * 用于多单凑单的距离矩阵：N 个点只要 N 次请求（逐段算要 N² 次）。单次最多 50 个起点（超过自动分批）。
     * 返回与 origins 等长、同序的数组 [{ distanceKm, durationMin, source:'amap' }]。
     */
    async distances(dest, origins) {
      const out = new Array(origins.length);
      const CHUNK = 50;
      for (let start = 0; start < origins.length; start += CHUNK) {
        const chunk = origins.slice(start, start + CHUNK);
        const originsParam = chunk.map((o) => `${o.lng},${o.lat}`).join('|');
        const url = buildUrl(
          '/v3/distance',
          `origins=${encodeURIComponent(originsParam)}&destination=${dest.lng},${dest.lat}&type=1`,
        );
        const data = await getJson(url);
        if (data.status !== '1') throw new Error(bizError('高德距离测量失败', data));
        const results = Array.isArray(data.results) ? data.results : [];
        for (const r of results) {
          const idx = Number(r.origin_id) - 1;
          if (idx >= 0 && idx < chunk.length) {
            out[start + idx] = {
              distanceKm: Math.round(Number(r.distance) / 100) / 10,
              durationMin: Math.max(1, Math.round(Number(r.duration) / 60)),
              source: 'amap',
            };
          }
        }
        for (let k = start; k < start + chunk.length; k++) {
          if (!out[k]) throw new Error('高德距离测量返回不完整');
        }
      }
      return out;
    },
  };
}
