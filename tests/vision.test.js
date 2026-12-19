import { describe, it, expect } from 'vitest';
import { extractJson, normalizeVisionResult } from '../src/core/vision.js';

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
});
