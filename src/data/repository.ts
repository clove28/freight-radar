/**
 * 货运雷达 · 数据访问层接口
 *
 * 这是"Mock → 真实 API"切换的关键抽象。业务层只依赖这些接口，
 * 不关心数据来自内存、JSON 文件还是满帮/运满满 API。
 * 将来接入真实货源 API 时，只需新增一个实现类并注入。
 */
import type { BookEntry, Cargo, LifeEntry, Vehicle } from '../core/types.js';
import type { Order } from '../core/order.js';
import type { Credit, RatingLevel } from '../core/credit.js';
import type { RouteStrategy } from '../core/routeStrategy.js';
import type { ChargeResult, ServiceFee } from '../core/serviceFee.js';
import type { CargoFeedback } from '../core/cargoFeedback.js';

/** 司机底线偏好（P2：用于 AI 助手/大厅的默认过滤；P5 增加路线偏好） */
export interface DriverPrefs {
  /** 每公里最低净收益（元/公里） */
  minPerKm: number | null;
  /** 单趟最低净收益（元） */
  minNetIncome: number | null;
  /** 最多运距（公里） */
  maxKm: number | null;
  /** 常用路线策略（P5：详情页选择后记忆，成本计算默认用） */
  preferredStrategy: RouteStrategy | null;
}

/** 货源仓储 */
export interface CargoRepository {
  /** 列出全部货源（含已接单，供状态展示；业务过滤在评分层做） */
  listAll(): Promise<Cargo[]>;
  /** 按 id 查一单货 */
  getById(id: string): Promise<Cargo | null>;
  /** 保存货源状态（如接单后置为 taken） */
  save(cargo: Cargo): Promise<void>;
  /** 新增货源（P17 手动发单：车队互助货源池） */
  add(cargo: Cargo): Promise<void>;
}

/** 车辆档案仓储 */
export interface VehicleRepository {
  /** 当前车辆 */
  get(): Promise<Vehicle>;
  /** 更新车辆档案 */
  save(vehicle: Vehicle): Promise<void>;
}

/** 记账仓储 */
export interface BookRepository {
  listAll(): Promise<BookEntry[]>;
  add(entry: BookEntry): Promise<void>;
  /** 更新一笔账（P12：km 补录等） */
  update(id: string, patch: Partial<BookEntry>): Promise<BookEntry | null>;
  /** 删除一笔账（P12） */
  remove(id: string): Promise<void>;
}

/** 路上生活账仓储（P-05）：住宿/吃饭/烟/药…… */
export interface LifeRepository {
  listAll(): Promise<LifeEntry[]>;
  add(entry: LifeEntry): Promise<void>;
  update(id: string, patch: Partial<LifeEntry>): Promise<LifeEntry | null>;
  remove(id: string): Promise<void>;
}

/** 订单仓储（P2） */
export interface OrderRepository {
  listAll(): Promise<Order[]>;
  getById(id: string): Promise<Order | null>;
  save(order: Order): Promise<void>;
}

/** 司机底线偏好仓储（P2） */
export interface PrefsRepository {
  get(): Promise<DriverPrefs>;
  save(prefs: DriverPrefs): Promise<void>;
}

/** 货主信用仓储（P3） */
export interface CreditRepository {
  /** 全部货主信用 */
  listAll(): Promise<Record<string, Credit>>;
  /** 单个货主信用（不存在则返回 undefined） */
  getByOwner(owner: string): Promise<Credit | undefined>;
  /** 提交一条评价 */
  rate(owner: string, level: RatingLevel, tags?: string[], comment?: string): Promise<Credit>;
  /** 移出黑名单 */
  unblacklist(owner: string): Promise<Credit | undefined>;
  /** 整档覆盖保存（P8 多端同步用：直接写入信用档案） */
  saveRaw(owner: string, data: Credit): Promise<void>;
}

/**
 * 空驶里程规划（P3）
 * 职责：给定"当前城市 → 装货城市"，返回空驶公里数。
 * Mock 实现用城市距离估算；真实版接路线规划服务（如高德/腾讯地图距离矩阵）。
 */
export interface RoutePlanner {
  estimateEmptyKm(currentCity: string, cargoFrom: string): Promise<number>;
}

/** 平台服务费仓储（P1，虚拟额度，不可提现/转账/兑换） */
export interface ServiceFeeRepository {
  /** 司机当前虚拟服务额度（元） */
  getBalance(driverId: string): Promise<number>;
  /** 演示充值（增加额度），返回新余额 */
  addCredit(driverId: string, amount: number): Promise<number>;
  /** 扣减服务费（余额不足则 ok=false + reason），生成服务费记录 */
  charge(driverId: string, orderId: string, amount: number): Promise<ChargeResult>;
  /** 该司机的服务费记录 */
  listFees(driverId: string): Promise<ServiceFee[]>;
}

/** 卡友反馈仓储（P1） */
export interface CargoFeedbackRepository {
  listByCargo(cargoId: string): Promise<CargoFeedback[]>;
  add(f: CargoFeedback): Promise<CargoFeedback>;
}

/** 聚合仓储（方便注入到服务层） */
export interface RepositorySet {
  cargo: CargoRepository;
  vehicle: VehicleRepository;
  book: BookRepository;
  /** 路上生活账（P-05） */
  life: LifeRepository;
  order: OrderRepository;
  prefs: PrefsRepository;
  credit: CreditRepository;
  serviceFee: ServiceFeeRepository;
  cargoFeedback: CargoFeedbackRepository;
}
