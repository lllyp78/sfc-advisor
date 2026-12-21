// 地址栏带参导入：?text=订单文案
// 给「系统分享目标（Android Web Share Target）」「iPhone 快捷指令」「Tasker/MacroDroid 等自动化」共用的入口。
// 工具只接收用户自己从平台里分享/复制出来的文字，不接触平台 App 或接口。

export const IMPORT_TEXT_MAX = 4000;

/**
 * 从 location.search（如 "?title=x&text=..."）里取出要导入的订单文本。
 * 只认 text 参数（Android 分享文本、快捷指令拼的、MacroDroid 传的都放 text）；没有/为空/超长返回 ''。
 */
export function extractImportText(search) {
  const raw = String(search || '');
  if (!raw) return '';
  let params;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return '';
  }
  const text = String(params.get('text') || '').trim();
  if (!text || text.length > IMPORT_TEXT_MAX) return '';
  return text;
}

/**
 * 处理完导入后把地址栏里的 text 参数清掉（避免刷新/切回重复弹表单）。
 * @param {Location} [loc]
 * @param {History} [hist]
 */
export function cleanImportUrl(loc = typeof location !== 'undefined' ? location : null, hist = typeof history !== 'undefined' ? history : null) {
  if (!loc || !hist || !loc.search) return;
  try {
    const params = new URLSearchParams(loc.search);
    if (!params.has('text')) return;
    params.delete('text');
    const rest = params.toString();
    hist.replaceState(null, '', loc.pathname + (rest ? '?' + rest : '') + (loc.hash || ''));
  } catch {
    /* 忽略 */
  }
}

/**
 * 编码一键配置链接的 hash（#setup=<base64url>），口令只放在 hash 里，不经过服务端日志。
 */
export function encodeSetupHash(payload) {
  const json = JSON.stringify(payload || {});
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `#setup=${b64}`;
}

/** 从 location.hash 提取 #setup=... 配置对象；非法返回 null */
export function extractSetupHash(hash) {
  const raw = String(hash || '');
  const m = raw.match(/#setup=([A-Za-z0-9\-_]+)/);
  if (!m) return null;
  try {
    let b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

export function cleanSetupHash(loc = typeof location !== 'undefined' ? location : null, hist = typeof history !== 'undefined' ? history : null) {
  if (!loc || !hist || !String(loc.hash || '').startsWith('#setup=')) return;
  try {
    hist.replaceState(null, '', loc.pathname + (loc.search || ''));
  } catch {
    /* 忽略 */
  }
}
