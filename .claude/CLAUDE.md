# 顺风车参谋（sfc-advisor）— 项目级 AI 上下文

## 项目类型
手机优先的顺风车接单决策辅助 PWA（Vue 3 + Vite + VitePWA），纯前端、无后端、无数据库服务器。
只做算账、凑单、记账；**不调用平台接口、不自动抢单、不抓平台数据**（合规红线，任何改动都不得引入）。
在线地址：<https://lllyp78.github.io/sfc-advisor/>（GitHub 仓库 `lllyp78/sfc-advisor`，push main 自动部署）

## 关键文件路径
- `README.md` — 总说明、参数配置、高德 key 申请、已知限制
- `docs/使用指南.md` / `docs/架构设计.md` — 使用操作 / 模块与算法
- `src/core/` — 纯逻辑（无 Vue 依赖，必须有单测）：
  `pricing.js` 单笔收益 · `planner.js` 多单决策求解器（≤8 单精确 / >8 单 beam，约束+目标函数+排除原因） · `optimizer.js` 旧版小规模精确引擎（单测保留） · `parser.js` 文本解析 · `geo.js`/`cities.js` 估算路线 ·
  `routing.js`/`amap.js` 路线抽象与高德适配（Web 服务 REST，串行限流队列 + 本地路线缓存） · `vision.js` 视觉识图 · `importUrl.js` 地址栏带参导入（?text=） · `stats.js` 统计 · `defaults.js` 默认值与 `num()`
- `.github/workflows/deploy.yml` — push main 自动测试+构建+发布 GitHub Pages
- `src/store.js` — 全局 reactive 状态、localStorage 持久化（键 `sfc-advisor-v1`）、评估/凑单/记录动作
- `src/views/` — `EvaluateView.vue` / `CombineView.vue` / `RecordsView.vue` / `SettingsView.vue`
- `src/components/` — `TripCard` `OrderCard` `OrderForm` `PlaceInput` `RecordEdit` `DailyBars`
- `src/format.js` — 展示格式化与标签映射
- `tests/` — vitest 单测 + `store.test.js` 集成测试
- `scripts/gen_icons.py` — 生成 `public/icon-192.png` / `icon-512.png`

## 重要规则
1. 核心业务逻辑放 `src/core/` 纯函数，先在 `tests/` 写测试；`npx vitest run` 必须全绿。
2. 设置数字统一走 `num(v, fallback)`（空串回退默认值；**0 是合法值，禁止 `||` 兜底**）。
3. `planCombos` / `optimizeCombos` 的 `orderIdxs` / `stops[].idx` 都是传入 orders 的**全局下标**；CombineView 的 `results[].orders` 必须是完整已选快照。planner 点编号约定：0=S 起点，1=E 终点，订单 gIdx 上车=2+2*gIdx、下车=3+2*gIdx（与 `store.solveCombos` 的 `pts` 顺序对齐）。凑单页入口是 `store.solveCombos(selectedOrders, onProgress)` → `router.buildMatrix` → `planCombos`。
3b. 组合约束存在 `state.settings`：`maxOrders`(0=不限)/`minProfit`/`maxTotalKm`(0=不限)/`latestArrival`/`objective`(net|hourly|perKm)/`avoidDriverToll`；新增约束要同步 `planner.readConstraints`、`CombineView` 约束面板与 watch 失效列表、`mergeSettings`、README 参数表。
4. 地点文本→地点对象统一走 `ensureResolved` / `resolvePlaceText`；编辑订单一律清掉 `origin/dest` 重新解析。
5. 不接受任何“调平台接口/自动抢单/爬订单大厅”的需求；订单数据来源只允许：粘贴文本、截图识图、手动录入。
6. 手机优先布局（`max-width: 560px`，底部 tabbar，弹层底部弹出）；不引 UI 框架，纯 CSS 变量（含深色模式）。
7. 改动后：`npx vitest run && npx vite build`；涉及 PWA/service worker 的浏览器验证要先清 SW/caches 再刷新。
8. 文档同步：改了参数默认值或功能 → 更新 README 参数表与 `docs/使用指南.md`。
9. 高德 key 只允许用户填在设置页（localStorage），**禁止写进源码/文档/提交**。高德是「Web服务」类型 key（不是 JS API）；个人 key 约 3 QPS，所有高德请求必须走 `amap.js` 的串行队列（不要绕过它并发 fetch）。
10. 测试里高德适配用 `createAmapRouter(key, { fetchImpl, sleepImpl, minIntervalMs: 0 })` 注入假 fetch，不打真实接口。
11. 部署：仓库 `lllyp78/sfc-advisor` 的 main 分支 → GitHub Actions 自动发布到 Pages。提交前确认没有把高德 key、视觉 API key、测试数据写进仓库文件（key 只在用户浏览器 localStorage）。

## 最近更新记录
- 2026-12-21 v0.3.0：「顺风车参谋 2.0」普通司机友好改造全 3 步落地——
  ① 开箱即用 + 大字瘦身：`cloudflare/worker.js` 新增 `/amap/v3/...` 高德中转路由（`scripts/deploy_worker.py` 支持 `--amap-key-file` 绑定 `AMAP_KEY`），`amap.js`/`routing.js` 支持 Worker 托管高德；`importUrl.js` 新增 `#setup=` 一键配置链接（发给家人点开即自动配好）；默认开启「大字简洁模式」，设置页拆为「常用设置（含油/电车傻瓜算电费、家庭地址）」与默认折叠的「高级参数与接口配置」；
  ② 人话结果页 + 快速替补：`CombineView` `#1` 方案重构为大字收益区 + 白话推荐理由 + 每单「✓ 接了 / 被抢了」一键锁定或剔除重算，明细与路线图默认折叠；
  ③ 自由挣钱模式 + 一键回家：`TripCard` 支持「🚗 顺路/回家」与「💰 出门挣钱」双模式切换及「🏠 一键回家」；`planner.js` 与 `store.js` 支持 `freeMode`（无固定终点，开启空返按最后下车点返回出发地算成本与时长）。172 个测试全绿。
- 2026-12-20 v0.2.7：第四阶段（路线图 + 组合记账 + 实测校准）全落地——
  ① `RouteMap.vue`：离线零依赖 SVG 路线示意图（蓝虚线原计划、绿实线拼单顺序、编号标注起终与各单上下车点）；
  ② 组合方案一键记账与防重复：`store.js` 新增 `addRecordsFromCombo`（共享电费/高速费/里程/时长均摊、各单分平台记收入）与 `isOrderRecorded`（单笔与组合均防重复记账）；
  ③ 参数实测校准：`stats.js` 新增 `calibrationSummary`，`RecordsView` 基于已完成流水展示实测每公里电费与各平台扣点，支持一键校准到设置。169 个测试全绿。
- 2026-12-20 v0.2.6：第三阶段（提升效率）全落地——
  ① 跨页自动重算：`CombineView` 内存缓存上次求解签名与结果，切到「设置」改参数再回来自动重算，未改参则秒恢复上次结果；
  ② 无解放宽建议：`planner.js` 无解时输出 `suggestions`（差多少利润 / 需放宽几公里绕路 / 需推迟几分钟到达 / 关闭高速费过滤等），`CombineView` 一键「应用建议」并重算；
  ③ 推荐方案折叠：`#1 🏆 最优` 默认展开，`#2..#N` 默认展示摘要并可一键展开明细与接送顺序；
  ④ 新增订单提醒：检测到未勾选的候选单时顶部提示「加入并求解」。167 个测试全绿。
- 2026-12-20 v0.2.5：第一+第二阶段（算准+动态凑单）全落地——
  ① P0 算账纠偏：同城 0km 不再虚报天价时薪（`distanceUnreliable` 降级 `fair`）；单单评估共用座位数硬约束；全渠道录入去重（`findDuplicateOrder`）；保守返程同时计入返程里程/时长/电费且记入流水与评估净利完全一致；新增 `departDay` 区分今/明天并拦截跨日误拼；`defaultHighwayFee` 估算未知车主高速费并标 `tollRisk`；设最晚到达但缺出发时间时内联提醒补填；
  ② P1 动态凑单：订单支持「🔒 锁定已接」（求解必含锁定单）；锁定后每个加单方案附带「多接这一单值不值」增量分析（多赚/多跑/多花/增量时薪/已接乘客延迟/剩座）；新增 `stopBufferMin`（默认 3 分）与 `maxPaxDetourRatio`（默认 1.5 倍）；单笔地址解析失败自动跳过不阻塞整批求解。166 个测试全绿。
- 2026-12-20 v0.2.4：实战体验优化两步全落地——
  ① 批量识图与硬伤修复：`vision.js` 改为提取列表图全部可见订单 + 顶部常用路线、`recognizeOrderImages` 多图并行（并发 3）+ 自动去重 + `cleanAddressText` 清理省略号/残缺括号；`EvaluateView` 支持 `multiple` 选图、进度条与轻量「批量确认清单」（含价格被遮挡提示、一键同步行程）；
  ② 算账与凑单纠偏：`parser.js` / `vision.js` 把「不出高速费」识别为 `driver`（车主承担），`pricing.js` 对车主承担但未填金额给醒目提醒；`planner.js` 新增 `maxOnboardWaitMin`（默认 20 分，车上已有乘客时禁止长时间干等），并修复 `avoidDriverToll` 对零金额车主高速费漏放；
  ③ 手机端顺手度：`TripCard` 可折叠 + 常用路线保存/一键切换；估算模式同城坍缩为 0km 时用截图接驾/偏离/订单距离兜底；`OrderCard` 提亮「已支付」「不出高速费」「含奖」「价格被挡」徽章；`SettingsView` 新增默认平台与载客等待上限；`CombineView` 约束默认折叠+自动全选；`EvaluateView` 增加「去凑单」和「清空」按钮。155 个测试全绿。
- 2026-12-20 v0.2.3：Cloudflare Worker 识图中转上线——`cloudflare/worker.js`（Origin 白名单 CORS、Bearer 口令校验、
  请求/响应流式透传省 CPU、转发 `opencode.ai/inference/go/openai/v1/chat/completions`，带 `x-opencode-session` + 自有 UA；
  无 /debug）；`scripts/deploy_worker.py` 走 Cloudflare API 部署（workers.dev 子域 lllyp78-sfc、worker 名 sfc-vision-proxy、
  OPENCODE_API_KEY 存 secret_text）。App 设置页三格填 Worker URL / 口令 / `deepseek-v4.1-flash`（URL、口令、账号信息**不入库**，在本机 `D:\tools\sfc_worker_config.txt`）。
  实测：4 张截图经 Worker 识别全对（列表只取第一单、平台填 other）、预览页上传 s2 端到端通过。
  坑：新 workers.dev 子域要几分钟才生效；Python-urllib 默认 UA 会被 Cloudflare 边缘拦成 403 `error code: 1010`（浏览器/curl UA 正常，勿误判成 Worker 代码问题）。
- 2026-12-19 v0.2.2：识图提示词收紧（列表截图只取最上面第一单且字段不跨单；platform 看不到平台名称/logo 填 other 不猜；
  highwayBy 明确“承担全部高速费”→passenger）。本机装了本地开源识图 Ollama + qwen2.5vl:7b（D:\tools\ollama，Vulkan 后端，
  启动脚本 D:\tools\start_ollama.bat，API http://localhost:11434/v1/chat/completions，Key 任意，模型 qwen2.5vl:7b；
  GitHub 直连被墙 → 用本机 Clash 代理 127.0.0.1:7897 + 16 线程分段下载 zip 并校验 sha256）。实测：单笔截图字段基本全对，列表截图会串单。
- 2026-12-19 v0.2.1：按滴滴车主端截图（广深顺风车订单卡片）补齐字段——① `seatType` 愿拼/独享（独享只单独成单、不进组合搜索）；
  ② `departEnd` 出发时间段（`windowTiming` 抽到 pricing.js，单笔评估与 planner 共用；早于开始等待、晚于结束才算晚到）；
  ③ `highwayBy='negotiable'` 可协商高速费（按乘客承担、不计成本、不进 avoidDriverToll 排除）；「承担全部高速费」→ passenger；
  ④ parser 支持 `1人愿拼/2人独享`、`16:35-16:50`、`含平台奖xx元`（价格匹配前先剔除标签短语）、`xx%顺路`；vision prompt 增加 seatType/departEnd/negotiable。
  OrderForm 加拼座类型/到（可选）/可协商；OrderCard/CombineView 显示独享/愿拼/时间段。146 个测试全绿。
- 2026-12-19 v0.2.0：凑单 2.0「多单决策求解器」——候选 30 单；`planner.js`（≤8 单精确枚举 / >8 单 beam search 宽度 40）；
  本趟约束：最多接单数、最少总利润、最大总里程、最晚到达终点、排序目标（净赚/时薪/每公里）、不接需车主出高速费的单；
  未入选订单给原因；建议接送顺序（含等待/ETA）随方案输出。
  高德矩阵改用「距离测量」一对多接口（`amap.distances`，≤50 起点/次；N 点 ≤N 次请求）+ `router.buildMatrix`，12 单 ~11s、30 单 ~22s。124 个测试全绿。
- 2026-12-19 v0.1.2：快捷录入（合规减少手工操作）——① 粘贴弹层「从剪贴板读取」一键解析；② 地址栏 `?text=` 导入
  （`importUrl.extractImportText/cleanImportUrl`，store 启动置 `pendingImport`，EvaluateView onMounted 消费并弹表单）；
  ③ manifest `share_target`（GET）安卓分享面板“分享订单 → 顺风车参谋”；iPhone 用快捷指令拼同样链接（写进使用指南）。
  部署：GitHub Pages + Actions 工作流，地址 https://lllyp78.github.io/sfc-advisor/ 。90 个测试全绿。
- 2026-12-19 v0.1.1：高德适配从 JS API 改为 **Web 服务 REST API**（用户的 key 是 Web服务 类型；CORS 直连，无需 securityJsCode）；
  实测 key 约 3 QPS → 加全局串行队列（最小间隔 360ms）+ 限流/网络重试 + 坐标/路线 localStorage 持久缓存；
  同一点（<50m）路线短路为 0；设置页去掉安全密钥字段。浏览器实测真实路线（杭州东站→南京南站 271.8km/3h30m）与凑单矩阵通过。80 个测试全绿。
- 2026-12-19 v0.1：初版。评估（增量/全程双口径 + 结论标签）、凑单（枚举子集 + 合法接送序列 + 时间窗/座位约束）、
  记录（周/月统计 + 近 14 天柱状图 + 平台分布）、设置（参数/费率/高德/视觉模型/备份）、PWA 离线。
  修复凑单单跑非首单时下标越界崩溃（快照改用完整已选列表，加回归测试）。64 个测试全绿。
