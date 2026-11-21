/**
 * 货运雷达 · 前端算账模型（往返口径）
 *
 * 与旧版 cost.ts（只算单程）的区别：
 *   1. 单票永远按「往返」算：车到地方总得回来，空放也是成本
 *   2. 固定成本按公里摊销：折旧/保险/保养/轮胎不是不花钱，只是没在加油时花
 *   3. 绿通只免去程过路费，回程照收
 *   4. 过路费按 ETC 95 折
 *
 * 纯函数，页面只负责收集输入与展示结果，计算全部在这里完成。
 */
import type { Vehicle } from '../api/types';

/** ETC 折扣：大货车基本都装了 ETC */
export const ETC_DISCOUNT = 0.95;

/** 固定成本默认摊销（元/公里）：(月供 8000×12 + 保险 1.2万 + 保养轮胎 1.5万) ÷ 12万公里 */
export const DEFAULT_FIXED_PER_KM = 1.03;

/** 等待期固定成本折算：车停着不跑，但固定成本照烧，按 60km/h 折算成每小时 */
const WAIT_KM_PER_HOUR = 60;

/** 回程状态 */
export type BackhaulMode = 'empty' | 'loaded';

export interface CalcInput {
  /** 单程里程（公里） */
  km: number;
  /** 运费（元） */
  fee: number;
  /** 是否绿通（去程免过路费） */
  green: boolean;
  /** 回程：空放 / 带货 */
  backhaul: BackhaulMode;
  /** 回程运费（带货时填写） */
  backFee: number;
  /** 装卸等待小时 */
  waitHours: number;
  /** 其他支出：罚款、停车、食宿 */
  otherCost: number;
  /** 车辆参数 */
  fuelPer100km: number;
  fuelPrice: number;
  tollPerKm: number;
  fixedPerKm: number;
}

export interface CalcResult {
  /** 往返总里程 */
  roundKm: number;
  /** 往返油费 */
  fuel: number;
  /** 去程路费（绿通为 0） */
  tollGo: number;
  /** 回程路费 */
  tollBack: number;
  /** 往返路费合计 */
  toll: number;
  /** 固定成本（往返摊销） */
  fixed: number;
  /** 等待期固定成本 */
  waitCost: number;
  /** 收入合计 */
  revenue: number;
  /** 成本合计 */
  totalCost: number;
  /** 净收益 */
  net: number;
  /** 每公里净收益（按往返里程） */
  perKm: number;
  /** 一句话结论 */
  suggestion: string;
  /** 结论等级：good 能接 / ok 利润薄 / bad 别接 */
  level: 'good' | 'ok' | 'bad';
}

/** 车辆参数缺省值：读不到车辆档案时也能算 */
export const VEHICLE_FALLBACK = {
  fuelPer100km: 32,
  fuelPrice: 6.8,
  tollPerKm: 1.5,
};

/** 主计算：往返口径 */
export function calc(input: CalcInput): CalcResult {
  const km = Math.max(0, input.km || 0);
  const roundKm = km * 2;

  const fuel = (roundKm / 100) * input.fuelPer100km * input.fuelPrice;
  const tollGo = input.green ? 0 : km * input.tollPerKm * ETC_DISCOUNT;
  const tollBack = km * input.tollPerKm * ETC_DISCOUNT;
  const toll = tollGo + tollBack;
  const fixed = input.fixedPerKm * roundKm;
  const waitCost = Math.max(0, input.waitHours || 0) * WAIT_KM_PER_HOUR * input.fixedPerKm;

  const revenue = input.fee + (input.backhaul === 'loaded' ? input.backFee : 0);
  const totalCost = fuel + toll + fixed + waitCost + input.otherCost;
  const net = revenue - totalCost;
  const perKm = roundKm > 0 ? net / roundKm : 0;

  let level: CalcResult['level'] = 'good';
  let suggestion = '';
  if (net < 0) {
    level = 'bad';
    suggestion = `别接：往返倒贴 ${money(Math.abs(net))}`;
  } else if (perKm < input.fixedPerKm) {
    level = 'ok';
    suggestion = `能接，但薄：每公里只赚 ${money(perKm)}`;
  } else {
    suggestion = `能接：每公里净赚 ${money(perKm)}`;
  }

  return {
    roundKm: r2(roundKm),
    fuel: r2(fuel),
    tollGo: r2(tollGo),
    tollBack: r2(tollBack),
    toll: r2(toll),
    fixed: r2(fixed),
    waitCost: r2(waitCost),
    revenue: r2(revenue),
    totalCost: r2(totalCost),
    net: r2(net),
    perKm: r2(perKm),
    suggestion,
    level,
  };
}

/** 从车辆档案得到计算参数（缺字段走默认值） */
export function paramsFromVehicle(v: Vehicle | null) {
  return {
    fuelPer100km: v?.fuelPer100km || VEHICLE_FALLBACK.fuelPer100km,
    fuelPrice: v?.fuelPrice || VEHICLE_FALLBACK.fuelPrice,
    tollPerKm: v?.tollPerKm || VEHICLE_FALLBACK.tollPerKm,
    fixedPerKm: fixedPerKmFrom(v),
  };
}

/**
 * 燃料类型：重卡实际就这几种（柴油/汽油/LNG/CNG/电·充电/电·换电）
 * 单位不同，价格不能混着比 —— 一律折成「元/公里」再进分析。
 * price：默认单价（元/L、元/kg、元/m³、元/kWh）；per100：百公里耗。
 */
export const FUEL_DEFAULTS = {
  diesel: { label: '柴油', unit: 'L', price: 6.8, per100: 32 },
  gasoline: { label: '汽油', unit: 'L', price: 7.4, per100: 22 },
  lng: { label: 'LNG', unit: 'kg', price: 4.5, per100: 33 },
  cng: { label: 'CNG', unit: 'm³', price: 3.2, per100: 30 },
  ev: { label: '电·充电', unit: 'kWh', price: 1.2, per100: 130 },
  ev_swap: { label: '电·换电', unit: 'kWh', price: 1.6, per100: 130 },
} as const;

export type FuelType = keyof typeof FUEL_DEFAULTS;

/** 燃料显示名（柴油 / LNG ...） */
export function fuelLabel(t?: string | null): string {
  if (t && t in FUEL_DEFAULTS) return FUEL_DEFAULTS[t as FuelType].label;
  return '燃料';
}

/** 燃料计量单位（L / kg / m³ / kWh） */
export function fuelUnit(t?: string | null): string {
  if (t && t in FUEL_DEFAULTS) return FUEL_DEFAULTS[t as FuelType].unit;
  return 'L';
}

/** 车长可选项（米） */
export const TRUCK_LENGTHS = [4.2, 6.8, 9.6, 13, 17.5] as const;

/** 轴数可选项：高速按轴收费 */
export const AXIS_OPTIONS = [2, 4, 6] as const;

/** 轴数 → 每公里路费（元/km，ETC 折前）；改轴数时自动带出，司机只改不对的 */
export const AXIS_TOLL_RATE: Record<number, number> = { 2: 0.8, 4: 1.2, 6: 1.5 };

/**
 * 每公里固定成本 = （月供 × 12 + 保险 + 保养轮胎）÷ 年行驶公里
 * 车辆档案缺字段（或分母为 0）时回退到行业默认值，保证算账永远有数。
 */
export function fixedPerKmFrom(v: Vehicle | null): number {
  if (!v) return DEFAULT_FIXED_PER_KM;
  const year = (v.monthlyPayment || 0) * 12 + (v.insurancePerYear || 0) + (v.maintPerYear || 0);
  const km = (v.annualKm || 0) * 10000;
  if (!(year > 0) || !(km > 0)) return DEFAULT_FIXED_PER_KM;
  return r2(year / km);
}

/** 绿通目录：只有鲜活农产品免过路费，饲料/豆粕不在目录内 */
export const CARGO_CLASSES = ['饲料', '粮食', '绿通果蔬', '建材', '家电', '化工', '其他'] as const;
export type CargoClass = (typeof CARGO_CLASSES)[number];

/** 该货类是否可能走绿通（只是预判，司机可手动改） */
export function isGreenByDefault(cls: CargoClass): boolean {
  return cls === '绿通果蔬';
}

/** 金额展示：+¥1,234 / -¥1,234 */
export function money(n: number, signed = false): string {
  const abs = Math.abs(n);
  const body = `¥${abs.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
  if (n === 0 && signed) return body;
  if (!signed) return (n < 0 ? '-' : '') + body;
  return (n >= 0 ? '+' : '-') + body;
}

/** 每公里金额：¥0.45/km */
export function moneyPerKm(n: number): string {
  return `${n >= 0 ? '' : '-'}¥${Math.abs(n).toFixed(2)}/km`;
}

/** 保留两位，避免浮点尾巴（用 toFixed 兜住 1.025 这类二进制误差，保证四舍五入） */
export function r2(n: number): number {
  return Math.round(Number((n * 100).toFixed(6))) / 100;
}
