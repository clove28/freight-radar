/**
 * 货运雷达 · 领域模型
 *
 * 所有核心数据类型定义于此。业务计算（成本、评分、过滤）只依赖这些纯类型，
 * 不依赖任何框架或数据库实现，保证核心逻辑可独立测试、可迁移。
 */

/** 货物大类（决定损耗标准、车型要求等） */
export type CargoClass =
  | '农产品'
  | '冷藏'
  | '建材'
  | '重货'
  | '普货'
  | '危化'
  | '快递'
  | '其他';

/** 货源状态 */
export type LoadStatus = 'open' | 'taken';

/**
 * 货源（一单货）
 * 对应"货运大厅"里的一条货源。字段与真实货运平台 API 对齐，
 * 便于后续接入满帮/运满满等真实数据源。
 */
export interface Cargo {
  id: string;
  /** 出发地 */
  from: string;
  /** 目的地 */
  to: string;
  /** 运输距离（公里） */
  km: number;
  /** 货物名称，如"黄豆粕" */
  cargo: string;
  /** 货物大类 */
  cls: CargoClass;
  /** 货物重量（吨） */
  wt: number;
  /** 车型要求，如"13米高栏" */
  truck: string;
  /** 运费（元/趟） */
  price: number;
  /** 装货时间标签，如"今天 14:00" */
  pickup: string;
  /** 货主 */
  owner: string;
  /** 联系电话（演示数据为模拟号） */
  phone: string;
  /** 货主是否认证 */
  verified: boolean;
  /** 发布时间戳 */
  pub: number;
  /** 状态 */
  status: LoadStatus;
}

/**
 * 燃料类型：重卡实际就这几种，记录页/分析页都要按它走
 *   diesel 柴油 · gasoline 汽油（轻卡/微卡）· lng 液化天然气（kg）
 *   cng 压缩天然气（m³）· ev 电·充电（kWh）· ev_swap 电·换电（kWh）
 * 单位不同，价格不能混着比 —— 每公里燃料成本统一折算成「元/公里」再进分析。
 */
export type FuelType = 'diesel' | 'gasoline' | 'lng' | 'cng' | 'ev' | 'ev_swap';

/**
 * 车辆档案（司机自己的车）
 * 成本计算所需的全部车辆参数都从这来，不硬编码在计算函数里。
 */
export interface Vehicle {
  id: string;
  /** 车牌 */
  plate: string;
  /** 车型，如"13米高栏" */
  truck: string;
  /** 核定载重（吨） */
  maxLoad: number;
  /** 百公里油耗（升/百公里） */
  fuelPer100km: number;
  /** 油价（元/升），司机可手动更新 */
  fuelPrice: number;
  /** 高速费系数（元/公里），可随地区调整 */
  tollPerKm: number;
  /** 其他固定成本（元/趟）：食宿、停车、装车杂费等 */
  otherCostPerTrip: number;
  /** 当前所在城市（决定回程/空驶判断） */
  currentCity: string;
  /** 回程基地城市列表（家/常回的地方） */
  homeCities: string[];
  /** 常跑路线 */
  routes: SavedRoute[];
  /** 车长（米）：4.2 / 6.8 / 9.6 / 13 / 17.5（P-02 车辆信息） */
  truckLen?: number;
  /** 轴数：2 / 4 / 6（高速按轴收费，漏了路费永远算不准） */
  axis?: number;
  /** 燃料类型：决定燃料单价与计量单位 */
  fuelType?: FuelType;
  /** 月供（元/月）：摊折旧 */
  monthlyPayment?: number;
  /** 保险（元/年） */
  insurancePerYear?: number;
  /** 保养 + 轮胎（元/年） */
  maintPerYear?: number;
  /** 年行驶里程（万公里）：把「年成本」摊成「每公里固定成本」的分母 */
  annualKm?: number;
}

/** 常跑路线（司机保存的熟悉线路） */
export interface SavedRoute {
  id: string;
  from: string;
  to: string;
}

/**
 * 成本估算结果（确定性计算，由业务代码完成）
 * 油费 = 里程/100 × 百公里油耗 × 油价
 * 总成本 = 油费 + 高速费 + 其他费用 + 空驶成本
 * 净收益 = 运费 − 总成本
 * 每公里净收益 = 净收益 / 总行驶里程
 */
export interface CostEstimate {
  /** 油费（元） */
  fuel: number;
  /** 高速费（元） */
  toll: number;
  /** 其他费用（元） */
  other: number;
  /** 空驶成本（元）：去装货地的空驶油费 */
  emptyCost: number;
  /** 总成本 = 油费+高速费+其他+空驶成本 */
  totalCost: number;
  /** 预计净收益 = 运费 − 总成本 */
  netIncome: number;
  /** 每公里净收益（元/公里） */
  perKm: number;
}

/**
 * 综合评分结果（0–100）
 * 收益 40% · 路线匹配 20% · 回程概率 20% · 车型匹配 10% · 时间匹配 10%
 */
export interface ScoreBreakdown {
  /** 收益分 0–100 */
  income: number;
  /** 路线匹配分 0–100 */
  route: number;
  /** 回程概率分 0–100 */
  backhaul: number;
  /** 车型匹配分 0–100 */
  vehicle: number;
  /** 时间匹配分 0–100 */
  time: number;
  /** 加权总分 0–100 */
  total: number;
}

/** 评分后的货源（带成本与评分，供推荐列表与 AI 解释使用） */
export interface ScoredCargo {
  cargo: Cargo;
  cost: CostEstimate;
  score: ScoreBreakdown;
  /** 该单为回程货 */
  isBackhaul: boolean;
  /** 是否匹配常跑路线 */
  isRouteMatch: boolean;
}

/** AI 助手从自然语言中提取的结构化查询条件 */
export interface DriverQuery {
  from?: string;
  to?: string;
  cargo?: string;
  /** 最大运距（公里），司机可指定"不要太远" */
  maxKm?: number;
  /** 最低每公里净收益（元/公里） */
  minPerKm?: number;
  /** 只看回程货 */
  backhaulOnly?: boolean;
  /** 只看某车型 */
  truck?: string;
  /** 最多返回几条 */
  topN?: number;
}

/** AI 推荐结果（查询条件 + 排序后的货源 + 解释） */
export interface Recommendation {
  query: DriverQuery;
  /** 是否理解了自然语言（true=规则解析成功；false=回退为默认推荐） */
  parsed: boolean;
  /** 规则解析的原文说明（调试/展示用） */
  raw?: string;
  scored: ScoredCargo[];
  /** AI 生成的推荐解释（基于真实计算数据，不虚构数字） */
  explanation: string;
  /** AI 引擎标识（P15：'deepseek' / 'rule'，前端展示用） */
  engine?: string;
}

/** 记账条目 */
export interface BookEntry {
  id: string;
  ts: number;
  from: string;
  to: string;
  fee: number;
  fuel: number;
  toll: number;
  other: number;
  /** 绿通节省（元） */
  greenSave: number;
  note: string;
  /** 里程（公里，P11：记账时保存，统计/每公里收益用真实值） */
  km?: number;
  /** 货类（P-03：记账时选，账本按货类汇总；旧数据缺失时回退到 note 首段） */
  cls?: string;
  /** 单程里程（公里）：往返口径下来的原始里程，分析「每单跑多远」用 */
  oneWayKm?: number;
  /** 回程：空放 / 带货（分析回程带货到底划不划算） */
  backhaul?: 'empty' | 'loaded';
  /** 回程运费（元，带货时才有） */
  backFee?: number;
  /** 装卸等待（小时） */
  waitHours?: number;
  /** 本单摊到的固定成本（元）：从 other 里单独标出来，才能做成本结构分析 */
  fixedCost?: number;
  /** 本单实际加注的燃料类型（气价/油价/电价波动大，必须按单记） */
  fuelType?: FuelType;
  /** 本单实际加注单价（元/L、元/kg、元/m³ 或 元/kWh） */
  energyPrice?: number;
}

/* ------------------------------------------------------------------
 * 路上生活账（P-05）
 * 货运单记「挣多少」，生活账记「路上花多少」：住宿、吃饭、烟、药……
 * 真实到手 = 货运净收益 − 生活支出。
 * ------------------------------------------------------------------ */

/** 生活账分类（顺序即录入页的按钮顺序） */
export const LIFE_CATEGORIES = [
  '住宿',
  '餐饮',
  '买菜做饭',
  '水果零食',
  '烟',
  '药',
  '通讯',
  '洗车停车',
  '维修',
  '罚款',
  '其他',
] as const;

export type LifeCategory = (typeof LIFE_CATEGORIES)[number];

/** 一条生活开销 */
export interface LifeEntry {
  id: string;
  /** 发生时间（毫秒） */
  ts: number;
  category: string;
  /** 金额（元，正数） */
  amount: number;
  /** 备注：买了什么、在哪 */
  note?: string;
  /** 所在城市 / 服务区（可选，便于按路线摊） */
  place?: string;
  /** 语音原文（语音录入时留档，便于回溯与纠错） */
  voiceText?: string;
}

/** Dashboard 首页聚合数据 */
export interface DashboardData {
  vehicle: Vehicle;
  currentCity: string;
  /** 今日净收益（演示数据由账本汇总） */
  todayIncome: number;
  /** 本月净收益 */
  monthIncome: number;
  /** 本月单数 */
  monthOrders: number;
  /** 本月总里程 */
  monthKm: number;
  /** 回程货在线数量 */
  backhaulOpen: number;
  /** 在途订单数 */
  activeOrders: number;
  /** AI 推荐 Top 3 */
  topLoads: ScoredCargo[];
  /** 平均每公里净收益（本月） */
  avgPerKm: number;
}
