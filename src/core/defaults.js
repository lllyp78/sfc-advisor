// 平台列表与默认参数
export const PLATFORMS = [
  { key: 'didi', name: '滴滴', short: '滴', color: '#f97316' },
  { key: 'dida', name: '嘀嗒', short: '嗒', color: '#16a34a' },
  { key: 'hello', name: '哈啰', short: '哈', color: '#2563eb' },
  { key: 'gaode', name: '高德', short: '高', color: '#0891b2' },
  { key: 'other', name: '其他', short: '他', color: '#6b7280' },
];

export const PLATFORM_MAP = Object.fromEntries(PLATFORMS.map((p) => [p.key, p]));

export function platformName(key) {
  return PLATFORM_MAP[key]?.name || '其他';
}

/**
 * 默认设置。说明：
 * - costPerKm：电车每公里能耗成本（元），默认 0.12（青菜的车：每公里 1 毛多）
 * - feeRate：平台服务费率（%）。各平台实际扣点不同、长途/短途也可能不同，
 *   先给 10% 占位，后续按真实订单结算金额在设置页校准。
 * - minHourly：目标时薪（元/小时），低于它标"时薪偏低"
 * - maxDetourKm：可接受的最大绕路公里数
 * - seats：可拼乘客位数（不含司机），按车辆核定载客调整
 * - routeFactor：估算模式下 直线距离 → 驾驶距离 的放大系数
 * - timeWindowMin：乘客约定时间与预计到达时间的宽容值（分钟）
 */
export const DEFAULT_SETTINGS = {
  costPerKm: 0.12,
  platforms: {
    didi: { feeRate: 10 },
    dida: { feeRate: 10 },
    hello: { feeRate: 10 },
    gaode: { feeRate: 10 },
    other: { feeRate: 10 },
  },
  minHourly: 30,
  maxDetourKm: 15,
  seats: 3,
  routeFactor: 1.3,
  timeWindowMin: 30,
  maxOnboardWaitMin: 20, // 车上已有乘客时，接下一单最多干等分钟数；0 = 不限
  stopBufferMin: 3, // 每次接/送乘客上下车预留缓冲分钟数；0 = 不限
  maxPaxDetourRatio: 1.5, // 乘客在车实际用时 / 直达用时上限（如 1.5 表示最多多花 50%）；0 = 不限
  defaultHighwayFee: 0, // 车主承担高速费但未填金额时的默认估算（元）；0 = 不估算只标风险
  defaultPlatform: 'didi', // 常用默认平台（识图看不出 logo 时自动使用）
  // ---- 组合约束（凑单页「本趟约束」面板，存这里以便下次打开还在）----
  maxOrders: 3, // 本趟最多接几单；0 = 不限（仍受座位数限制）
  minProfit: 0, // 最少总净利（元）
  maxTotalKm: 0, // 最大总里程（km）；0 = 不限
  latestArrival: '', // 最晚到达终点时间 "HH:mm"；空 = 不限
  objective: 'net', // 目标函数：net 净赚优先 / hourly 时薪优先 / perKm 每公里优先
  avoidDriverToll: false, // 不接需要车主承担（含平摊）高速费的单
  amapKey: '',
  useWorkerAmap: false, // 开启后走 Worker 托管的高德接口，手机免填高德 key
  largeText: true, // 中老年友好大字简洁模式
  homeAddress: '', // 家庭地址（一键接单回家）
  vehicleType: 'ev', // ev 电车 / gas 油车 / hybrid 混动
  chargeCost: 50, // 充满一次电 / 加满一次油费用（元）
  chargeRangeKm: 400, // 满电 / 满油大概能跑多少公里
  vision: { endpoint: '', apiKey: '', model: '' },
};

/** 安全取数字：空串 / null / 非数字 → 回退值（注意不能用 ||，0 是合法值） */
export function num(v, fallback) {
  if (v === '' || v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 深合并默认设置（用户旧版本保存的数据缺字段时用默认值补齐） */
export function mergeSettings(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const platforms = { ...DEFAULT_SETTINGS.platforms };
  for (const key of Object.keys(platforms)) {
    const v = s.platforms?.[key]?.feeRate;
    if (typeof v === 'number' && Number.isFinite(v)) platforms[key] = { feeRate: v };
  }
  const objective = ['net', 'hourly', 'perKm'].includes(s.objective) ? s.objective : DEFAULT_SETTINGS.objective;
  const defaultPlatform = PLATFORM_MAP[s.defaultPlatform] ? s.defaultPlatform : DEFAULT_SETTINGS.defaultPlatform;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    objective,
    defaultPlatform,
    platforms,
    vision: { ...DEFAULT_SETTINGS.vision, ...(s.vision || {}) },
  };
}
