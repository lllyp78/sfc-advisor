import { describe, it, expect } from 'vitest';
import {
  extractImportText,
  cleanImportUrl,
  encodeSetupHash,
  extractSetupHash,
  cleanSetupHash,
  IMPORT_TEXT_MAX,
} from '../src/core/importUrl.js';

describe('extractImportText', () => {
  it('解析 URL 编码的中文订单文本', () => {
    const raw = '【滴滴顺风车】乘客1人 今天18:30 从杭州东站到南京南站 愿意支付 128元';
    const s = '?text=' + encodeURIComponent(raw);
    expect(extractImportText(s)).toBe(raw);
  });

  it('Web Share Target 的 GET 参数格式：title/text/url 混在一起取 text', () => {
    const s = '?title=' + encodeURIComponent('订单详情') + '&text=' + encodeURIComponent('嘀嗒 2位 19:00 嘉兴 → 南京 ¥95') + '&url=' + encodeURIComponent('https://example.com/x');
    expect(extractImportText(s)).toBe('嘀嗒 2位 19:00 嘉兴 → 南京 ¥95');
  });

  it('+ 号按空格解码', () => {
    expect(extractImportText('?text=hello+world')).toBe('hello world');
  });

  it('没有 text / 空 text / 纯空白 → 空串', () => {
    expect(extractImportText('')).toBe('');
    expect(extractImportText('?foo=bar')).toBe('');
    expect(extractImportText('?text=')).toBe('');
    expect(extractImportText('?text=%20%20%20')).toBe('');
    expect(extractImportText(null)).toBe('');
    expect(extractImportText(undefined)).toBe('');
  });

  it('超长文本丢弃（防止乱传）', () => {
    const long = 'a'.repeat(IMPORT_TEXT_MAX + 1);
    expect(extractImportText('?text=' + long)).toBe('');
    const ok = 'a'.repeat(IMPORT_TEXT_MAX);
    expect(extractImportText('?text=' + ok)).toHaveLength(IMPORT_TEXT_MAX);
  });

  it('text 前后空白会 trim', () => {
    expect(extractImportText('?text=' + encodeURIComponent('  杭州 → 南京  '))).toBe('杭州 → 南京');
  });
});

describe('cleanImportUrl', () => {
  function fakeLoc(search, pathname = '/repo/', hash = '') {
    return { search, pathname, hash };
  }
  it('删掉 text 参数，保留其它参数和 hash', () => {
    const loc = fakeLoc('?text=abc&foo=1', '/repo/', '#top');
    const calls = [];
    const hist = { replaceState: (...a) => calls.push(a) };
    cleanImportUrl(loc, hist);
    expect(calls.length).toBe(1);
    expect(calls[0][2]).toBe('/repo/?foo=1#top');
  });
  it('只有 text 时清成纯路径', () => {
    const loc = fakeLoc('?text=abc');
    const calls = [];
    cleanImportUrl(loc, { replaceState: (...a) => calls.push(a) });
    expect(calls[0][2]).toBe('/repo/');
  });
  it('没有 text 参数不动地址栏', () => {
    const calls = [];
    cleanImportUrl(fakeLoc('?foo=1'), { replaceState: (...a) => calls.push(a) });
    expect(calls.length).toBe(0);
  });
  it('空 search / 缺参数不报错', () => {
    cleanImportUrl(fakeLoc(''), { replaceState: () => {} });
    cleanImportUrl(null, null);
  });
});

describe('encodeSetupHash / extractSetupHash（一键配置链接）', () => {
  it('支持中文家庭地址与接口配置的编解码往返', () => {
    const payload = {
      v: { endpoint: 'https://example.workers.dev/v1/chat/completions', apiKey: 'pass123', model: 'deepseek-v4.1-flash' },
      useWorkerAmap: true,
      homeAddress: '深圳市宝安区XX小区',
      costPerKm: 0.12,
      largeText: true,
    };
    const hash = encodeSetupHash(payload);
    expect(hash.startsWith('#setup=')).toBe(true);
    expect(extractSetupHash(hash)).toEqual(payload);
  });

  it('非法 hash 返回 null；cleanSetupHash 清掉地址栏 hash', () => {
    expect(extractSetupHash('')).toBeNull();
    expect(extractSetupHash('#other=1')).toBeNull();
    expect(extractSetupHash('#setup=%%%')).toBeNull();
    const calls = [];
    cleanSetupHash({ pathname: '/sfc/', search: '', hash: '#setup=abc' }, { replaceState: (...a) => calls.push(a) });
    expect(calls[0][2]).toBe('/sfc/');
  });
});
