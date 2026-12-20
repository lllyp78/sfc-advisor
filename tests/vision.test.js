import { describe, it, expect } from 'vitest';
import {
  extractJson,
  normalizeVisionResult,
  normalizeVisionBatch,
  cleanAddressText,
  dedupeOrders,
} from '../src/core/vision.js';

describe('extractJson', () => {
  it('纯 JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });
  it('```json 包裹', () => {
    const t = '好的，结果如下：\n```json\n{"origin":"杭州","dest":"南京","price":120}\n```';
    expect(extractJson(t)).toEqual({ origin: '杭州', dest: '南京', price: 120 });
  });
  it('尾逗号容错', () => {
    expect(extractJson('{"a":1,"b":[1,2,],}')).toEqual({ a: 1, b: [1, 2] });
  });
  it('没有 JSON 返回 null', () => {
    expect(extractJson('识别失败')).toBeNull();
    expect(extractJson('')).toBeNull();
  });
});

describe('normalizeVisionResult', () => {
  it('规整字段', () => {
    const r = normalizeVisionResult({
      platform: 'dida', origin: ' 苏州 ', dest: '上海', departTime: '8:5', passengers: 2, price: '95.5', highwayFee: 30, highwayBy: 'split', note: '带行李',
    });
    expect(r).toEqual({
      platform: 'dida', origin: '苏州', dest: '上海', departTime: '08:05', departEnd: '', passengers: 2, seatType: null, price: 95.5, highwayFee: 30, highwayBy: 'split', note: '带行李',
    });
  });
  it('平台给中文时回退到 parser 识别', () => {
    expect(normalizeVisionResult({ platform: '嘀嗒顺风车' }).platform).toBe('dida');
    expect(normalizeVisionResult({ platform: '不知道' }).platform).toBeNull();
  });
  it('非法值被忽略', () => {
    const r = normalizeVisionResult({ passengers: 99, price: 'abc', departTime: 'abc', highwayBy: 'xx' });
    expect(r.passengers).toBeNull();
    expect(r.price).toBeNull();
    expect(r.departTime).toBe('');
    expect(r.highwayBy).toBeNull();
  });
  it('非对象输入返回空结构', () => {
    expect(normalizeVisionResult(null).origin).toBe('');
  });
});

describe('normalizeVisionResult 新字段（时间段 / 愿拼独享 / 可协商）', () => {
  it('departTime 里带时间段 → 拆成 departTime + departEnd', () => {
    const r = normalizeVisionResult({ departTime: '16:35-16:50' });
    expect(r.departTime).toBe('16:35');
    expect(r.departEnd).toBe('16:50');
  });
  it('单独的 departEnd 字段', () => {
    const r = normalizeVisionResult({ departTime: '16:35', departEnd: '16:50' });
    expect(r.departTime).toBe('16:35');
    expect(r.departEnd).toBe('16:50');
  });
  it('seatType：英文/中文都认', () => {
    expect(normalizeVisionResult({ seatType: 'exclusive' }).seatType).toBe('exclusive');
    expect(normalizeVisionResult({ seatType: 'share' }).seatType).toBe('share');
    expect(normalizeVisionResult({ seatType: '独享' }).seatType).toBe('exclusive');
    expect(normalizeVisionResult({ seatType: '愿拼' }).seatType).toBe('share');
    expect(normalizeVisionResult({ seatType: '不知道' }).seatType).toBeNull();
  });
  it('highwayBy negotiable', () => {
    expect(normalizeVisionResult({ highwayBy: 'negotiable' }).highwayBy).toBe('negotiable');
  });
  it('note 里含"不出高速费"时自动纠偏 highwayBy 为 driver', () => {
    const r = normalizeVisionResult({ highwayBy: 'passenger', note: '94%顺路；不出高速费' });
    expect(r.highwayBy).toBe('driver');
  });
  it('扩展字段：paid / bonus / pickupKm / dropoffKm / orderKm / priceUncertain', () => {
    const r = normalizeVisionResult({
      origin: '广州市·番禺区中国农业银行(德安…',
      dest: '深圳市·宝安区青春庭园',
      price: 93.5,
      paid: true,
      bonus: 50,
      pickupKm: 6.4,
      dropoffKm: 5.6,
      orderKm: 92.7,
      matchPct: 95,
      priceUncertain: true,
    });
    expect(r.origin).toBe('广州市·番禺区中国农业银行');
    expect(r.paid).toBe(true);
    expect(r.bonus).toBe(50);
    expect(r.pickupKm).toBe(6.4);
    expect(r.dropoffKm).toBe(5.6);
    expect(r.orderKm).toBe(92.7);
    expect(r.matchPct).toBe(95);
    expect(r.priceUncertain).toBe(true);
  });
});

describe('cleanAddressText / normalizeVisionBatch / dedupeOrders', () => {
  it('清理截断省略号和未闭合括号', () => {
    expect(cleanAddressText('广州市·番禺区中国农业银行(德安…')).toBe('广州市·番禺区中国农业银行');
    expect(cleanAddressText('深圳市·福田区皇岗口岸-B3层-C1...')).toBe('深圳市·福田区皇岗口岸-B3层-C1');
    expect(cleanAddressText('广州市·黄埔区泰景花园(大沙北路)')).toBe('广州市·黄埔区泰景花园(大沙北路)');
  });

  it('normalizeVisionBatch 支持 {trip, orders} / 数组 / 单对象', () => {
    const b1 = normalizeVisionBatch({
      trip: { origin: '大学城南地铁站C口', dest: '宝安电子城' },
      orders: [
        { origin: 'A', dest: 'B', price: 90 },
        { origin: 'C', dest: 'D', price: 80 },
      ],
    });
    expect(b1.trip).toEqual({ origin: '大学城南地铁站C口', dest: '宝安电子城' });
    expect(b1.orders.length).toBe(2);

    const b2 = normalizeVisionBatch([{ origin: 'A', dest: 'B', price: 50 }]);
    expect(b2.trip).toBeNull();
    expect(b2.orders.length).toBe(1);

    const b3 = normalizeVisionBatch({ origin: 'A', dest: 'B', price: 50 });
    expect(b3.orders.length).toBe(1);

    // 紧凑短字段格式
    const b4 = normalizeVisionBatch({
      t: ['大学城南地铁站C口', '宝安电子城'],
      o: [
        { a: '广州番禺农行(德安…', b: '深圳龙华高坳新村', s: '13:20', e: '13:35', st: 's', pr: 95.9, hb: 'd', pd: 1, bn: 50, pk: 15.3, dk: 25.8, ok: 91.7 },
        { a: '东莞盛世豪庭', b: '深圳医院', s: '15:20', st: 'e', pr: 96, pu: 1, hb: 'n' },
      ],
    });
    expect(b4.trip).toEqual({ origin: '大学城南地铁站C口', dest: '宝安电子城' });
    expect(b4.orders.length).toBe(2);
    expect(b4.orders[0]).toMatchObject({
      origin: '广州番禺农行',
      dest: '深圳龙华高坳新村',
      departTime: '13:20',
      departEnd: '13:35',
      seatType: 'share',
      price: 95.9,
      highwayBy: 'driver',
      paid: true,
      bonus: 50,
      pickupKm: 15.3,
      dropoffKm: 25.8,
      orderKm: 91.7,
    });
    expect(b4.orders[1]).toMatchObject({
      seatType: 'exclusive',
      price: 96,
      priceUncertain: true,
      highwayBy: 'negotiable',
    });
  });

  it('dedupeOrders 合并重复单，优先保留价格完整项', () => {
    const list = [
      { origin: '广州市·番禺区雅居乐', dest: '深圳市·宝安区青春庭园', departTime: '16:15', price: 93, priceUncertain: true },
      { origin: '广州市·番禺区雅居乐', dest: '深圳市·宝安区青春庭园', departTime: '16:15', price: 93.5 },
      { origin: '广州市·天河区猎德', dest: '深圳市·福田区皇岗', departTime: '14:00', price: 97.19 },
    ];
    const deduped = dedupeOrders(list);
    expect(deduped.length).toBe(2);
    expect(deduped[0].price).toBe(93.5);
    expect(deduped[0].priceUncertain).toBeUndefined();
  });
});
