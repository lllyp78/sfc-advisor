import { describe, it, expect } from 'vitest';
import { parseOrderText } from '../src/core/parser.js';

describe('parseOrderText', () => {
  it('解析"从A到B"格式', () => {
    const r = parseOrderText('【滴滴顺风车】乘客1人 今天18:30 从杭州东站到南京南站 愿意支付 128元');
    expect(r.platform).toBe('didi');
    expect(r.origin).toBe('杭州东站');
    expect(r.dest).toBe('南京南站');
    expect(r.departTime).toBe('18:30');
    expect(r.passengers).toBe(1);
    expect(r.price).toBe(128);
  });

  it('解析箭头格式与金额符号', () => {
    const r = parseOrderText('嘀嗒顺风车 2位 明早8:05 苏州园区 → 上海虹桥 ¥95.5');
    expect(r.platform).toBe('dida');
    expect(r.origin).toBe('苏州园区');
    expect(r.dest).toBe('上海虹桥');
    expect(r.departTime).toBe('08:05');
    expect(r.passengers).toBe(2);
    expect(r.price).toBe(95.5);
  });

  it('解析显式字段格式', () => {
    const r = parseOrderText('哈啰顺风车订单\n起点：广州天河客运站\n终点：深圳北站\n时间：14:20\n1人\n价格：110元');
    expect(r.platform).toBe('hello');
    expect(r.origin).toBe('广州天河客运站');
    expect(r.dest).toBe('深圳北站');
    expect(r.departTime).toBe('14:20');
    expect(r.price).toBe(110);
    expect(r.passengers).toBe(1);
  });

  it('价格不会把高速费当成车费', () => {
    const r = parseOrderText('高德顺风车 从北京南站到天津站 3人 09:00 高速费50元 车费180元');
    expect(r.platform).toBe('gaode');
    expect(r.price).toBe(180);
    expect(r.highwayFee).toBe(50);
  });

  it('高速费承担方识别', () => {
    expect(parseOrderText('从A到B 50元 高速费乘客承担').highwayBy).toBe('passenger');
    expect(parseOrderText('从A到B 50元 高速费车主承担').highwayBy).toBe('driver');
    expect(parseOrderText('从A到B 50元 高速费平摊').highwayBy).toBe('split');
    expect(parseOrderText('从A到B 50元 高速费60元').highwayBy).toBe('passenger');
    expect(parseOrderText('从A到B 50元').highwayBy).toBeNull();
  });

  it('独享/拼座 默认 1 人；中文数字人数', () => {
    expect(parseOrderText('从A到B 50元 独享').passengers).toBe(1);
    expect(parseOrderText('从A到B 50元 两人').passengers).toBe(2);
    expect(parseOrderText('从A到B 50元 三人 拼座').passengers).toBe(3);
  });

  it('空文本/无关文本不崩溃', () => {
    expect(parseOrderText('').origin).toBe('');
    expect(parseOrderText('今天天气不错').price).toBeNull();
    expect(parseOrderText(null).origin).toBe('');
  });

  it('起终点前后带"出发"等噪声可以清理', () => {
    const r = parseOrderText('从杭州西湖到上海外滩');
    expect(r.origin).toBe('杭州西湖');
    expect(r.dest).toBe('上海外滩');
  });
});
