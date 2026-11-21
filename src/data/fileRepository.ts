/**
 * 货运雷达 · 文件持久化仓储（P5）
 *
 * 用 JSON 文件把内存仓储变成持久化仓储：服务重启后
 * 订单/信用/底线/车辆/记账不再丢失。
 *
 * 用法：设置 DATA_DIR（默认 ./data）后调用 createFileRepositories()。
 * 与 Mock 实现接口完全一致，业务层零改动。
 *
 * 设计：
 *  - 每个仓储对应一个 JSON 文件（如 orders.json）
 *  - 写时全量保存（数据量小，简单可靠）；P6 大数据量可换 SQLite
 *  - 读失败/文件不存在时用种子数据初始化
 *  - 原子写：先写临时文件再 rename，避免写一半损坏
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BookEntry, Cargo, LifeEntry, Vehicle } from '../core/types.js';
import type { Order } from '../core/order.js';
import type { Credit, RatingLevel } from '../core/credit.js';
import type { ChargeResult, ServiceFee } from '../core/serviceFee.js';
import type { CargoFeedback } from '../core/cargoFeedback.js';
import type { BookRepository, CargoFeedbackRepository, CargoRepository, CreditRepository, DriverPrefs, LifeRepository, OrderRepository, PrefsRepository, RepositorySet, ServiceFeeRepository, VehicleRepository } from './repository.js';
import { defaultVehicle, seedBooks, seedCargoes, seedCredits, seedLife } from './seed.js';

function loadJson<T>(file: string, fallback: T): T {
  try {
    const raw = readFileSync(file, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, file);
}

/** 文件货源仓储 */
export class FileCargoRepository implements CargoRepository {
  private file: string;
  private store: Map<string, Cargo>;

  constructor(dir: string, seed: Cargo[] = seedCargoes()) {
    this.file = path.join(dir, 'cargos.json');
    const loaded = loadJson<Cargo[]>(this.file, []);
    this.store = new Map((loaded.length ? loaded : seed).map(c => [c.id, c]));
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, [...this.store.values()]);
  }

  async listAll(): Promise<Cargo[]> {
    return [...this.store.values()];
  }

  async getById(id: string): Promise<Cargo | null> {
    return this.store.get(id) ?? null;
  }

  async save(cargo: Cargo): Promise<void> {
    this.store.set(cargo.id, cargo);
    this.flush();
  }

  async add(cargo: Cargo): Promise<void> {
    this.store.set(cargo.id, cargo);
    this.flush();
  }
}

/** 文件车辆仓储 */
export class FileVehicleRepository implements VehicleRepository {
  private file: string;
  private vehicle: Vehicle;

  constructor(dir: string) {
    this.file = path.join(dir, 'vehicle.json');
    this.vehicle = loadJson<Vehicle>(this.file, defaultVehicle());
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, this.vehicle);
  }

  async get(): Promise<Vehicle> {
    return structuredClone(this.vehicle);
  }

  async save(vehicle: Vehicle): Promise<void> {
    this.vehicle = structuredClone(vehicle);
    this.flush();
  }
}

/** 文件记账仓储 */
export class FileBookRepository implements BookRepository {
  private file: string;
  private books: BookEntry[];

  constructor(dir: string) {
    this.file = path.join(dir, 'books.json');
    const loaded = loadJson<BookEntry[]>(this.file, []);
    this.books = loaded.length ? loaded : seedBooks();
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, this.books);
  }

  async listAll(): Promise<BookEntry[]> {
    return [...this.books];
  }

  async add(entry: BookEntry): Promise<void> {
    this.books.unshift(entry);
    this.flush();
  }

  async update(id: string, patch: Partial<BookEntry>): Promise<BookEntry | null> {
    const i = this.books.findIndex(b => b.id === id);
    if (i < 0) return null;
    this.books[i] = { ...this.books[i]!, ...patch };
    this.flush();
    return this.books[i]!;
  }

  async remove(id: string): Promise<void> {
    this.books = this.books.filter(b => b.id !== id);
    this.flush();
  }
}

/** 文件生活账仓储（P-05） */
export class FileLifeRepository implements LifeRepository {
  private file: string;
  private life: LifeEntry[];

  constructor(dir: string) {
    this.file = path.join(dir, 'life.json');
    const loaded = loadJson<LifeEntry[]>(this.file, []);
    this.life = loaded.length ? loaded : seedLife();
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, this.life);
  }

  async listAll(): Promise<LifeEntry[]> {
    return [...this.life];
  }

  async add(entry: LifeEntry): Promise<void> {
    this.life.unshift(entry);
    this.flush();
  }

  async update(id: string, patch: Partial<LifeEntry>): Promise<LifeEntry | null> {
    const i = this.life.findIndex(e => e.id === id);
    if (i < 0) return null;
    this.life[i] = { ...this.life[i]!, ...patch };
    this.flush();
    return this.life[i]!;
  }

  async remove(id: string): Promise<void> {
    this.life = this.life.filter(e => e.id !== id);
    this.flush();
  }
}

/** 文件订单仓储 */
export class FileOrderRepository implements OrderRepository {
  private file: string;
  private orders: Order[];

  constructor(dir: string) {
    this.file = path.join(dir, 'orders.json');
    this.orders = loadJson<Order[]>(this.file, []);
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, this.orders);
  }

  async listAll(): Promise<Order[]> {
    return [...this.orders];
  }

  async getById(id: string): Promise<Order | null> {
    return this.orders.find(o => o.id === id) ?? null;
  }

  async save(order: Order): Promise<void> {
    const i = this.orders.findIndex(o => o.id === order.id);
    if (i >= 0) this.orders[i] = order;
    else this.orders.unshift(order);
    this.flush();
  }
}

/** 文件底线偏好仓储 */
export class FilePrefsRepository implements PrefsRepository {
  private file: string;
  private prefs: DriverPrefs;

  constructor(dir: string) {
    this.file = path.join(dir, 'prefs.json');
    this.prefs = loadJson<DriverPrefs>(this.file, { minPerKm: null, minNetIncome: null, maxKm: null, preferredStrategy: null });
  }

  async get(): Promise<DriverPrefs> {
    return { ...this.prefs };
  }

  async save(prefs: DriverPrefs): Promise<void> {
    this.prefs = { ...prefs };
    saveJson(this.file, this.prefs);
  }
}

/** 文件货主信用仓储 */
export class FileCreditRepository implements CreditRepository {
  private file: string;
  private store: Map<string, Credit>;

  constructor(dir: string) {
    this.file = path.join(dir, 'credits.json');
    const loaded = loadJson<Record<string, Credit>>(this.file, {});
    const base = Object.keys(loaded).length ? loaded : seedCredits();
    this.store = new Map(Object.entries(base));
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, Object.fromEntries(this.store));
  }

  async listAll(): Promise<Record<string, Credit>> {
    return Object.fromEntries(this.store);
  }

  async getByOwner(owner: string): Promise<Credit | undefined> {
    return this.store.get(owner);
  }

  async rate(owner: string, level: RatingLevel, tags: string[] = [], comment = ''): Promise<Credit> {
    const { applyRating, mkCredit } = await import('../core/credit.js');
    let c = this.store.get(owner);
    if (!c) {
      c = mkCredit(owner);
      this.store.set(owner, c);
    }
    applyRating(c, level, tags, comment);
    this.flush();
    return { ...c };
  }

  async saveRaw(owner: string, data: Credit): Promise<void> {
    this.store.set(owner, data);
    this.flush();
  }

  async unblacklist(owner: string): Promise<Credit | undefined> {
    const { unblacklist } = await import('../core/credit.js');
    const c = this.store.get(owner);
    if (!c) return undefined;
    unblacklist(c);
    this.flush();
    return { ...c };
  }
}

/** 文件持久化平台服务费仓储（P1，虚拟额度） */
export class FileServiceFeeRepository implements ServiceFeeRepository {
  private file: string;
  private bal = new Map<string, number>();
  private fees = new Map<string, ServiceFee[]>();

  constructor(dir: string) {
    this.file = path.join(dir, 'service_fee.json');
    const loaded = loadJson<{ bal: Record<string, number>; fees: Record<string, ServiceFee[]> }>(this.file, { bal: {}, fees: {} });
    this.bal = new Map(Object.entries(loaded.bal ?? {}));
    this.fees = new Map(Object.entries(loaded.fees ?? {}));
    if (this.bal.size === 0) this.bal.set('d1', 500);
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, { bal: Object.fromEntries(this.bal), fees: Object.fromEntries(this.fees) });
  }

  async getBalance(driverId: string): Promise<number> {
    return this.bal.get(driverId) ?? 0;
  }

  async addCredit(driverId: string, amount: number): Promise<number> {
    const b = (this.bal.get(driverId) ?? 0) + amount;
    this.bal.set(driverId, b);
    this.flush();
    return b;
  }

  async charge(driverId: string, orderId: string, amount: number): Promise<ChargeResult> {
    const { tryCharge, mkServiceFee } = await import('../core/serviceFee.js');
    const b = this.bal.get(driverId) ?? 0;
    const r = tryCharge(b, amount);
    if (!r.ok) return r;
    this.bal.set(driverId, r.balance);
    const fee = mkServiceFee(`fee-${orderId}-${Date.now()}`, orderId, amount);
    const list = this.fees.get(driverId) ?? [];
    list.unshift(fee);
    this.fees.set(driverId, list);
    this.flush();
    return { ok: true, balance: r.balance, fee };
  }

  async listFees(driverId: string): Promise<ServiceFee[]> {
    return this.fees.get(driverId) ?? [];
  }
}

/** 文件持久化卡友反馈仓储（P1） */
export class FileCargoFeedbackRepository implements CargoFeedbackRepository {
  private file: string;
  private list: CargoFeedback[] = [];

  constructor(dir: string) {
    this.file = path.join(dir, 'cargo_feedback.json');
    this.list = loadJson<CargoFeedback[]>(this.file, []);
    this.flush();
  }

  private flush(): void {
    saveJson(this.file, this.list);
  }

  async listByCargo(cargoId: string): Promise<CargoFeedback[]> {
    return this.list.filter(f => f.cargoId === cargoId);
  }

  async add(f: CargoFeedback): Promise<CargoFeedback> {
    this.list.unshift(f);
    this.flush();
    return f;
  }
}

/**
 * 组装一套文件持久化仓储。
 * @param dir 数据目录（默认 <项目根>/data），不存在则创建
 */
export function createFileRepositories(dir = process.env.DATA_DIR ?? 'data'): RepositorySet {
  mkdirSync(dir, { recursive: true });
  return {
    cargo: new FileCargoRepository(dir),
    vehicle: new FileVehicleRepository(dir),
    book: new FileBookRepository(dir),
    life: new FileLifeRepository(dir),
    order: new FileOrderRepository(dir),
    prefs: new FilePrefsRepository(dir),
    credit: new FileCreditRepository(dir),
    serviceFee: new FileServiceFeeRepository(dir),
    cargoFeedback: new FileCargoFeedbackRepository(dir),
  };
}
