import { describe, it, expect } from 'vitest';
import { haversineKm, estimateDurationMin, geocodeByCity, parseCoordText } from '../src/core/geo.js';

describe('haversineKm', () => {
  it('北京到上海直线距离约 1070 公里', () => {
    const d = haversineKm({ lng: 116.407, lat: 39.904 }, { lng: 121.473, lat: 31.230 });
    expect(d).toBeGreaterThan(1000);
    expect(d).toBeLessThan(1150);
  });
  it('同一点距离为 0', () => {
    expect(haversineKm({ lng: 120, lat: 30 }, { lng: 120, lat: 30 })).toBe(0);
  });
  it('杭州到南京约 240-300 公里', () => {
    const d = haversineKm({ lng: 120.155, lat: 30.274 }, { lng: 118.797, lat: 32.060 });
    expect(d).toBeGreaterThan(230);
    expect(d).toBeLessThan(310);
  });
});

describe('estimateDurationMin', () => {
  it('短途按市区速度，长途按高速速度', () => {
    const short = estimateDurationMin(10);   // 10km @30km/h = 20min
    const long = estimateDurationMin(160);   // 160km @80km/h = 120min
    expect(short).toBeCloseTo(20, 5);
    expect(long).toBeCloseTo(120, 5);
    expect(estimateDurationMin(0)).toBe(0);
  });
});

describe('parseCoordText', () => {
  it('识别 lng,lat 和 lat,lng 两种顺序', () => {
    expect(parseCoordText('120.15,30.27')).toEqual({ lng: 120.15, lat: 30.27 });
    expect(parseCoordText('30.27, 120.15')).toEqual({ lng: 120.15, lat: 30.27 });
    expect(parseCoordText('杭州')).toBeNull();
    expect(parseCoordText('1,2')).toBeNull();
  });
});

describe('geocodeByCity', () => {
  it('匹配城市名', () => {
    const p = geocodeByCity('杭州市余杭区未来科技城');
    expect(p.matched).toBe('杭州');
    expect(p.lng).toBeCloseTo(120.155, 1);
  });
  it('"吉林市" 优先于 "吉林"', () => {
    const p = geocodeByCity('吉林省吉林市船营区');
    expect(p.matched).toBe('吉林');
    // 吉林市坐标 126.55, 43.838；而非省会长春 125.324, 43.817
    expect(p.lng).toBeCloseTo(126.55, 1);
  });
  it('"吉林省长春市" 匹配长春', () => {
    const p = geocodeByCity('吉林省长春市朝阳区');
    expect(p.matched).toBe('长春');
  });
  it('只写省名时兜底到省会', () => {
    const p = geocodeByCity('江苏省');
    expect(p.matched).toBe('江苏');
    expect(p.name).toBe('南京');
  });
  it('坐标文本直接返回坐标', () => {
    const p = geocodeByCity('120.5,30.5');
    expect(p.lng).toBe(120.5);
    expect(p.lat).toBe(30.5);
  });
  it('识别不了返回 null', () => {
    expect(geocodeByCity('某某小区3栋')).toBeNull();
    expect(geocodeByCity('')).toBeNull();
  });
});
