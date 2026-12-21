// 顺风车参谋 — 识图 + 高德路线中转 Worker（Cloudflare Workers）
// 作用：
//   1. 视觉识图：手机 App → POST /v1/chat/completions（校验口令 + CORS）→ OpenCode Go 网关
//   2. 高德路线：手机 App → GET /amap/v3/...（校验口令 + CORS，服务端注入 AMAP_KEY，免手机填 key）→ 高德 Web 服务
//
// 部署方式见 scripts/deploy_worker.py（通过 Cloudflare API 部署），环境绑定：
//   OPENCODE_API_KEY（Secret）= 你的 OpenCode Go API key（oc_sk_...，只在 Worker 里，不进 App）
//   AMAP_KEY（Secret，可选）  = 你的高德 Web 服务 Key（只在 Worker 里，手机零配置用精确路线）
//   PASSPHRASE（Text）        = 自定义口令（App 设置页「API Key」填这个，不是 OpenCode key）
//   SESSION_ID（Text，可选）  = x-opencode-session 固定会话号，默认 sfc-advisor-vision

const UPSTREAM = 'https://opencode.ai/inference/go/openai/v1/chat/completions';
const AMAP_BASE = 'https://restapi.amap.com';
const AMAP_ALLOWED_PATHS = new Set(['/v3/geocode/geo', '/v3/direction/driving', '/v3/distance']);
// 允许跨域的来源（线上 PWA + 本地调试）
const ALLOWED_ORIGINS = [
  'https://lllyp78.github.io',
  'http://localhost:4173',
  'http://localhost:5173',
];

function corsHeaders(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': ok,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResp(obj, status, origin) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...corsHeaders(origin) },
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    const url = new URL(request.url);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!env.PASSPHRASE || token !== env.PASSPHRASE) {
      return jsonResp({ error: { message: 'Unauthorized (bad passphrase)' } }, 401, origin);
    }

    // ---- 1) 高德 Web 服务中转：GET /amap/v3/... ----
    if (request.method === 'GET' && url.pathname.startsWith('/amap/')) {
      const subPath = url.pathname.slice('/amap'.length);
      if (!AMAP_ALLOWED_PATHS.has(subPath)) {
        return jsonResp({ error: { message: 'Unsupported amap path' } }, 404, origin);
      }
      if (!env.AMAP_KEY) {
        return jsonResp({ error: { message: 'Worker 未配置 AMAP_KEY' } }, 503, origin);
      }
      const params = new URLSearchParams(url.searchParams);
      params.set('key', env.AMAP_KEY);
      try {
        const up = await fetch(`${AMAP_BASE}${subPath}?${params.toString()}`);
        const headers = new Headers(corsHeaders(origin));
        const ct = up.headers.get('content-type');
        if (ct) headers.set('content-type', ct);
        return new Response(up.body, { status: up.status, headers });
      } catch (e) {
        return jsonResp({ error: { message: 'amap upstream error: ' + String(e) } }, 502, origin);
      }
    }

    // ---- 2) 视觉识图中转：POST /v1/chat/completions ----
    if (request.method !== 'POST' || !url.pathname.endsWith('/chat/completions')) {
      return jsonResp({ error: { message: 'Not found' } }, 404, origin);
    }
    try {
      const up = await fetch(UPSTREAM, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.OPENCODE_API_KEY}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          // OpenCode Go 要求第三方客户端带稳定的 x-opencode-session
          'x-opencode-session': env.SESSION_ID || 'sfc-advisor-vision',
          'User-Agent': env.USER_AGENT || 'sfc-advisor/0.2 (+https://lllyp78.github.io/sfc-advisor/)',
        },
        body: request.body,
      });
      const headers = new Headers(corsHeaders(origin));
      const ct = up.headers.get('content-type');
      if (ct) headers.set('content-type', ct);
      return new Response(up.body, { status: up.status, headers });
    } catch (e) {
      return jsonResp({ error: { message: 'upstream error: ' + String(e) } }, 502, origin);
    }
  },
};
