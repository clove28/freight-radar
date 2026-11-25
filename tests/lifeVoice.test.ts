/**
 * 生活账「一句话/语音」规则解析（P-06 语音记账）
 *
 * 锁两件事：
 *  1. 中文口语金额（八十 / 三百五 / 两块五 / 一百零五）解析正确 —— 钱不能错；
 *  2. 只抽取不补算：没听出金额就进 unparsed，不硬填；解析接口不落库。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';
import { createApp } from '../src/server/app.js';
import { createMockRepositories } from '../src/data/mock.js';
import { extractAmounts, LIFE_CATEGORIES, parseCnNumber, parseLifeVoice } from '../src/core/lifeVoice.js';
import type { LifeEntry } from '../src/core/types.js';

describe('parseCnNumber：中文口语金额', () => {
  const cases: Array<[string, number]> = [
    ['十', 10],
    ['十五', 15],
    ['二十', 20],
    ['三十五', 35],
    ['八十', 80],
    ['一百零五', 105],
    ['一百二', 120],
    ['两百', 200],
    ['两百五', 250],
    ['三百五', 350],
    ['一千二', 1200],
    ['两千五', 2500],
    ['一万二', 12000],
    ['12.5', 12.5],
  ];
  for (const [input, expected] of cases) {
    it(`${input} → ${expected}`, () => {
      expect(parseCnNumber(input)).toBe(expected);
    });
  }

  it('非数字文本返回 null', () => {
    expect(parseCnNumber('住店')).toBeNull();
    expect(parseCnNumber('八十块')).not.toBe(80); // 带单位由 extractAmounts 处理
  });
});

describe('extractAmounts：金额与单位', () => {
  it('中文/阿拉伯数字、元块毛角都能抽', () => {
    expect(extractAmounts('住店八十').map((a) => a.value)).toEqual([80]);
    expect(extractAmounts('运费1200块').map((a) => a.value)).toEqual([1200]);
    expect(extractAmounts('饮料两块五').map((a) => a.value)).toEqual([2.5]);
    expect(extractAmounts('买烟三百五').map((a) => a.value)).toEqual([350]);
    expect(extractAmounts('停车5毛').map((a) => a.value)).toEqual([0.5]);
  });

  it('日期/时间/重量不当金额', () => {
    expect(extractAmounts('11月22日住店').map((a) => a.value)).toEqual([]);
    expect(extractAmounts('等了3个小时').map((a) => a.value)).toEqual([]);
    expect(extractAmounts('拉了8吨货').map((a) => a.value)).toEqual([]);
    expect(extractAmounts('十二点吃饭').map((a) => a.value)).toEqual([]);
  });
});

describe('parseLifeVoice：一句话拆多笔', () => {
  it('分类 + 金额 + 多笔拆分', () => {
    const r = parseLifeVoice('今天住店八十、买药三十五');
    expect(r.items.map((i) => [i.category, i.amount, i.dayOffset])).toEqual([
      ['住宿', 80, 0],
      ['药', 35, 0],
    ]);
    expect(r.unparsed).toEqual([]);
  });

  it('昨天/前天 → 日期偏移，且后续分句沿用', () => {
    const r = parseLifeVoice('昨天吃饭二十，停车五块');
    expect(r.items.map((i) => [i.category, i.amount, i.dayOffset])).toEqual([
      ['餐饮', 20, -1],
      ['洗车停车', 5, -1],
    ]);
  });

  it('没有标点也能拆多笔', () => {
    const r = parseLifeVoice('住店八十买药三十五');
    expect(r.items.map((i) => [i.category, i.amount])).toEqual([
      ['住宿', 80],
      ['药', 35],
    ]);
  });

  it('常见分类关键词', () => {
    expect(parseLifeVoice('买烟三百五').items[0]).toMatchObject({ category: '烟', amount: 350 });
    expect(parseLifeVoice('罚款二百').items[0]).toMatchObject({ category: '罚款', amount: 200 });
    expect(parseLifeVoice('话费五十').items[0]).toMatchObject({ category: '通讯', amount: 50 });
    expect(parseLifeVoice('1500修车').items[0]).toMatchObject({ category: '维修', amount: 1500 });
    expect(parseLifeVoice('两块五的饮料').items[0]).toMatchObject({ category: '水果零食', amount: 2.5 });
    expect(parseLifeVoice('花了一百二').items[0]).toMatchObject({ category: '其他', amount: 120, confidence: 0.6 });
  });

  it('分句不带金额时当作上一条备注', () => {
    const r = parseLifeVoice('住店八十、在临沂服务区');
    expect(r.items).toHaveLength(1);
    expect(r.items[0]!.note).toContain('临沂');
  });

  it('完全没金额的句子进 unparsed，不硬填', () => {
    const r = parseLifeVoice('今天啥也没花');
    expect(r.items).toEqual([]);
    expect(r.unparsed.length).toBeGreaterThan(0);
  });

  it('空文本安全返回', () => {
    expect(parseLifeVoice('   ')).toEqual({ text: '', items: [], unparsed: [] });
  });

  it('金额不超过两位小数', () => {
    for (const item of parseLifeVoice('饮料两块五、住店八十').items) {
      expect(Number.isInteger(Math.round(item.amount * 100))).toBe(true);
    }
  });
});

describe('分类清单与前端一致', () => {
  it('web/src/api/types.ts 的 LIFE_CATEGORIES 与 core 完全一致', () => {
    const file = readFileSync(fileURLToPath(new URL('../web/src/api/types.ts', import.meta.url)), 'utf8');
    const block = file.match(/LIFE_CATEGORIES\s*=\s*\[([\s\S]*?)\]\s*as const/);
    expect(block, '未找到 LIFE_CATEGORIES').not.toBeNull();
    const webCats = [...block![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(webCats).toEqual([...LIFE_CATEGORIES]);
  });
});

// ---------------------------------------------------------------------------
// API：POST /api/life/parse —— 只解析、不落库
// ---------------------------------------------------------------------------
let server: ReturnType<Express['listen']> | null = null;
let base = '';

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

describe('POST /api/life/parse', () => {
  beforeAll(async () => {
    const repos = createMockRepositories();
    const app = createApp(undefined, {}, repos);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server!.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        base = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(() => {
    server?.close();
  });

  it('返回候选条目，且不写入生活账', async () => {
    const before = (await getJson<LifeEntry[]>(`${base}/api/life`)).body.length;
    const { status, body } = await postJson<{ items: Array<{ category: string; amount: number }>; text: string }>(
      `${base}/api/life/parse`,
      { text: '今天住店八十、买药三十五' },
    );
    expect(status).toBe(200);
    expect(body.items.map((i) => [i.category, i.amount])).toEqual([
      ['住宿', 80],
      ['药', 35],
    ]);
    const after = (await getJson<LifeEntry[]>(`${base}/api/life`)).body.length;
    expect(after).toBe(before);
  });

  it('空文本 / 超长文本 → 400', async () => {
    expect((await postJson(`${base}/api/life/parse`, { text: '  ' })).status).toBe(400);
    expect((await postJson(`${base}/api/life/parse`, { text: '住店'.repeat(300) })).status).toBe(400);
  });

  it('没听出金额时返回空 items + unparsed，不是 500', async () => {
    const { status, body } = await postJson<{ items: unknown[]; unparsed: string[] }>(`${base}/api/life/parse`, {
      text: '今天啥也没花',
    });
    expect(status).toBe(200);
    expect(body.items).toEqual([]);
    expect(body.unparsed.length).toBeGreaterThan(0);
  });
});
