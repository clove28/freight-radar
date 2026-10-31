/**
 * Express API 集成测试
 * 验证：路由存在、返回结构正确、错误处理（400/404/500）。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.js';
import { createMockRepositories, MockBookRepository } from '../src/data/mock.js';
import type { Express } from 'express';
import type { DashboardData, Recommendation, ScoredCargo, Vehicle } from '../src/core/types.js';

// 用原生 fetch 走真实 HTTP 栈（Node 18+ 自带）
let server: ReturnType<Express['listen']> | null = null;
let base = '';

/** 固定账本夹具：一单在今天（必属本月/今日），一单在 40 天前（必属更早月份）。 */
const DAY_MS = 86_400_000;
const THIS_MONTH_NET = 8600 - 2450 - 1100 - 150;

/** fetch JSON 的类型化辅助（测试用，运行时零开销） */
async function getJson<T>(url: string): Promise<{ status: number; body: T }> {
  const res = await fetch(url);
  return { status: res.status, body: (await res.json()) as T };
}

function start(): Promise<string> {
  return new Promise(resolve => {
    // 不能用默认种子账本：它只有「2–26 天前」的 7 单，每月 1–2 号会全部落到上月，
    // 让「本月单量 > 0」的断言变成按月复发的假红。这里注入固定账本，聚合结果与日历无关。
    const repos = createMockRepositories();
    const now = Date.now();
    repos.book = new MockBookRepository([
      {
        id: 'B_THIS_MONTH', ts: now, from: '临沂', to: '临汾',
        fee: 8600, fuel: 2450, toll: 1100, other: 150, greenSave: 620, note: '固定本月账目',
      },
      {
        id: 'B_OLDER_MONTH', ts: now - 40 * DAY_MS, from: '临沂', to: '临汾',
        fee: 1000, fuel: 500, toll: 100, other: 50, greenSave: 0, note: '40 天前，必不在本月',
      },
    ]);
    // 显式传空 env：避免本机 .env 的 PERSIST / LLM key 影响集成测试
    const app = createApp(undefined, {}, repos);
    server = app.listen(0, () => {
      const addr = server!.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3000;
      base = `http://127.0.0.1:${port}`;
      resolve(base);
    });
  });
}

describe('货运雷达 API', () => {
  beforeAll(async () => {
    await start();
  });

  afterAll(() => {
    server?.close();
  });

  it('GET /api/health 健康检查', async () => {
    const { status, body } = await getJson<{ ok: boolean; name: string }>(`${base}/api/health`);
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.name).toBe('货运雷达');
  });

  it('GET /api/dashboard 返回首页聚合', async () => {
    const { status, body } = await getJson<DashboardData>(`${base}/api/dashboard`);
    expect(status).toBe(200);
    expect(body.vehicle).toBeDefined();
    expect(body.currentCity).toBe('临沂');
    expect(body.topLoads.length).toBe(3);
    // 固定账本：本月只算今天那一单，40 天前那单必须被排除
    expect(body.monthOrders).toBe(1);
    expect(body.monthIncome).toBe(THIS_MONTH_NET);
    expect(body.todayIncome).toBe(THIS_MONTH_NET);
    expect(body.monthKm).toBeGreaterThan(0);
    // 每单都有成本与评分
    for (const t of body.topLoads) {
      expect(t.cost).toBeDefined();
      expect(t.score.total).toBeGreaterThanOrEqual(0);
    }
  });

  it('GET /api/dashboard 返回 P1 扩展字段（openCount/topLoad/activeOrders）', async () => {
    const { body } = await getJson<Record<string, unknown>>(`${base}/api/dashboard`);
    expect(typeof body.openCount).toBe('number');
    expect(body.openCount).toBeGreaterThan(0);
    expect(body.topLoad).not.toBeNull();
    expect(body.activeOrders).toBe(0); // P1 约定：订单未接入，返回 0
  });

  it('GET /api/cargos 返回评分列表（默认10条）', async () => {
    const { status, body } = await getJson<ScoredCargo[]>(`${base}/api/cargos`);
    expect(status).toBe(200);
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    expect(body.length).toBeLessThanOrEqual(10);
    // 按总分降序
    for (let i = 1; i < body.length; i++) {
      expect(body[i - 1]!.score.total).toBeGreaterThanOrEqual(body[i]!.score.total);
    }
  });

  it('GET /api/cargos 支持按净收益/每公里/距离排序', async () => {
    const net = await getJson<ScoredCargo[]>(`${base}/api/cargos?sort=netIncome&topN=50`);
    for (let i = 1; i < net.body.length; i++) {
      expect(net.body[i - 1]!.cost.netIncome).toBeGreaterThanOrEqual(net.body[i]!.cost.netIncome);
    }
    const perKm = await getJson<ScoredCargo[]>(`${base}/api/cargos?sort=perKm&topN=50`);
    for (let i = 1; i < perKm.body.length; i++) {
      expect(perKm.body[i - 1]!.cost.perKm).toBeGreaterThanOrEqual(perKm.body[i]!.cost.perKm);
    }
    const dist = await getJson<ScoredCargo[]>(`${base}/api/cargos?sort=distance&topN=50`);
    for (let i = 1; i < dist.body.length; i++) {
      expect(dist.body[i - 1]!.cargo.km).toBeLessThanOrEqual(dist.body[i]!.cargo.km);
    }
  });

  it('GET /api/cargos?backhaulOnly=1 只返回回程货', async () => {
    const { body } = await getJson<ScoredCargo[]>(`${base}/api/cargos?backhaulOnly=1&topN=50`);
    expect(body.length).toBeGreaterThan(0);
    for (const item of body) {
      expect(item.isBackhaul).toBe(true);
    }
  });

  it('GET /api/cargos/:id 详情与 404', async () => {
    const { body: list } = await getJson<ScoredCargo[]>(`${base}/api/cargos`);
    const id = list[0]!.cargo.id;
    const { status, body: detail } = await getJson<ScoredCargo>(`${base}/api/cargos/${id}`);
    expect(status).toBe(200);
    expect(detail.cargo.id).toBe(id);
    expect(detail.cost.netIncome).toBeDefined();

    const miss = await fetch(`${base}/api/cargos/NOPE`);
    expect(miss.status).toBe(404);
  });

  it('POST /api/assistant 自然语言推荐', async () => {
    const res = await fetch(`${base}/api/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '帮我看看回临汾的黄豆粕单' }),
    });
    expect(res.status).toBe(200);
    const r = (await res.json()) as Recommendation;
    expect(r.explanation).toBeTruthy();
    expect(r.scored).toBeDefined();
  });

  it('POST /api/assistant 空文本返回 400', async () => {
    const res = await fetch(`${base}/api/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '' }),
    });
    expect(res.status).toBe(400);
  });

  it('UAT-07 AI 助手应用司机底线偏好（与大厅同源）', async () => {
    const putPrefs = async (patch: Record<string, unknown>) =>
      fetch(`${base}/api/prefs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    await putPrefs({ minPerKm: 4, maxKm: 800, minNetIncome: 1000 });
    try {
      const res = await fetch(`${base}/api/assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '看看有什么活' }),
      });
      expect(res.status).toBe(200);
      const rec = (await res.json()) as Recommendation;
      expect(rec.scored.length).toBeGreaterThan(0);
      for (const s of rec.scored) {
        expect(s.cost.perKm).toBeGreaterThanOrEqual(4);
        expect(s.cargo.km).toBeLessThanOrEqual(800);
        expect(s.cost.netIncome).toBeGreaterThanOrEqual(1000);
      }
    } finally {
      // 不污染后续用例
      await putPrefs({ minPerKm: null, maxKm: null, minNetIncome: null });
    }
  });

  it('UAT-04 AI 助手与大厅对同一货源金额口径一致（空驶里程已注入）', async () => {
    const { body: hall } = await getJson<{ items: ScoredCargo[] }>(`${base}/api/cargos?limit=100`);
    const hallDemo2 = hall.items.find(s => s.cargo.id === 'DEMO2');
    expect(hallDemo2).toBeDefined();

    const res = await fetch(`${base}/api/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '帮我看看从临沂回临汾的黄豆粕，每公里不低于3块' }),
    });
    expect(res.status).toBe(200);
    const rec = (await res.json()) as Recommendation;
    expect(rec.query.from).toBe('临沂');
    const aiDemo2 = rec.scored.find(s => s.cargo.id === 'DEMO2');
    expect(aiDemo2).toBeDefined();

    // 同一货源必须共用同一份成本/评分：此前 AI 侧漏注入 costFor（按 15% 估空驶），
    // 与大厅的 0 空驶差 221 元，属 UAT-04 的 MUST 回归项。
    expect(aiDemo2!.cost.emptyCost).toBe(hallDemo2!.cost.emptyCost);
    expect(aiDemo2!.cost.netIncome).toBe(hallDemo2!.cost.netIncome);
    expect(aiDemo2!.cost.perKm).toBe(hallDemo2!.cost.perKm);
    expect(aiDemo2!.score.total).toBe(hallDemo2!.score.total);
  });

  it('GET /api/cargos/:id/explain 返回 AI 解释与 404', async () => {
    const { body: list } = await getJson<ScoredCargo[]>(`${base}/api/cargos`);
    const id = list[0]!.cargo.id;
    const { status, body } = await getJson<{ explanation: string }>(`${base}/api/cargos/${id}/explain`);
    expect(status).toBe(200);
    expect(body.explanation.length).toBeGreaterThan(0);
    const miss = await fetch(`${base}/api/cargos/NOPE/explain`);
    expect(miss.status).toBe(404);
  });

  it('PUT /api/vehicle 更新车辆档案', async () => {
    const res = await fetch(`${base}/api/vehicle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fuelPrice: 7.6, currentCity: '武汉' }),
    });
    expect(res.status).toBe(200);
    const v = (await res.json()) as Vehicle;
    expect(v.fuelPrice).toBe(7.6);
    expect(v.currentCity).toBe('武汉');
    expect(v.truck).toBe('13米高栏'); // 未传字段保留原值
  });

  it('GET /api/vehicle 返回车辆档案', async () => {
    const { status, body } = await getJson<Vehicle>(`${base}/api/vehicle`);
    expect(status).toBe(200);
    expect(body.truck).toBe('13米高栏');
    expect(body.homeCities).toContain('临汾');
  });

  it('PUT /api/prefs 策略：合法值保存、非法值沿用旧值、null 清空', async () => {
    const put = async (value: unknown) => {
      const res = await fetch(`${base}/api/prefs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredStrategy: value }),
      });
      return { status: res.status, body: (await res.json()) as { preferredStrategy: string | null } };
    };

    const saved = await put('national');
    expect(saved.status).toBe(200);
    expect(saved.body.preferredStrategy).toBe('national');

    // 非法字符串 / 非字符串都不能覆盖已保存的合法值（语义：沿用旧值，而非回退 highway）
    const badString = await put('expressway');
    expect(badString.status).toBe(200);
    expect(badString.body.preferredStrategy).toBe('national');

    const badType = await put(123);
    expect(badType.body.preferredStrategy).toBe('national');

    const cleared = await put(null);
    expect(cleared.body.preferredStrategy).toBeNull();
  });

  it('GET /api/route/environment 非法策略回退高速，合法策略透传', async () => {
    // 显式传空 env：确保走 Mock 路线，不依赖本机 .env / 外网
    const isolated = createApp(undefined, {});
    const srv = isolated.listen(0);
    await new Promise<void>(resolve => srv.once('listening', resolve));
    try {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const baseUrl = `http://127.0.0.1:${port}`;

      const bad = await getJson<{ strategy: string }>(
        `${baseUrl}/api/route/environment?${new URLSearchParams({ from: '广州', to: '武汉', strategy: 'expressway' })}`,
      );
      expect(bad.status).toBe(200);
      expect(bad.body.strategy).toBe('highway');

      const good = await getJson<{ strategy: string }>(
        `${baseUrl}/api/route/environment?${new URLSearchParams({ from: '广州', to: '武汉', strategy: 'national' })}`,
      );
      expect(good.body.strategy).toBe('national');
    } finally {
      srv.close();
    }
  });
});
