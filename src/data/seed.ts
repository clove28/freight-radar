/**
 * 货运雷达 · 种子数据（Mock 数据源）
 *
 * 阶段一使用确定性 Mock 数据（固定种子），保证：
 *  1. 每次运行结果一致，测试可复现；
 *  2. 数据形态与真实货运 API 对齐，后续可直接替换为网络数据源。
 *
 * 注：货源用伪随机但种子固定的方式生成，避免纯静态列表的"假"感，
 * 又保证测试稳定。
 */

import type { Cargo, CargoClass, LifeEntry, Vehicle } from '../core/types.js';

/** 城市（覆盖全国主要物流节点 + 山西基地） */
export const CITIES = [
  '临汾', '太原', '大同', '运城', '晋城', '长治', '侯马', '襄汾',
  '石家庄', '北京', '天津', '郑州', '西安', '济南', '青岛', '临沂',
  '合肥', '南京', '苏州', '上海', '杭州', '宁波', '武汉', '长沙',
  '南昌', '广州', '深圳', '佛山', '东莞', '成都', '重庆', '贵阳',
  '昆明', '南宁', '沈阳', '大连', '长春', '哈尔滨', '兰州', '西宁',
  '乌鲁木齐', '福州', '厦门', '泉州',
];

/** 货物池（名称 + 大类） */
export const CARGO_POOL: Array<[string, CargoClass]> = [
  ['黄豆粕', '农产品'], ['饲料', '农产品'], ['粮食', '农产品'], ['玉米', '农产品'],
  ['蔬菜水果', '冷藏'], ['冷冻食品', '冷藏'], ['冷鲜肉', '冷藏'],
  ['日用百货', '普货'], ['纸品', '普货'], ['塑料颗粒', '普货'], ['纺织服装', '普货'],
  ['五金配件', '普货'], ['家电', '普货'],
  ['钢材', '建材'], ['瓷砖', '建材'], ['水泥', '建材'], ['木材', '建材'],
  ['机械设备', '重货'], ['汽车配件', '重货'],
  ['化工原料', '危化'], ['快递快运', '快递'],
];

/** 车型池 */
export const TRUCKS = ['4.2米', '6.8米', '9.6米', '13米高栏', '13米平板', '17.5米平板', '厢式车'];

/** 货主池 */
export const OWNERS = [
  '张老板', '李经理', '王总', '陈师傅', '刘女士', '赵哥',
  '周老板', '吴先生', '郑经理', '孙老板', '马哥', '黄老板',
  '林总', '何师傅', '高老板', '山西粮油配送', '襄汾货运部',
];

/**
 * 种子货主信用（与演示版一致）
 * 张老板 👍 靠谱；襄汾货运部 👎 已进黑名单。
 */
export function seedCredits(): Record<string, { owner: string; score: number; good: number; medium: number; bad: number; total: number; blacklisted: boolean; tags: Record<string, number>; comments: string[] }> {
  return {
    '张老板': { owner: '张老板', score: 4, good: 4, medium: 0, bad: 0, total: 4, blacklisted: false, tags: { '按时装货': 3, '运费准时结': 2 }, comments: [] },
    '李经理': { owner: '李经理', score: 1, good: 1, medium: 0, bad: 0, total: 1, blacklisted: false, tags: { '货好装': 1 }, comments: [] },
    '山西粮油配送': { owner: '山西粮油配送', score: 0, good: 0, medium: 3, bad: 0, total: 3, blacklisted: false, tags: {}, comments: [] },
    '襄汾货运部': { owner: '襄汾货运部', score: -6, good: 0, medium: 0, bad: 2, total: 2, blacklisted: true, tags: { '货损扯皮': 2 }, comments: ['上次少算120kg，互相推诿'] },
  };
}

/** 简易可复现伪随机（mulberry32） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(rnd: () => number, arr: T[]): T => arr[Math.floor(rnd() * arr.length)]!;

/** 城市间距离（伪随机但确定） */
export function distBetween(a: string, b: string): number {
  if (a === b) return 50;
  // 用城市名哈希生成稳定的"距离"，再按真实地理量级放大
  const h = (s: string): number => {
    let x = 0;
    for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0;
    return x;
  };
  return 60 + ((h(a) * 7 + h(b) * 13) % 900) + 40;
}

let seq = 0;

/** 生成一单货源（确定性，由随机函数驱动） */
export function makeCargo(rnd: () => number, ageMinutes: number): Cargo {
  seq += 1;
  const from = pick(rnd, CITIES);
  let to = pick(rnd, CITIES);
  while (to === from) to = pick(rnd, CITIES);
  const [cargo, cls] = pick(rnd, CARGO_POOL);
  const km = distBetween(from, to);
  const wt = Math.round((3 + rnd() * 29) * 10) / 10; // 3–32 吨
  const truck = pick(rnd, TRUCKS);
  // 运费 = 每公里 6–10 元 × 里程（行业大致水平），随货主议价浮动。
  // 成本约 4–5 元/公里（油+高速+杂费），因此净收益约 1–5 元/公里，符合真实分布。
  const perKmRate = 6 + rnd() * 4;
  const price = Math.round((km * perKmRate) / 10) * 10;
  const now = Date.now();
  const pub = now - ageMinutes * 60000;
  const day = ageMinutes < 300 ? '今天' : ageMinutes < 1500 ? '明天' : '后天';
  const hh = 6 + Math.floor(rnd() * 16);
  const mm = Math.floor(rnd() * 60);
  const pickup = `${day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  return {
    id: `C${seq}`, from, to, km,
    cargo, cls, wt, truck, price, pickup,
    owner: pick(rnd, OWNERS),
    phone: `1${pick(rnd, ['38', '39', '50', '51', '52', '55', '57', '58', '59', '86', '87', '88', '89'])}${String(Math.floor(rnd() * 1e8)).padStart(8, '0')}`,
    verified: rnd() < 0.72,
    pub, status: 'open',
  };
}

/** 回程基地城市（保证种子数据里存在回程方向货源） */
export const BASE_CITIES = ['临汾', '太原', '运城'];

/**
 * 生成 n 单货源（种子固定 → 结果确定）。
 * 前 1/4 单强制目的地为回程基地城市且运费上浮 20%，
 * 模拟"基地城市货源充足、回程货议价空间大"的真实场景，
 * 也保证回程/评分相关测试有稳定数据。
 *
 * 另强制包含若干"演示高频线路"（如 广州→武汉、临沂→临汾），
 * 保证 AI 助手的示例查询（"从广州回武汉"）有稳定结果可演示。
 */
export function seedCargoes(n = 60, seed = 20260823): Cargo[] {
  const rnd = mulberry32(seed);
  const list: Cargo[] = [];
  const backhaulCount = Math.max(1, Math.floor(n / 4));

  // 演示高频线路：{from, to, cargo, cls, wt, km, price}
  const demoRoutes: Array<Pick<Cargo, 'from' | 'to' | 'cargo' | 'cls' | 'wt' | 'km' | 'price'>> = [
    { from: '广州', to: '武汉', cargo: '日用百货', cls: '普货', wt: 28, km: 1050, price: 7600 },
    { from: '临沂', to: '临汾', cargo: '黄豆粕', cls: '农产品', wt: 30, km: 640, price: 6200 },
    { from: '武汉', to: '广州', cargo: '五金配件', cls: '普货', wt: 25, km: 1050, price: 7200 },
    { from: '郑州', to: '临汾', cargo: '钢材', cls: '建材', wt: 28, km: 370, price: 3200 },
    { from: '广州', to: '临汾', cargo: '家电', cls: '普货', wt: 26, km: 1780, price: 11800 },
  ];
  demoRoutes.forEach((r, i) => {
    list.push({
      ...r,
      id: `DEMO${i + 1}`,
      truck: '13米高栏',
      pickup: '今天 08:00',
      owner: OWNERS[i % OWNERS.length]!,
      phone: `1390000${String(1000 + i)}`,
      verified: true,
      pub: Date.now() - (i + 1) * 3600000,
      status: 'open',
    });
  });

  for (let i = 0; i < n; i++) {
    const c = makeCargo(rnd, Math.floor(rnd() * 260) + 5);
    if (i < backhaulCount) {
      c.to = pick(rnd, BASE_CITIES);
      c.km = distBetween(c.from, c.to);
      c.price = Math.round((c.km * (6.5 + rnd() * 3.5)) / 10) * 10; // 回程货价优
    }
    list.push(c);
  }
  return list;
}

/** 默认车辆档案（父车：13米高栏，临汾人） */
export function defaultVehicle(): Vehicle {
  return {
    id: 'v-001',
    plate: '晋L·XXXXX',
    truck: '13米高栏',
    maxLoad: 32,
    fuelPer100km: 32,
    fuelPrice: 7.2,
    tollPerKm: 1.2,
    otherCostPerTrip: 180,
    currentCity: '临沂',
    homeCities: ['临汾', '太原'],
    routes: [
      { id: 'r1', from: '临沂', to: '临汾' },
      { id: 'r2', from: '广州', to: '临汾' },
    ],
    // P-02 两段 8 项：车 4 项 + 钱 4 项
    truckLen: 13,
    axis: 6,
    fuelType: 'diesel',
    monthlyPayment: 8000,
    insurancePerYear: 12000,
    maintPerYear: 15000,
    annualKm: 12,
  };
}

/**
 * 种子记账数据（近 30 天，便于 Dashboard / 账本分析展示）
 *
 * 口径与「记一单」一致：往返、固定成本按公里摊销、绿通只免去程。
 * 每单都带结构化分析字段（单程里程 / 回程 / 等待 / 固定成本），
 * 这样新装的演示环境一打开就能看到成本结构、回程对比这些分析，而不是一片 0。
 */
export function seedBooks(): Array<{
  id: string; ts: number; from: string; to: string; fee: number;
  fuel: number; toll: number; other: number; greenSave: number; note: string; cls: string;
  oneWayKm: number; backhaul: 'empty' | 'loaded'; backFee?: number; waitHours?: number; fixedCost: number;
}> {
  const now = Date.now();
  /** 固定成本摊销（元/km）：与车辆档案默认值一致 */
  const FIXED_PER_KM = 1.03;
  /** 等待期折算（元/小时）：60km/h × 固定成本 */
  const WAIT_PER_HOUR = 60 * FIXED_PER_KM;
  /** 杂费（罚款/停车/食宿） */
  const MISC = 150;

  const mk = (o: {
    daysAgo: number; from: string; to: string; oneWayKm: number; fee: number;
    fuel: number; toll: number; cls: string; backhaul: 'empty' | 'loaded';
    backFee?: number; waitHours?: number; green?: number;
  }) => {
    const roundKm = o.oneWayKm * 2;
    const fixedCost = Math.round(roundKm * FIXED_PER_KM);
    const waitHours = o.waitHours ?? 0;
    const waitCost = Math.round(waitHours * WAIT_PER_HOUR);
    const revenue = o.fee + (o.backhaul === 'loaded' ? (o.backFee ?? 0) : 0);
    return {
      id: `B${o.daysAgo}`,
      ts: now - o.daysAgo * 86400000,
      from: o.from,
      to: o.to,
      // fee 存的是「运费合计」（含回程运费），与记一单落库口径一致
      fee: revenue,
      fuel: o.fuel,
      toll: o.toll,
      other: fixedCost + waitCost + MISC,
      greenSave: o.green ?? 0,
      note: `${o.cls}｜回程${o.backhaul === 'empty' ? '空放' : '带货'}｜等待${waitHours}h｜固定成本${fixedCost}`,
      cls: o.cls,
      // km 存往返里程（与记一单一致）：每公里收益、等待成本折算都靠它
      km: roundKm,
      oneWayKm: o.oneWayKm,
      // 燃料类型与本次单价（默认按柴油 6.8 元/L，和车辆档案一致）
      fuelType: 'diesel' as const,
      energyPrice: 6.8,
      backhaul: o.backhaul,
      backFee: o.backhaul === 'loaded' ? o.backFee : undefined,
      waitHours: waitHours || undefined,
      fixedCost,
    };
  };

  return [
    // 绿通果蔬、空放、等 4 小时
    mk({ daysAgo: 2, from: '临沂', to: '临汾', oneWayKm: 640, fee: 8600, fuel: 2450, toll: 1100, cls: '绿通果蔬', backhaul: 'empty', waitHours: 4, green: 620 }),
    // 建材、回程带货
    mk({ daysAgo: 6, from: '临汾', to: '郑州', oneWayKm: 420, fee: 3800, fuel: 1200, toll: 550, cls: '建材', backhaul: 'loaded', backFee: 1200, waitHours: 2 }),
    // 家电、空放、等 6 小时 —— 薄利单
    mk({ daysAgo: 9, from: '郑州', to: '广州', oneWayKm: 1400, fee: 6800, fuel: 2100, toll: 950, cls: '家电', backhaul: 'empty', waitHours: 6 }),
    // 粮食、带货、等 8 小时 —— 最好的一单
    mk({ daysAgo: 13, from: '广州', to: '临汾', oneWayKm: 1780, fee: 9200, fuel: 2650, toll: 1250, cls: '粮食', backhaul: 'loaded', backFee: 2800, waitHours: 8 }),
    // 化工、短途空放 —— 最拉分
    mk({ daysAgo: 18, from: '临汾', to: '太原', oneWayKm: 200, fee: 1600, fuel: 520, toll: 220, cls: '化工', backhaul: 'empty', waitHours: 1 }),
    // 饲料、带货
    mk({ daysAgo: 22, from: '太原', to: '临沂', oneWayKm: 700, fee: 6200, fuel: 1900, toll: 880, cls: '饲料', backhaul: 'loaded', backFee: 800, waitHours: 3 }),
    // 绿通果蔬、空放
    mk({ daysAgo: 26, from: '临沂', to: '临汾', oneWayKm: 640, fee: 8600, fuel: 2450, toll: 1100, cls: '绿通果蔬', backhaul: 'empty', waitHours: 4, green: 620 }),
  ];
}

/**
 * 种子生活账（近 8 天）
 *
 * 真实盈亏 = 货运净收益 − 生活支出，所以演示数据里必须有生活账，
 * 否则「到手多少」这个数永远是虚的。分类覆盖住宿/餐饮/买菜/水果/烟/药/通讯/停车/维修/罚款。
 */
export function seedLife(): LifeEntry[] {
  const now = Date.now();
  const DAY = 86400000;
  const mk = (
    daysAgo: number,
    hour: number,
    category: string,
    amount: number,
    note: string,
    place: string,
  ): LifeEntry => ({
    id: `L${daysAgo}-${hour}-${category}`,
    ts: now - daysAgo * DAY + (hour - 12) * 3600000,
    category,
    amount,
    note,
    place,
  });
  return [
    mk(0, 8, '餐饮', 12, '早点：包子豆浆', '临沂'),
    mk(0, 13, '烟', 25, '一盒', '临沂'),
    mk(0, 19, '餐饮', 35, '服务区快餐', '临沂'),
    mk(1, 8, '餐饮', 42, '兰州拉面', '临汾'),
    mk(1, 12, '水果零食', 18, '苹果两斤', '临汾'),
    mk(1, 21, '住宿', 90, '县城招待所', '临汾'),
    mk(2, 7, '餐饮', 12, '早点', '郑州'),
    mk(2, 15, '买菜做饭', 46, '菜市场：肉菜米', '郑州'),
    mk(2, 20, '药', 35, '感冒药 + 止咳', '郑州'),
    mk(3, 9, '餐饮', 55, '盒饭 + 水', '广州'),
    mk(3, 20, '住宿', 110, '停车场旅店', '广州'),
    mk(3, 22, '烟', 25, '一盒', '广州'),
    mk(4, 11, '洗车停车', 30, '停车过夜', '临沂'),
    mk(4, 18, '餐饮', 38, '小炒', '临沂'),
    mk(5, 8, '餐饮', 45, '早饭 + 午饭', '太原'),
    mk(5, 21, '住宿', 80, '路边旅店', '太原'),
    mk(5, 22, '水果零食', 22, '香蕉 + 瓜子', '太原'),
    mk(6, 12, '餐饮', 28, '面条', '临汾'),
    mk(6, 16, '通讯', 50, '话费充值', '临汾'),
    mk(7, 10, '维修', 260, '换刹车片', '临沂'),
    mk(7, 21, '住宿', 95, '服务区旅店', '临沂'),
    mk(7, 14, '罚款', 200, '违停', '临沂'),
  ];
}
