// 地理计算：直线距离 + 估算驾驶时长（无高德 key 时的估算模式用）
import { CITY_LIST, PROVINCE_ALIAS } from './cities.js';

const EARTH_R = 6371.0088;

/** 两点球面直线距离（公里）。入参 { lng, lat } */
export function haversineKm(a, b) {
  if (!a || !b) return NaN;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.sqrt(h));
}

/** 估算驾驶时长（分钟）：按里程分档取平均时速（市区 / 城郊 / 高速） */
export function estimateDurationMin(distanceKm) {
  if (!(distanceKm > 0)) return 0;
  let speed;
  if (distanceKm < 20) speed = 30;       // 市区
  else if (distanceKm < 80) speed = 50;  // 城郊 / 快速路
  else speed = 80;                       // 长途高速
  return (distanceKm / speed) * 60;
}

const CITY_INDEX = new Map(CITY_LIST.map(([name, lng, lat]) => [name, { name, lng, lat }]));

/** 解析 "lng,lat" / "lat,lng" 坐标文本；不是坐标返回 null */
export function parseCoordText(text) {
  const m = String(text || '').trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const inLng = (v) => v >= 73 && v <= 136;
  const inLat = (v) => v >= 3 && v <= 54;
  if (inLng(a) && inLat(b)) return { lng: a, lat: b };
  if (inLat(a) && inLng(b)) return { lng: b, lat: a };
  return null;
}

/**
 * 估算模式地理编码：从地址文本中匹配城市名 / 省份别名 / 坐标。
 * 返回 { name, lng, lat, matched, source: 'estimate' } 或 null。
 */
export function geocodeByCity(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const coord = parseCoordText(raw);
  if (coord) return { name: raw, lng: coord.lng, lat: coord.lat, matched: '坐标', source: 'estimate' };

  // 收集所有命中的名称，取“最长名称”优先（"吉林市" 优先于 "吉林"）
  let best = null;
  for (const [name, lng, lat] of CITY_LIST) {
    const idx = raw.indexOf(name);
    if (idx >= 0) {
      const score = name.length * 1000 + idx; // 名称越长越优先
      if (!best || score > best.score) best = { name, lng, lat, matched: name, score };
    }
  }
  if (best) return { name: best.name, lng: best.lng, lat: best.lat, matched: best.matched, source: 'estimate' };

  for (const [prov, cityName] of Object.entries(PROVINCE_ALIAS)) {
    if (raw.includes(prov)) {
      const c = CITY_INDEX.get(cityName);
      if (c) return { name: c.name, lng: c.lng, lat: c.lat, matched: prov, source: 'estimate' };
    }
  }
  return null;
}
