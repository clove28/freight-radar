/**
 * 清空演示数据（POST /api/demo/clear）
 *
 * 锁四件事：
 *  1. 不带 `confirm: true` 一律 400，且一条都不删（防误触/预请求）；
 *  2. 带 confirm 后账本 + 生活账清空，并返回实际删除条数；
 *  3. 车辆档案 / 货主信用 / 底线偏好不受影响；
 *  4. 重复调用幂等（第二次 removed 为 0），清空后 Dashboard 不 500。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../src/server/app.js';
import { createMockRepositories } from '../src/data/mock.js';
import type { BookEntry, LifeEntry, Vehicle } from '../src/core/types.js';
import type { Credit } from '../src/core/credit.js';

let server: ReturnType<Express['listen']> | null = null;
let base = '';
let booksBefore = 0;
let lifeBefore = 0;

async function getJson<T>(url: string): Promise<{ status: number; body: T }> {
  const res = await fetch(url);
  return { status: res.status, body: (await res.json()) as T };
}

async function postJson<T>(url: string, payload: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.json()) as T };
}

describe('POST /api/demo/clear', () => {
  beforeAll(async () => {
    const app = createApp(undefined, {}, createMockRepositories());
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server!.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        base = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
    booksBefore = (await getJson<BookEntry[]>(`${base}/api/books`)).body.length;
    lifeBefore = (await getJson<LifeEntry[]>(`${base}/api/life`)).body.length;
    expect(booksBefore).toBeGreaterThan(0);
    expect(lifeBefore).toBeGreaterThan(0);
  });

  afterAll(() => {
    server?.close();
  });

  it('不带 confirm → 400，且一条都不清', async () => {
    const r = await postJson<{ error: string }>(`${base}/api/demo/clear`, {});
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('confirm');
    expect((await getJson<BookEntry[]>(`${base}/api/books`)).body.length).toBe(booksBefore);
    expect((await getJson<LifeEntry[]>(`${base}/api/life`)).body.length).toBe(lifeBefore);
  });

  it('带 confirm → 清空账本 + 生活账并返回条数', async () => {
    const r = await postJson<{ ok: boolean; removed: { books: number; life: number } }>(`${base}/api/demo/clear`, {
      confirm: true,
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, removed: { books: booksBefore, life: lifeBefore } });
    expect((await getJson<BookEntry[]>(`${base}/api/books`)).body).toEqual([]);
    expect((await getJson<LifeEntry[]>(`${base}/api/life`)).body).toEqual([]);
  });

  it('车辆档案 / 货主信用 / 底线偏好不受影响', async () => {
    const vehicle = await getJson<Vehicle>(`${base}/api/vehicle`);
    expect(vehicle.status).toBe(200);
    expect(vehicle.body.currentCity).toBeTruthy();
    const credits = await getJson<Record<string, Credit>>(`${base}/api/credits`);
    expect(credits.status).toBe(200);
    expect(Object.keys(credits.body).length).toBeGreaterThan(0);
    expect((await getJson<{ minPerKm: number | null }>(`${base}/api/prefs`)).status).toBe(200);
  });

  it('重复调用幂等：第二次 removed 为 0', async () => {
    const r = await postJson<{ ok: boolean; removed: { books: number; life: number } }>(`${base}/api/demo/clear`, {
      confirm: true,
    });
    expect(r.status).toBe(200);
    expect(r.body.removed).toEqual({ books: 0, life: 0 });
  });

  it('清空后 Dashboard 仍可用（不 500）', async () => {
    const r = await getJson<{ monthIncome: number }>(`${base}/api/dashboard`);
    expect(r.status).toBe(200);
    expect(typeof r.body.monthIncome).toBe('number');
  });
});
