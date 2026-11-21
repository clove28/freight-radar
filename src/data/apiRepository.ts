/**
 * 货运雷达 · 真实货源 API 仓储（P3）
 *
 * 实现 CargoRepository 接口（与 Mock 完全同构），业务层零感知切换。
 * 通过环境变量/构造参数配置：
 *   CARGO_API_URL   货源 API 地址（如自建网关 / 满帮开放平台聚合）
 *   CARGO_API_KEY   API Key（可选）
 *
 * 具备：加载中（调用方处理）、超时（AbortController）、
 *       异常（HTTP 非 2xx / 网络错误 → 抛错）、空数据（返回 []）。
 *
 * 生产用法：真实 API 不可用时可回退 mock（见 createCargoRepository）。
 */
import type { Cargo } from '../core/types.js';
import type { CargoRepository } from './repository.js';
import { MockCargoRepository } from './mock.js';
import { seedCargoes } from './seed.js';

/** 兼容 mock 与 api 的简单归一化：真实接口可能返回 { data: [...] } 或直接数组 */
export interface CargoApiResponse {
  data?: Cargo[];
  items?: Cargo[];
  list?: Cargo[];
}

export class ApiCargoRepository implements CargoRepository {
  private url: string;
  private apiKey?: string;
  private timeoutMs: number;

  constructor(opts: { url: string; apiKey?: string; timeoutMs?: number }) {
    this.url = opts.url;
    this.apiKey = opts.apiKey;
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  async listAll(): Promise<Cargo[]> {
    const res = await fetchWithTimeout(this.url, this.timeoutMs, {
      headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : undefined,
    });
    if (!res.ok) {
      throw new Error(`货源 API 请求失败：HTTP ${res.status}`);
    }
    const body = (await res.json()) as CargoApiResponse | Cargo[];
    // 归一化：数组 或 { data/items/list } 包裹
    const arr = Array.isArray(body) ? body : body.data ?? body.items ?? body.list ?? [];
    // 防御：过滤非法条目，保证字段完整（缺字段的业务层会崩）
    return arr.filter(isValidCargo);
  }

  async getById(id: string): Promise<Cargo | null> {
    const all = await this.listAll();
    return all.find(c => c.id === id) ?? null;
  }

  async save(cargo: Cargo): Promise<void> {
    // 真实 API 的"接单"走 POST /accept；这里不做本地写。
    // 阶段实现：只做幂等校验，真实接入时在子类/实现处补网络调用。
    void cargo;
    throw new Error('ApiCargoRepository 不支持本地 save（接单请走真实 API 对应端点）');
  }

  async add(cargo: Cargo): Promise<void> {
    // 真实 API 发单走 POST /publish；这里不做本地写。
    void cargo;
    throw new Error('ApiCargoRepository 不支持本地 add（发单请走真实 API 对应端点，或切换 CARGO_SOURCE=mock/sqlite 使用手动发单）');
  }
}

/** fetch 封装：超时 + 错误归一化 */
async function fetchWithTimeout(url: string, timeoutMs: number, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      throw new Error(`货源 API 请求超时（${timeoutMs}ms）`);
    }
    throw new Error(`货源 API 网络错误：${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

function isValidCargo(c: unknown): c is Cargo {
  if (typeof c !== 'object' || c === null) return false;
  const o = c as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.from === 'string' &&
    typeof o.to === 'string' &&
    typeof o.km === 'number' &&
    typeof o.cargo === 'string' &&
    typeof o.price === 'number' &&
    typeof o.wt === 'number' &&
    typeof o.truck === 'string' &&
    typeof o.status === 'string'
  );
}

/** 数据源切换：env CARGO_SOURCE=api 时用真实 API，否则 mock */
export function createCargoRepository(env: Record<string, string | undefined> = process.env): CargoRepository {
  const source = (env.CARGO_SOURCE ?? 'mock').toLowerCase();
  if (source === 'api') {
    const url = env.CARGO_API_URL;
    if (!url) throw new Error('CARGO_SOURCE=api 但未配置 CARGO_API_URL');
    return new ApiCargoRepository({ url, apiKey: env.CARGO_API_KEY, timeoutMs: Number(env.CARGO_API_TIMEOUT ?? 8000) });
  }
  return new MockCargoRepository(seedCargoes());
}
