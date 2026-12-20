// 顺风车参谋 — 识图中转 Worker（Cloudflare Workers）
// 作用：浏览器的 PWA 不能直连 opencode.ai（CORS），由本 Worker 中转：
//   手机 App → 本 Worker（校验口令 + 允许跨域）→ OpenCode Go 网关（OpenAI 兼容 chat/completions）
//
// 部署方式见 scripts/deploy_worker.py（通过 Cloudflare API 部署），需要 3 个环境绑定：
//   OPENCODE_API_KEY（Secret）= 你的 OpenCode Go API key（oc_sk_...，只在 Worker 里，不进 App）
//   PASSPHRASE（Text）        = 自定义口令（App 设置页「API Key」填这个，不是 OpenCode key）
//   SESSION_ID（Text，可选）  = x-opencode-session 固定会话号，默认 sfc-advisor-vision
//
// App 设置页（截图识图）：
//   API 地址 = https://<worker>.workers.dev/v1/chat/completions
//   API Key  = PASSPHRASE
//   模型名   = deepseek-v4.1-flash
//
// 说明：为了省 CPU（Workers 免费版每次 10ms），请求体和响应体都按流原样透传，不做 JSON 解析。

const UPSTREAM = 'https://opencode.ai/inference/go/openai/v1/chat/completions';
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
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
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
    if (request.method !== 'POST' || !url.pathname.endsWith('/chat/completions')) {
      return jsonResp({ error: { message: 'Not found' } }, 404, origin);
    }
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!env.PASSPHRASE || token !== env.PASSPHRASE) {
      return jsonResp({ error: { message: 'Unauthorized (bad passphrase)' } }, 401, origin);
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
