"""部署「顺风车参谋」识图中转 Worker 到 Cloudflare（走 REST API，无需 wrangler）。

用法：
  python scripts/deploy_worker.py --token-file <CF_API_TOKEN文件> \
      --opencode-key-file <OPENCODE_KEY文件> --passphrase <自定义口令> \
      [--name sfc-vision-proxy] [--subdomain <workers.dev子域名>] [--account <account_id>]

需要 Cloudflare API Token 权限：Edit Cloudflare Workers 模板（含 Workers Scripts:Edit、Account Settings:Read）。
输出 Worker URL 与 App 设置页三格要填的值。
"""
import argparse
import json
import os
import sys

import requests

API = "https://api.cloudflare.com/client/v4"
HERE = os.path.dirname(os.path.abspath(__file__))
WORKER_JS = os.path.join(HERE, "..", "cloudflare", "worker.js")


def die(msg):
    print("ERROR:", msg)
    sys.exit(1)


def ok_json(r):
    try:
        return r.json()
    except Exception:
        return {"success": False, "errors": [{"message": r.text[:300]}]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--token-file", required=True)
    ap.add_argument("--opencode-key-file", default="")
    ap.add_argument("--amap-key-file", default="")
    ap.add_argument("--passphrase", required=True)
    ap.add_argument("--name", default="sfc-vision-proxy")
    ap.add_argument("--subdomain", default="")
    ap.add_argument("--account", default="")
    args = ap.parse_args()

    token = open(args.token_file, encoding="utf-8").read().strip()
    oc_key = open(args.opencode_key_file, encoding="utf-8").read().strip() if args.opencode_key_file else ""
    amap_key = open(args.amap_key_file, encoding="utf-8").read().strip() if args.amap_key_file else ""
    if not token:
        die("token 为空")
    worker_src = open(WORKER_JS, encoding="utf-8").read()
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {token}"})

    # 1) 账号 ID
    r = s.get(f"{API}/accounts")
    d = ok_json(r)
    if not (r.ok and d.get("success")):
        die(f"读取账号失败: {json.dumps(d.get('errors'), ensure_ascii=False)[:300]}")
    accounts = d.get("result") or []
    if not args.account and not accounts:
        die("token 下没有可见的账号（检查 token 权限）")
    acct = args.account or accounts[0]["id"]
    print("account:", acct, "|", accounts[0].get("name", "") if accounts else "")

    # 2) workers.dev 子域名（没有就注册一个）
    sub = ""
    r = s.get(f"{API}/accounts/{acct}/workers/subdomain")
    d = ok_json(r)
    if r.ok and d.get("success") and (d.get("result") or {}).get("subdomain"):
        sub = d["result"]["subdomain"]
    else:
        cand = args.subdomain or "lllyp78-sfc"
        for method in ("put", "post"):
            r = getattr(s, method)(f"{API}/accounts/{acct}/workers/subdomain", json={"subdomain": cand})
            d = ok_json(r)
            if r.ok and d.get("success"):
                sub = (d.get("result") or {}).get("subdomain") or cand
                break
        if not sub:
            die("注册 workers.dev 子域名失败（可到控制台 Workers & Pages 里手动设置一次）: " + r.text[:300])
    print("workers.dev subdomain:", sub)

    # 3) 上传 Worker 脚本（含绑定：未传 opencode-key-file 时用 keep_bindings 保留已有 secret_text）
    bindings = [
        {"type": "plain_text", "name": "PASSPHRASE", "text": args.passphrase},
        {"type": "plain_text", "name": "SESSION_ID", "text": "sfc-advisor-vision"},
    ]
    if oc_key:
        bindings.append({"type": "secret_text", "name": "OPENCODE_API_KEY", "text": oc_key})
    if amap_key:
        bindings.append({"type": "secret_text", "name": "AMAP_KEY", "text": amap_key})
        print("binding AMAP_KEY secret")
    metadata = {
        "main_module": "worker.js",
        "compatibility_date": "2026-06-01",
        "bindings": bindings,
    }
    if not oc_key:
        metadata["keep_bindings"] = ["secret_text"]
        print("keeping existing secret_text bindings (OPENCODE_API_KEY)")
    files = {
        "metadata": (None, json.dumps(metadata), "application/json"),
        "worker.js": ("worker.js", worker_src.encode("utf-8"), "application/javascript+module"),
    }
    r = s.put(f"{API}/accounts/{acct}/workers/scripts/{args.name}", files=files)
    d = ok_json(r)
    if not (r.ok and d.get("success")):
        die("上传 Worker 失败: " + json.dumps(d.get("errors"), ensure_ascii=False)[:400] + " | " + r.text[:200])
    print("uploaded script:", args.name)

    # 4) 开启 workers.dev 路由
    r = s.post(f"{API}/accounts/{acct}/workers/scripts/{args.name}/subdomain", json={"enabled": True, "previews_enabled": False})
    d = ok_json(r)
    if not (r.ok and d.get("success")):
        r2 = s.put(f"{API}/accounts/{acct}/workers/scripts/{args.name}/subdomain", json={"enabled": True})
        d = ok_json(r2)
        if not (r2.ok and d.get("success")):
            print("WARN: 开启 workers.dev 路由返回异常（可能已默认开启）:", json.dumps(d.get("errors"), ensure_ascii=False)[:300])
    route = (d.get("result") or {}).get("subdomain") if isinstance(d.get("result"), dict) else ""
    host = route or f"{args.name}.{sub}.workers.dev"
    if not host.endswith("workers.dev"):
        host = f"{args.name}.{sub}.workers.dev"

    print("=" * 60)
    print("Worker URL : https://" + host)
    print("App 设置页（截图识图）三格：")
    print("  API 地址 = https://" + host + "/v1/chat/completions")
    print("  API Key  = " + args.passphrase)
    print("  模型名   = deepseek-v4.1-flash")
    print("=" * 60)


if __name__ == "__main__":
    main()
