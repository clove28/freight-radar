/**
 * 货运雷达 · SQLite 持久化仓储（P6）
 *
 * 用 Node 内置 node:sqlite（DatabaseSync）替代 JSON 文件仓储：
 *  - 并发安全、事务支持
 *  - 单文件数据库（货运雷达.db）
 *  - 零原生依赖（Node ≥22.5 自带，本仓库要求 Node ≥22）
 *
 * 用法：PERSIST=sqlite（或 PERSIST=1）时自动启用；DATA_DIR 指定存放目录。
 * 与 Mock/File 仓储接口完全一致，业务层零改动。
 *
 * 表结构：
 *  - vehicle   单行车辆档案（JSON 列）
 *  - prefs     单行司机偏好（JSON 列）
 *  - cargo     货源
 *  - book      记账
 *  - orders    订单
 *  - credits   货主信用
 *  - drivers   多司机档案（P6 账号体系）
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { BookEntry, Cargo, LifeEntry, Vehicle } from '../core/types.js';
import type { Order } from '../core/order.js';
import type { Credit, RatingLevel } from '../core/credit.js';
import { applyRating, mkCredit, unblacklist } from '../core/credit.js';
import { mkServiceFee, tryCharge, type ChargeResult, type ServiceFee } from '../core/serviceFee.js';
import type { CargoFeedback } from '../core/cargoFeedback.js';
import type { BookRepository, CargoFeedbackRepository, CargoRepository, CreditRepository, DriverPrefs, LifeRepository, OrderRepository, PrefsRepository, RepositorySet, ServiceFeeRepository, VehicleRepository } from './repository.js';
import { defaultVehicle, seedBooks, seedCargoes, seedCredits, seedLife } from './seed.js';
import { SESSION_TTL, loginAttemptAllowed } from '../core/auth.js';
import { genQrId, createScanSession, refreshScanStatus, approveScan, type ScanSession } from '../core/scanLogin.js';

/** 多司机档案（P6+P7+P1D：含密码哈希与会话，含角色） */
export interface DriverAccount {
  id: string;
  name: string;
  createdAt: number;
  /** 是否已设置密码（P7） */
  hasPassword: boolean;
  /** 角色（P1D）：driver 司机 / ops 运营 / shipper 货主 / customer 客户，P1 默认 driver */
  role: string;
}

/** 登录会话（P7+P8：带过期时间） */
export interface Session {
  token: string;
  driverId: string;
  createdAt: number;
  /** 过期时间戳（P8：默认 7 天，见 core/auth.ts SESSION_TTL） */
  expiresAt: number;
}

/** 手机号验证码（P8） */
export interface SmsCode {
  phone: string;
  code: string;
  createdAt: number;
}

/** 密码哈希：Node 内置 crypto scrypt（零依赖） */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function hashPassword(password: string, salt = randomBytes(16).toString('hex')): { hash: string; salt: string } {
  const hash = scryptSync(password, salt, 32).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const candidate = scryptSync(password, salt, 32);
  const stored = Buffer.from(hash, 'hex');
  return stored.length === candidate.length && timingSafeEqual(stored, candidate);
}

export class SqliteRepositories implements RepositorySet {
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
  /** 多司机管理（P6） */
  drivers: DriverRepository;

  private db: DatabaseSync;
  private currentDriverId: string;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.init();
    // P9：启动时清理过期会话与验证码
    this.db.prepare('DELETE FROM sessions WHERE expires_at > 0 AND expires_at < ?').run(Date.now());
    this.db.prepare('DELETE FROM sms_codes WHERE created_at < ?').run(Date.now() - 10 * 60 * 1000);
    this.db.prepare('DELETE FROM scan_sessions WHERE expires_at < ?').run(Date.now());
    // 默认司机（首次启动创建"老爸"档案）
    const meta = this.db.prepare('SELECT value FROM meta WHERE key = ?').get('current_driver') as { value: string } | undefined;
    if (meta) {
      this.currentDriverId = meta.value;
    } else {
      const row = this.db.prepare("SELECT id FROM drivers ORDER BY created_at LIMIT 1").get() as { id: string } | undefined;
      this.currentDriverId = row?.id ?? this.createDriverInternal('老爸');
      this.db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run('current_driver', this.currentDriverId);
    }

    this.cargo = new SqliteCargoRepository(this.db);
    this.vehicle = new SqliteVehicleRepository(this.db, () => this.currentDriverId);
    this.book = new SqliteBookRepository(this.db);
    this.life = new SqliteLifeRepository(this.db);
    this.order = new SqliteOrderRepository(this.db);
    this.prefs = new SqlitePrefsRepository(this.db, () => this.currentDriverId);
    this.credit = new SqliteCreditRepository(this.db);
    this.serviceFee = new SqliteServiceFeeRepository(this.db);
    this.cargoFeedback = new SqliteCargoFeedbackRepository(this.db);
    this.drivers = new SqliteDriverRepository(this.db, this);
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS drivers (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL,
        password_hash TEXT, password_salt TEXT, phone TEXT,
        fail_count INTEGER NOT NULL DEFAULT 0, last_fail_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY, driver_id TEXT NOT NULL, created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sms_codes (
        phone TEXT PRIMARY KEY, code TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scan_sessions (
        qr_id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL, driver_id TEXT, token TEXT
      );
      CREATE TABLE IF NOT EXISTS sms_limits (
        phone TEXT PRIMARY KEY, last_sent_at INTEGER NOT NULL, sent_count INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vehicle (
        driver_id TEXT PRIMARY KEY, data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS prefs (
        driver_id TEXT PRIMARY KEY, data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cargo (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS book (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS life (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS credits (owner TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS service_fee (driver_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cargo_feedback (id TEXT PRIMARY KEY, cargo_id TEXT, data TEXT NOT NULL);
    `);
    // P7/P8 迁移：旧库缺列时补齐（CREATE IF NOT EXISTS 不改变已有表）
    const driverCols = this.db.prepare('PRAGMA table_info(drivers)').all() as Array<{ name: string }>;
    const dnames = driverCols.map(c => c.name);
    if (!dnames.includes('password_hash')) this.db.exec('ALTER TABLE drivers ADD COLUMN password_hash TEXT');
    if (!dnames.includes('password_salt')) this.db.exec('ALTER TABLE drivers ADD COLUMN password_salt TEXT');
    if (!dnames.includes('phone')) this.db.exec('ALTER TABLE drivers ADD COLUMN phone TEXT');
    if (!dnames.includes('fail_count')) this.db.exec('ALTER TABLE drivers ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0');
    if (!dnames.includes('last_fail_at')) this.db.exec('ALTER TABLE drivers ADD COLUMN last_fail_at INTEGER NOT NULL DEFAULT 0');
    const sessCols = this.db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    if (!sessCols.map(c => c.name).includes('expires_at')) {
      this.db.exec('ALTER TABLE sessions ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0');
    }
    // 首次启动（表为空）灌入种子数据，保证演示可跑
    const cargoCount = (this.db.prepare('SELECT COUNT(*) AS n FROM cargo').get() as { n: number }).n;
    if (cargoCount === 0) {
      const seed = seedCargoes();
      const ins = this.db.prepare('INSERT INTO cargo(id, data) VALUES (?, ?)');
      for (const c of seed) ins.run(c.id, JSON.stringify(c));
    }
    const bookCount = (this.db.prepare('SELECT COUNT(*) AS n FROM book').get() as { n: number }).n;
    if (bookCount === 0) {
      const ins = this.db.prepare('INSERT INTO book(id, data) VALUES (?, ?)');
      for (const b of seedBooks()) ins.run(b.id, JSON.stringify(b));
    }
    // P-05：生活账也灌一批种子，否则「真实盈亏」演示出来是虚的
    const lifeCount = (this.db.prepare('SELECT COUNT(*) AS n FROM life').get() as { n: number }).n;
    if (lifeCount === 0) {
      const ins = this.db.prepare('INSERT INTO life(id, data) VALUES (?, ?)');
      for (const l of seedLife()) ins.run(l.id, JSON.stringify(l));
    }
    const creditCount = (this.db.prepare('SELECT COUNT(*) AS n FROM credits').get() as { n: number }).n;
    if (creditCount === 0) {
      const ins = this.db.prepare('INSERT INTO credits(owner, data) VALUES (?, ?)');
      for (const [owner, c] of Object.entries(seedCredits())) ins.run(owner, JSON.stringify(c));
    }
  }

  private createDriverInternal(name: string): string {
    const id = `D${Date.now().toString(36)}`;
    this.db.prepare('INSERT INTO drivers(id, name, created_at) VALUES (?, ?, ?)').run(id, name, Date.now());
    return id;
  }

  /** 切换当前司机（P6 账号） */
  switchDriver(id: string): boolean {
    const row = this.db.prepare('SELECT id FROM drivers WHERE id = ?').get(id) as { id: string } | undefined;
    if (!row) return false;
    this.currentDriverId = id;
    this.db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run('current_driver', id);
    return true;
  }

  getCurrentDriverId(): string {
    return this.currentDriverId;
  }

  // ---------- P9 扫码登录 ----------

  /** 创建扫码会话（返回 qrId） */
  createScan(): string {
    const session = createScanSession(genQrId());
    this.db.prepare('INSERT OR REPLACE INTO scan_sessions(qr_id, status, created_at, expires_at, driver_id, token) VALUES (?, ?, ?, ?, ?, ?)')
      .run(session.qrId, session.status, session.createdAt, session.expiresAt, null, null);
    // 清理过期会话（防表膨胀）
    this.db.prepare('DELETE FROM scan_sessions WHERE expires_at < ?').run(Date.now());
    return session.qrId;
  }

  /** 查询扫码会话状态（过期自动标记） */
  getScan(qrId: string): ScanSession | null {
    const row = this.db.prepare('SELECT qr_id AS qrId, status, created_at AS createdAt, expires_at AS expiresAt, driver_id AS driverId, token FROM scan_sessions WHERE qr_id = ?').get(qrId) as ScanSession | undefined;
    if (!row) return null;
    const session = refreshScanStatus(row);
    if (session.status === 'expired') {
      this.db.prepare('UPDATE scan_sessions SET status = ? WHERE qr_id = ?').run('expired', qrId);
    }
    return session;
  }

  /** 确认扫码：绑定当前司机并生成 token（演示：模拟手机端确认） */
  approveScan(qrId: string): ScanSession | null {
    const session = this.getScan(qrId);
    if (!session || session.status !== 'pending') return session;
    // 用当前司机建会话
    const token = this.drivers.createSessionFor(this.currentDriverId);
    const approved = approveScan(session, this.currentDriverId, token);
    this.db.prepare('UPDATE scan_sessions SET status = ?, driver_id = ?, token = ? WHERE qr_id = ?')
      .run(approved.status, approved.driverId, approved.token, qrId);
    return approved;
  }

  // ---------- P9 短信限流 ----------

  /** 检查并记录发送：返回是否允许（60 秒一次 / 每小时 5 次） */
  smsAllow(phone: string): { allowed: boolean; waitSeconds?: number } {
    const row = this.db.prepare('SELECT last_sent_at, sent_count FROM sms_limits WHERE phone = ?').get(phone) as { last_sent_at: number; sent_count: number } | undefined;
    const now = Date.now();
    if (!row) {
      this.db.prepare('INSERT INTO sms_limits(phone, last_sent_at, sent_count) VALUES (?, ?, ?)').run(phone, now, 1);
      return { allowed: true };
    }
    if (now - row.last_sent_at < 60 * 1000) {
      return { allowed: false, waitSeconds: Math.ceil((60 * 1000 - (now - row.last_sent_at)) / 1000) };
    }
    // 每小时窗口
    if (now - row.last_sent_at > 3600 * 1000) {
      this.db.prepare('UPDATE sms_limits SET last_sent_at = ?, sent_count = 1 WHERE phone = ?').run(now, phone);
      return { allowed: true };
    }
    if (row.sent_count >= 5) {
      return { allowed: false, waitSeconds: Math.ceil((3600 * 1000 - (now - row.last_sent_at)) / 1000) };
    }
    this.db.prepare('UPDATE sms_limits SET last_sent_at = ?, sent_count = sent_count + 1 WHERE phone = ?').run(now, phone);
    return { allowed: true };
  }

  /** 启动时清理过期会话 */
  cleanupSessions(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at > 0 AND expires_at < ?').run(Date.now());
    this.db.prepare('DELETE FROM sms_codes WHERE created_at < ?').run(Date.now() - 10 * 60 * 1000);
  }

  close(): void {
    this.db.close();
  }
}

/** 多司机管理仓储（P6+P7+P8：密码/会话/手机号） */
export interface DriverRepository {
  list(): DriverAccount[];
  create(name: string): DriverAccount;
  switch(id: string): boolean;
  current(): DriverAccount;
  /** 注册：设置密码（P7），返回新司机 */
  register(name: string, password: string): DriverAccount | null;
  /** 登录：校验密码，成功返回会话 token，失败返回 null（P7） */
  login(name: string, password: string): string | null;
  /** 查询登录锁定状态（P10）：返回剩余等待秒数；未锁返回 0 */
  loginLockInfo(name: string): number;
  /** 通过 token 取会话司机（P7，P8：校验过期） */
  driverByToken(token: string): DriverAccount | null;
  /** 登出：删除会话（P7） */
  logout(token: string): void;
  /** 当前司机会话 token（P7：用于前端保持登录） */
  currentToken(): string | null;
  /** 生成/更新手机号验证码（P8），返回验证码（演示环境可返回给前端） */
  sendSmsCode(phone: string): string;
  /** 校验验证码并登录（P8）：成功返回 token，失败返回 null */
  smsLogin(phone: string, code: string): string | null;
  /** 按手机号找司机（P8） */
  driverByPhone(phone: string): DriverAccount | null;
  /** 为指定司机建会话（P9：扫码确认用） */
  createSessionFor(driverId: string): string;
}

class SqliteDriverRepository implements DriverRepository {
  constructor(
    private db: DatabaseSync,
    private owner: SqliteRepositories,
  ) {}

  private rowToAccount(r: { id: string; name: string; created_at: number; password_hash: string | null; phone: string | null }): DriverAccount {
    return { id: r.id, name: r.name, createdAt: r.created_at, hasPassword: !!r.password_hash, role: 'driver' };
  }

  private newToken(): string {
    return `T${randomBytes(24).toString('hex')}`;
  }

  /** 建会话（P8：带过期时间） */
  private createSession(driverId: string): string {
    const token = this.newToken();
    this.db.prepare('INSERT INTO sessions(token, driver_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(token, driverId, Date.now(), Date.now() + SESSION_TTL);
    return token;
  }

  createSessionFor(driverId: string): string {
    return this.createSession(driverId);
  }

  list(): DriverAccount[] {
    const rows = this.db.prepare('SELECT id, name, created_at, password_hash, phone FROM drivers ORDER BY created_at').all() as Array<{ id: string; name: string; created_at: number; password_hash: string | null; phone: string | null }>;
    return rows.map(r => this.rowToAccount(r));
  }

  create(name: string): DriverAccount {
    const id = `D${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
    this.db.prepare('INSERT INTO drivers(id, name, created_at) VALUES (?, ?, ?)').run(id, name, Date.now());
    return { id, name, createdAt: Date.now(), hasPassword: false, role: 'driver' };
  }

  register(name: string, password: string): DriverAccount | null {
    const exists = this.db.prepare('SELECT id FROM drivers WHERE name = ?').get(name) as { id: string } | undefined;
    if (exists) return null; // 同名已存在
    const { hash, salt } = hashPassword(password);
    const id = `D${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
    this.db.prepare('INSERT INTO drivers(id, name, created_at, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)')
      .run(id, name, Date.now(), hash, salt);
    return { id, name, createdAt: Date.now(), hasPassword: true, role: 'driver' };
  }

  login(name: string, password: string): string | null {
    const row = this.db.prepare('SELECT id, name, created_at, password_hash, password_salt, phone, fail_count, last_fail_at FROM drivers WHERE name = ?')
      .get(name) as { id: string; name: string; created_at: number; password_hash: string | null; password_salt: string | null; phone: string | null; fail_count: number; last_fail_at: number } | undefined;
    if (!row || !row.password_hash || !row.password_salt) return null;
    // P10：锁定检查（连续失败 5 次锁 10 分钟）
    const gate = loginAttemptAllowed(row.fail_count, row.last_fail_at);
    if (!gate.allowed) return null; // 锁定中（前端根据响应提示）
    if (!verifyPassword(password, row.password_hash, row.password_salt)) {
      // 记录失败
      this.db.prepare('UPDATE drivers SET fail_count = fail_count + 1, last_fail_at = ? WHERE id = ?').run(Date.now(), row.id);
      return null;
    }
    // 成功：清零失败计数
    this.db.prepare('UPDATE drivers SET fail_count = 0, last_fail_at = 0 WHERE id = ?').run(row.id);
    // 建会话并切换为当前司机
    const token = this.createSession(row.id);
    this.owner.switchDriver(row.id);
    return token;
  }

  loginLockInfo(name: string): number {
    const row = this.db.prepare('SELECT fail_count, last_fail_at FROM drivers WHERE name = ?').get(name) as { fail_count: number; last_fail_at: number } | undefined;
    if (!row) return 0;
    const gate = loginAttemptAllowed(row.fail_count, row.last_fail_at);
    return gate.allowed ? 0 : (gate.waitSeconds ?? 0);
  }

  driverByToken(token: string): DriverAccount | null {
    const row = this.db.prepare(
      'SELECT d.id, d.name, d.created_at, d.password_hash, d.phone FROM sessions s JOIN drivers d ON d.id = s.driver_id WHERE s.token = ?',
    ).get(token) as { id: string; name: string; created_at: number; password_hash: string | null; phone: string | null; expires_at?: number } | undefined;
    if (!row) return null;
    // P8：会话过期校验
    const sess = this.db.prepare('SELECT expires_at FROM sessions WHERE token = ?').get(token) as { expires_at: number } | undefined;
    if (sess && sess.expires_at > 0 && Date.now() > sess.expires_at) {
      this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
    return this.rowToAccount(row);
  }

  logout(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  currentToken(): string | null {
    const id = this.owner.getCurrentDriverId();
    const row = this.db.prepare('SELECT token FROM sessions WHERE driver_id = ? ORDER BY created_at DESC LIMIT 1').get(id) as { token: string } | undefined;
    return row?.token ?? null;
  }

  // ---------- P8 手机号验证码 ----------

  sendSmsCode(phone: string): string {
    // 演示环境：生成 6 位验证码直接存库（真实版接短信服务商，不返回给前端）
    const code = String(Math.floor(100000 + Math.random() * 900000));
    this.db.prepare('INSERT OR REPLACE INTO sms_codes(phone, code, created_at) VALUES (?, ?, ?)')
      .run(phone, code, Date.now());
    return code;
  }

  smsLogin(phone: string, code: string): string | null {
    const row = this.db.prepare('SELECT code, created_at FROM sms_codes WHERE phone = ?').get(phone) as { code: string; created_at: number } | undefined;
    if (!row || row.code !== code) return null;
    // 验证码 10 分钟有效
    if (Date.now() - row.created_at > 10 * 60 * 1000) return null;
    this.db.prepare('DELETE FROM sms_codes WHERE phone = ?').run(phone);
    // 找/建司机
    const driver = this.db.prepare('SELECT id FROM drivers WHERE phone = ?').get(phone) as { id: string } | undefined;
    let driverId = driver?.id;
    if (!driverId) {
      driverId = `D${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
      // 手机号后 4 位作名字（可后续改名）
      const name = `司机${phone.slice(-4)}`;
      this.db.prepare('INSERT INTO drivers(id, name, created_at, phone) VALUES (?, ?, ?, ?)').run(driverId, name, Date.now(), phone);
    }
    const token = this.createSession(driverId);
    this.owner.switchDriver(driverId);
    return token;
  }

  driverByPhone(phone: string): DriverAccount | null {
    const row = this.db.prepare('SELECT id, name, created_at, password_hash, phone FROM drivers WHERE phone = ?').get(phone) as { id: string; name: string; created_at: number; password_hash: string | null; phone: string | null } | undefined;
    return row ? this.rowToAccount(row) : null;
  }

  switch(id: string): boolean {
    return this.owner.switchDriver(id);
  }

  current(): DriverAccount {
    const id = this.owner.getCurrentDriverId();
    const row = this.db.prepare('SELECT id, name, created_at, password_hash, phone FROM drivers WHERE id = ?').get(id) as { id: string; name: string; created_at: number; password_hash: string | null; phone: string | null };
    return this.rowToAccount(row);
  }
}

class SqliteCargoRepository implements CargoRepository {
  constructor(private db: DatabaseSync) {}

  async listAll(): Promise<Cargo[]> {
    const rows = this.db.prepare('SELECT data FROM cargo').all() as Array<{ data: string }>;
    return rows.map(r => JSON.parse(r.data) as Cargo);
  }

  async getById(id: string): Promise<Cargo | null> {
    const row = this.db.prepare('SELECT data FROM cargo WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Cargo) : null;
  }

  async save(cargo: Cargo): Promise<void> {
    this.db.prepare('INSERT OR REPLACE INTO cargo(id, data) VALUES (?, ?)').run(cargo.id, JSON.stringify(cargo));
  }

  async add(cargo: Cargo): Promise<void> {
    this.db.prepare('INSERT OR REPLACE INTO cargo(id, data) VALUES (?, ?)').run(cargo.id, JSON.stringify(cargo));
  }
}

class SqliteVehicleRepository implements VehicleRepository {
  constructor(
    private db: DatabaseSync,
    private driverId: () => string,
  ) {}

  async get(): Promise<Vehicle> {
    const row = this.db.prepare('SELECT data FROM vehicle WHERE driver_id = ?').get(this.driverId()) as { data: string } | undefined;
    const v = row ? (JSON.parse(row.data) as Vehicle) : defaultVehicle();
    return structuredClone(v);
  }

  async save(vehicle: Vehicle): Promise<void> {
    this.db.prepare('INSERT OR REPLACE INTO vehicle(driver_id, data) VALUES (?, ?)').run(this.driverId(), JSON.stringify(vehicle));
  }
}

class SqliteBookRepository implements BookRepository {
  constructor(private db: DatabaseSync) {}

  async listAll(): Promise<BookEntry[]> {
    const rows = this.db.prepare('SELECT data FROM book ORDER BY rowid DESC').all() as Array<{ data: string }>;
    return rows.map(r => JSON.parse(r.data) as BookEntry);
  }

  async add(entry: BookEntry): Promise<void> {
    this.db.prepare('INSERT INTO book(id, data) VALUES (?, ?)').run(entry.id, JSON.stringify(entry));
  }

  async update(id: string, patch: Partial<BookEntry>): Promise<BookEntry | null> {
    const row = this.db.prepare('SELECT data FROM book WHERE id = ?').get(id) as { data: string } | undefined;
    if (!row) return null;
    const merged: BookEntry = { ...(JSON.parse(row.data) as BookEntry), ...patch };
    this.db.prepare('INSERT OR REPLACE INTO book(id, data) VALUES (?, ?)').run(id, JSON.stringify(merged));
    return merged;
  }

  async remove(id: string): Promise<void> {
    this.db.prepare('DELETE FROM book WHERE id = ?').run(id);
  }
}

/** 生活账（P-05）：住宿/吃饭/烟/药…… JSON 列存储，与其他表一致 */
class SqliteLifeRepository implements LifeRepository {
  constructor(private db: DatabaseSync) {}

  async listAll(): Promise<LifeEntry[]> {
    const rows = this.db.prepare('SELECT data FROM life ORDER BY rowid DESC').all() as Array<{ data: string }>;
    return rows.map(r => JSON.parse(r.data) as LifeEntry);
  }

  async add(entry: LifeEntry): Promise<void> {
    this.db.prepare('INSERT INTO life(id, data) VALUES (?, ?)').run(entry.id, JSON.stringify(entry));
  }

  async update(id: string, patch: Partial<LifeEntry>): Promise<LifeEntry | null> {
    const row = this.db.prepare('SELECT data FROM life WHERE id = ?').get(id) as { data: string } | undefined;
    if (!row) return null;
    const merged: LifeEntry = { ...(JSON.parse(row.data) as LifeEntry), ...patch };
    this.db.prepare('INSERT OR REPLACE INTO life(id, data) VALUES (?, ?)').run(id, JSON.stringify(merged));
    return merged;
  }

  async remove(id: string): Promise<void> {
    this.db.prepare('DELETE FROM life WHERE id = ?').run(id);
  }
}

class SqliteOrderRepository implements OrderRepository {
  constructor(private db: DatabaseSync) {}

  async listAll(): Promise<Order[]> {
    const rows = this.db.prepare('SELECT data FROM orders ORDER BY rowid DESC').all() as Array<{ data: string }>;
    return rows.map(r => JSON.parse(r.data) as Order);
  }

  async getById(id: string): Promise<Order | null> {
    const row = this.db.prepare('SELECT data FROM orders WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Order) : null;
  }

  async save(order: Order): Promise<void> {
    this.db.prepare('INSERT OR REPLACE INTO orders(id, data) VALUES (?, ?)').run(order.id, JSON.stringify(order));
  }
}

class SqlitePrefsRepository implements PrefsRepository {
  constructor(
    private db: DatabaseSync,
    private driverId: () => string,
  ) {}

  async get(): Promise<DriverPrefs> {
    const row = this.db.prepare('SELECT data FROM prefs WHERE driver_id = ?').get(this.driverId()) as { data: string } | undefined;
    const p = row ? (JSON.parse(row.data) as DriverPrefs) : { minPerKm: null, minNetIncome: null, maxKm: null, preferredStrategy: null };
    return { ...p };
  }

  async save(prefs: DriverPrefs): Promise<void> {
    this.db.prepare('INSERT OR REPLACE INTO prefs(driver_id, data) VALUES (?, ?)').run(this.driverId(), JSON.stringify(prefs));
  }
}

class SqliteCreditRepository implements CreditRepository {
  constructor(private db: DatabaseSync) {}

  async listAll(): Promise<Record<string, Credit>> {
    const rows = this.db.prepare('SELECT owner, data FROM credits').all() as Array<{ owner: string; data: string }>;
    const out: Record<string, Credit> = {};
    for (const r of rows) out[r.owner] = JSON.parse(r.data) as Credit;
    return out;
  }

  async getByOwner(owner: string): Promise<Credit | undefined> {
    const row = this.db.prepare('SELECT data FROM credits WHERE owner = ?').get(owner) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Credit) : undefined;
  }

  async rate(owner: string, level: RatingLevel, tags: string[] = [], comment = ''): Promise<Credit> {
    let c = await this.getByOwner(owner);
    if (!c) {
      c = mkCredit(owner);
    }
    applyRating(c, level, tags, comment);
    this.db.prepare('INSERT OR REPLACE INTO credits(owner, data) VALUES (?, ?)').run(owner, JSON.stringify(c));
    return { ...c };
  }

  async saveRaw(owner: string, data: Credit): Promise<void> {
    this.db.prepare('INSERT OR REPLACE INTO credits(owner, data) VALUES (?, ?)').run(owner, JSON.stringify(data));
  }

  async unblacklist(owner: string): Promise<Credit | undefined> {
    const c = await this.getByOwner(owner);
    if (!c) return undefined;
    unblacklist(c);
    this.db.prepare('INSERT OR REPLACE INTO credits(owner, data) VALUES (?, ?)').run(owner, JSON.stringify(c));
    return { ...c };
  }
}

/** SQLite 平台服务费仓储（P1，虚拟额度；默认为 d1 司机预置 500 演示额度） */
class SqliteServiceFeeRepository implements ServiceFeeRepository {
  constructor(private db: DatabaseSync) {}

  private read(driverId: string): { balance: number; fees: ServiceFee[] } {
    const row = this.db.prepare('SELECT data FROM service_fee WHERE driver_id = ?').get(driverId) as { data: string } | undefined;
    if (!row) return { balance: driverId === 'd1' ? 500 : 0, fees: [] };
    try {
      return JSON.parse(row.data) as { balance: number; fees: ServiceFee[] };
    } catch {
      return { balance: 0, fees: [] };
    }
  }

  private write(driverId: string, st: { balance: number; fees: ServiceFee[] }): void {
    this.db.prepare('INSERT OR REPLACE INTO service_fee(driver_id, data) VALUES (?, ?)').run(driverId, JSON.stringify(st));
  }

  async getBalance(driverId: string): Promise<number> {
    return this.read(driverId).balance;
  }

  async addCredit(driverId: string, amount: number): Promise<number> {
    const st = this.read(driverId);
    const b = st.balance + amount;
    this.write(driverId, { ...st, balance: b });
    return b;
  }

  async charge(driverId: string, orderId: string, amount: number): Promise<ChargeResult> {
    const st = this.read(driverId);
    const r = tryCharge(st.balance, amount);
    if (!r.ok) return r;
    const fee = mkServiceFee(`fee-${orderId}-${Date.now()}`, orderId, amount);
    this.write(driverId, { balance: r.balance, fees: [fee, ...st.fees] });
    return { ok: true, balance: r.balance, fee };
  }

  async listFees(driverId: string): Promise<ServiceFee[]> {
    return this.read(driverId).fees;
  }
}

/** SQLite 卡友反馈仓储（P1） */
class SqliteCargoFeedbackRepository implements CargoFeedbackRepository {
  constructor(private db: DatabaseSync) {}

  async listByCargo(cargoId: string): Promise<CargoFeedback[]> {
    const rows = this.db.prepare('SELECT data FROM cargo_feedback WHERE cargo_id = ?').all(cargoId) as Array<{ data: string }>;
    return rows.map(r => JSON.parse(r.data) as CargoFeedback);
  }

  async add(f: CargoFeedback): Promise<CargoFeedback> {
    this.db.prepare('INSERT OR REPLACE INTO cargo_feedback(id, cargo_id, data) VALUES (?, ?, ?)').run(f.id, f.cargoId, JSON.stringify(f));
    return f;
  }
}

/**
 * 创建 SQLite 仓储。
 * @param dir 数据目录（默认 ./data），db 文件为 <dir>/货运雷达.db
 */
export function createSqliteRepositories(dir = process.env.DATA_DIR ?? 'data'): SqliteRepositories {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'freight-radar.db');
  return new SqliteRepositories(file);
}
