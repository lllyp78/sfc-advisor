# AI 工作流程与快速命令

## 工作流程
1. 先读 `README.md` 与 `docs/架构设计.md` 了解模块与口径（增量/全程、时延/等待/晚到、服务费率等）。
2. 需求不明确先问；写代码前先说明方案（项目规则 1）。
3. 逻辑类改动：先在 `tests/` 加/改测试 → 改 `src/core/` → `npx vitest run` 全绿。
4. 页面类改动：改 `src/views` / `src/components` → `npx vite build` → 用本地预览（`npx vite preview --port 4173 --strictPort`）在浏览器里点一遍关键流程：
   - 评估页：填行程 → 粘贴解析 → 保存 → 看卡片数字
   - 凑单页：勾选 → 计算 → 看组合与接送顺序
   - 记录页：记入流水 → 编辑设“已完成” → 看统计与柱状图
   - 设置页：参数显示 / 导出导入
   - 注意：构建后若浏览器里还是旧代码，先注销 service worker + 删 caches 再刷新。
5. 改了参数/功能同步更新 README 参数表、使用指南、`.claude/CLAUDE.md` 更新记录。

## 快速命令
```bash
npm install                         # 安装依赖
npm run dev                         # 开发预览 :5173
npx vitest run                      # 全部测试（tests/，64+ 用例）
npx vitest run tests/optimizer.test.js   # 单个测试文件
npm run build                       # 构建 dist/
npm run preview -- --port 4173      # 预览构建产物
python scripts/gen_icons.py         # 重新生成 PWA 图标
```

## 代码约定
- 中文注释；纯函数优先；不引额外依赖（目前只有 vue + vite + vite-plugin-pwa + vitest）。
- `src/core/*` 不得 import Vue 或访问 window/localStorage。
- 所有设置数字读取用 `num(v, fallback)`；展示用 `src/format.js`（`yuan` / `fmtMin` / `addMinToClock` / `VERDICT_META` / `STATUS_META`）。
- 状态持久化由 `store.js` 的 watch 自动完成，不要在组件里直接写 localStorage。
- 数据库存储分离规则：本项目数据量小，仅用浏览器 localStorage 单键存储 + JSON 导出备份，不涉及 SQLite。
