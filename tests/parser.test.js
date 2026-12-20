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

describe('滴滴顺风车车主端截图/OCR 文本（真实格式）', () => {
  it('时间段 + 含平台奖 + 可以协商高速费 + 1人愿拼', () => {
    const t =
      '95%顺路 今天16:35-16:50 广州市·黄子便利店 8.3km 东莞市·东莞市虎门镇九门寨村村委会 52.2km 含平台奖51.42元 订单里程52.6km 可以协商高速费 82.3元 1人愿拼 尾号**13';
    const r = parseOrderText(t);
    expect(r.departTime).toBe('16:35');
    expect(r.departEnd).toBe('16:50');
    expect(r.price).toBe(82.3); // 不是平台奖 51.42，也不是标签后的价格被当高速费
    expect(r.highwayFee).toBeNull();
    expect(r.highwayBy).toBe('negotiable');
    expect(r.passengers).toBe(1);
    expect(r.seatType).toBe('share');
  });

  it('承担全部高速费 + 已支付 + 1人独享', () => {
    const t =
      '85%顺路 今天16:40-16:55 广州市·麦当劳(南沙环宇城店) 40.3km 深圳市·科苑花园三十六区-西南2门 5.9km 含平台奖53.52元 订单里程73.7km 承担全部高速费 已支付 125.65元 1人独享 尾号**71';
    const r = parseOrderText(t);
    expect(r.departTime).toBe('16:40');
    expect(r.departEnd).toBe('16:55');
    expect(r.price).toBe(125.65);
    expect(r.highwayBy).toBe('passenger');
    expect(r.passengers).toBe(1);
    expect(r.seatType).toBe('exclusive');
  });

  it('2人独享 + 含平台奖50元 106.1元', () => {
    const r = parseOrderText(
      '85%顺路 今天16:35-16:50 天河区·东江渔村 19.9km 南沙区·越秀·滨海御城1区-东门 63.0km 含平台奖50元 106.1元 订单里程61.3km 已支付 2人独享',
    );
    expect(r.passengers).toBe(2);
    expect(r.seatType).toBe('exclusive');
    expect(r.price).toBe(106.1);
    expect(r.departTime).toBe('16:35');
    expect(r.departEnd).toBe('16:50');
  });

  it('时间段用 ~ / 至 分隔也识别', () => {
    const a = parseOrderText('今天16:35~16:50 从A到B 50元');
    expect(a.departTime).toBe('16:35');
    expect(a.departEnd).toBe('16:50');
    const b = parseOrderText('今天8:05至8:20 从A到B 50元');
    expect(b.departTime).toBe('08:05');
    expect(b.departEnd).toBe('08:20');
  });

  it('单个时间点不产生 departEnd；"承担全部高速费" 不误判为金额', () => {
    const r = parseOrderText('从杭州到南京 18:30 128元 承担全部高速费');
    expect(r.departTime).toBe('18:30');
    expect(r.departEnd).toBe('');
    expect(r.price).toBe(128);
    expect(r.highwayFee).toBeNull();
    expect(r.highwayBy).toBe('passenger');
  });

  it('"不出高速费"识别为车主承担（driver）且不干扰车费', () => {
    const r = parseOrderText('94%顺路 今天13:20-13:35 广州市·番禺区中国农业银行 15.3km 深圳市·龙华区高坳新村 25.8km 订单里程91.7km 不出高速费 含平台奖50元 95.9元 1人愿拼');
    expect(r.price).toBe(95.9);
    expect(r.highwayFee).toBeNull();
    expect(r.highwayBy).toBe('driver');
    expect(r.departDay).toBe('today');
  });

  it('识别"明天/明早"日期标签', () => {
    expect(parseOrderText('明天08:20 从杭州到南京 128元').departDay).toBe('tomorrow');
    expect(parseOrderText('明早8:05 苏州 → 上海 ¥95').departDay).toBe('tomorrow');
  });
});
