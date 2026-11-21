/**
 * 货运雷达 · Mock 数据仓储实现
 *
 * 内存态仓储：进程内持有数据副本，种子固定保证可复现。
 * 接口与 repository.ts 一致，将来替换为 ApiCargoRepository 即可，
 * 业务层（scoring/assistant/server）零改动。
 */

import type { BookEntry, Cargo, LifeEntry, Vehicle } from '../core/types.js';
import type { Order } from '../core/order.js';
import type { Credit, RatingLevel } from '../core/credit.js';
import { applyRating, mkCredit, unblacklist } from '../core/credit.js';
import { mkServiceFee, tryCharge, type ChargeResult, type ServiceFee } from '../core/serviceFee.js';
import type { CargoFeedback } from '../core/cargoFeedback.js';
import type { BookRepository, CargoFeedbackRepository, CargoRepository, CreditRepository, DriverPrefs, LifeRepository, OrderRepository, PrefsRepository, RepositorySet, ServiceFeeRepository, VehicleRepository } from './repository.js';
import { defaultVehicle, seedBooks, seedCargoes, seedCredits, seedLife } from './seed.js';

/** 内存货源仓储 */
export class MockCargoRepository implements CargoRepository {
  private store: Map<string, Cargo>;

  constructor(initial: Cargo[] = seedCargoes()) {
    this.store = new Map(initial.map(c => [c.id, c]));
  }

  async listAll(): Promise<Cargo[]> {
    return [...this.store.values()];
  }

  async getById(id: string): Promise<Cargo | null> {
    return this.store.get(id) ?? null;
  }

  async save(cargo: Cargo): Promise<void> {
    this.store.set(cargo.id, cargo);
  }

  async add(cargo: Cargo): Promise<void> {
    this.store.set(cargo.id, cargo);
  }
}

/** 内存车辆仓储 */
export class MockVehicleRepository implements VehicleRepository {
  private vehicle: Vehicle;

  constructor(initial: Vehicle = defaultVehicle()) {
    this.vehicle = initial;
  }

  async get(): Promise<Vehicle> {
    return structuredClone(this.vehicle);
  }

  async save(vehicle: Vehicle): Promise<void> {
    this.vehicle = structuredClone(vehicle);
  }
}

/** 内存记账仓储 */
export class MockBookRepository implements BookRepository {
  private books: BookEntry[];

  constructor(initial: BookEntry[] = seedBooks()) {
    this.books = initial;
  }

  async listAll(): Promise<BookEntry[]> {
    return [...this.books];
  }

  async add(entry: BookEntry): Promise<void> {
    this.books.unshift(entry);
  }

  async update(id: string, patch: Partial<BookEntry>): Promise<BookEntry | null> {
    const i = this.books.findIndex(b => b.id === id);
    if (i < 0) return null;
    this.books[i] = { ...this.books[i]!, ...patch };
    return this.books[i]!;
  }

  async remove(id: string): Promise<void> {
    this.books = this.books.filter(b => b.id !== id);
  }
}

/** 内存生活账仓储（P-05） */
export class MockLifeRepository implements LifeRepository {
  private life: LifeEntry[];

  constructor(initial: LifeEntry[] = seedLife()) {
    this.life = initial;
  }

  async listAll(): Promise<LifeEntry[]> {
    return [...this.life];
  }

  async add(entry: LifeEntry): Promise<void> {
    this.life.unshift(entry);
  }

  async update(id: string, patch: Partial<LifeEntry>): Promise<LifeEntry | null> {
    const i = this.life.findIndex(e => e.id === id);
    if (i < 0) return null;
    this.life[i] = { ...this.life[i]!, ...patch };
    return this.life[i]!;
  }

  async remove(id: string): Promise<void> {
    this.life = this.life.filter(e => e.id !== id);
  }
}

/** 内存订单仓储（P2，初始为空） */
export class MockOrderRepository implements OrderRepository {
  private orders: Order[] = [];

  constructor(initial: Order[] = []) {
    this.orders = initial;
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
  }
}

/** 内存底线偏好仓储（P2+P5） */
export class MockPrefsRepository implements PrefsRepository {
  private prefs: DriverPrefs = { minPerKm: null, minNetIncome: null, maxKm: null, preferredStrategy: null };

  async get(): Promise<DriverPrefs> {
    return { ...this.prefs };
  }

  async save(prefs: DriverPrefs): Promise<void> {
    this.prefs = { ...prefs };
  }
}

/** 内存货主信用仓储（P3） */
export class MockCreditRepository implements CreditRepository {
  private store: Map<string, Credit>;

  constructor(initial: Record<string, Credit> = {}) {
    this.store = new Map(Object.entries(initial));
  }

  async listAll(): Promise<Record<string, Credit>> {
    return Object.fromEntries(this.store);
  }

  async getByOwner(owner: string): Promise<Credit | undefined> {
    return this.store.get(owner);
  }

  async rate(owner: string, level: RatingLevel, tags: string[] = [], comment = ''): Promise<Credit> {
    let c = this.store.get(owner);
    if (!c) {
      c = mkCredit(owner);
      this.store.set(owner, c);
    }
    applyRating(c, level, tags, comment);
    return { ...c };
  }

  async saveRaw(owner: string, data: Credit): Promise<void> {
    this.store.set(owner, data);
  }

  async unblacklist(owner: string): Promise<Credit | undefined> {
    const c = this.store.get(owner);
    if (!c) return undefined;
    unblacklist(c);
    return { ...c };
  }
}

/** 组装一套 Mock 仓储 */
export function createMockRepositories(): RepositorySet {
  return {
    cargo: new MockCargoRepository(),
    vehicle: new MockVehicleRepository(),
    book: new MockBookRepository(),
    life: new MockLifeRepository(),
    order: new MockOrderRepository(),
    prefs: new MockPrefsRepository(),
    credit: new MockCreditRepository(seedCredits()),
    serviceFee: new MockServiceFeeRepository(),
    cargoFeedback: new MockCargoFeedbackRepository(),
  };
}

/** 内存卡友反馈仓储（P1） */
export class MockCargoFeedbackRepository implements CargoFeedbackRepository {
  private list: CargoFeedback[] = [];

  async listByCargo(cargoId: string): Promise<CargoFeedback[]> {
    return this.list.filter(f => f.cargoId === cargoId);
  }

  async add(f: CargoFeedback): Promise<CargoFeedback> {
    this.list.unshift(f);
    return f;
  }
}

/** 内存平台服务费仓储（P1，虚拟额度，不可提现/转账/兑换） */
export class MockServiceFeeRepository implements ServiceFeeRepository {
  private bal = new Map<string, number>();
  private fees = new Map<string, ServiceFee[]>();

  constructor(initialBalances: Record<string, number> = { d1: 500 }) {
    for (const [k, v] of Object.entries(initialBalances)) this.bal.set(k, v);
  }

  async getBalance(driverId: string): Promise<number> {
    return this.bal.get(driverId) ?? 0;
  }

  async addCredit(driverId: string, amount: number): Promise<number> {
    const b = (this.bal.get(driverId) ?? 0) + amount;
    this.bal.set(driverId, b);
    return b;
  }

  async charge(driverId: string, orderId: string, amount: number): Promise<ChargeResult> {
    const b = this.bal.get(driverId) ?? 0;
    const r = tryCharge(b, amount);
    if (!r.ok) return r;
    this.bal.set(driverId, r.balance);
    const fee = mkServiceFee(`fee-${orderId}-${Date.now()}`, orderId, amount);
    const list = this.fees.get(driverId) ?? [];
    list.unshift(fee);
    this.fees.set(driverId, list);
    return { ok: true, balance: r.balance, fee };
  }

  async listFees(driverId: string): Promise<ServiceFee[]> {
    return this.fees.get(driverId) ?? [];
  }
}
