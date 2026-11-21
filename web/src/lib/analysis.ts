/**
 * 账本分析（纯函数）
 *
 * 记账只是原料，这一层负责把原料变成能拍板的东西：
 *   1. 钱花在哪 —— 成本结构（油费 / 路费 / 固定成本 / 等待 / 杂项）
 *   2. 在变好还是变差 —— 近 6 个月净收益趋势
 *   3. 跑哪条线、拉什么货更赚 —— 路线 / 货类排行（货类在 booksView）
 *   4. 回程带货到底值不值 —— 空放 vs 带货的单均对比
 *   5. 哪些钱是白烧的 —— 等待成本、绿通省下的钱
 *   6. 一句话诊断 —— 按影响从大到小挑 3 条
 *
 * 金额全部来自账目里已有的数字，这里只做聚合与文案，不重算单票成本。
 * 旧账目没有结构化字段时，回退到 note 里的「固定成本 / 等待 / 回程」字样。
 */
import type { BookEntry } from '../api/types';
import { money, moneyPerKm, r2 } from './costModel';
import { fmtNum } from '../utils/format';
import { netOf } from './booksView';

function numOr0(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

/** 本单摊到的固定成本：优先结构化字段，旧数据从 note 里抠 */
export function fixedOf(b: BookEntry): number {
  if (typeof b.fixedCost === 'number') return b.fixedCost;
  const m = String(b.note || '').match(/固定成本\s*(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

/** 等待小时：优先结构化字段，旧数据从 note 里抠 */
export function waitHoursOf(b: BookEntry): number {
  if (typeof b.waitHours === 'number') return b.waitHours;
  const m = String(b.note || '').match(/等待\s*(\d+(?:\.\d+)?)\s*h/i);
  return m ? Number(m[1]) : 0;
}

/** 回程状态：旧数据从 note 里抠，认不出就返回 null（不参与对比） */
export function backhaulOf(b: BookEntry): 'empty' | 'loaded' | null {
  if (b.backhaul === 'empty' || b.backhaul === 'loaded') return b.backhaul;
  const note = String(b.note || '');
  if (note.indexOf('回程带货') >= 0) return 'loaded';
  if (note.indexOf('回程空放') >= 0) return 'empty';
  return null;
}

/** 每公里固定成本（把等待小时折成钱用）：固定成本 ÷ 往返里程 */
function fixedPerKmOf(b: BookEntry): number {
  const fixed = fixedOf(b);
  const km = numOr0(b.km);
  return fixed > 0 && km > 0 ? fixed / km : 0;
}

/** 等待成本（元）：车停着也在烧固定成本 */
export function waitCostOf(b: BookEntry): number {
  const hours = waitHoursOf(b);
  if (!hours) return 0;
  return hours * 60 * fixedPerKmOf(b);
}

/* ============================================================
 * 1. 成本结构
 * ============================================================ */

export interface CostStructure {
  /** 运费合计（分母：占比用「占运费」比「占成本」更好懂） */
  fee: number;
  fuel: number;
  toll: number;
  fixed: number;
  wait: number;
  misc: number;
  total: number;
  fuelPct: number;
  tollPct: number;
  fixedPct: number;
  waitPct: number;
  miscPct: number;
  /** 固定成本占运费的比例（司机最没感觉的一项） */
  fixedOfFeePct: number;
}

export function costStructure(books: BookEntry[]): CostStructure {
  let fee = 0;
  let fuel = 0;
  let toll = 0;
  let fixed = 0;
  let wait = 0;
  let misc = 0;
  for (const b of books) {
    fee += b.fee;
    fuel += b.fuel;
    toll += b.toll;
    const f = fixedOf(b);
    const w = waitCostOf(b);
    fixed += f;
    wait += w;
    misc += Math.max(0, b.other - f - w);
  }
  const total = fuel + toll + fixed + wait + misc;
  const pct = (x: number) => (total > 0 ? x / total : 0);
  return {
    fee: r2(fee),
    fuel: r2(fuel),
    toll: r2(toll),
    fixed: r2(fixed),
    wait: r2(wait),
    misc: r2(misc),
    total: r2(total),
    fuelPct: pct(fuel),
    tollPct: pct(toll),
    fixedPct: pct(fixed),
    waitPct: pct(wait),
    miscPct: pct(misc),
    fixedOfFeePct: fee > 0 ? fixed / fee : 0,
  };
}

/* ============================================================
 * 2. 月度趋势
 * ============================================================ */

export interface MonthBucket {
  key: string;
  label: string;
  net: number;
  count: number;
  km: number;
}

/** 近 N 个月（含当月，按账目时间戳分桶；没有账目的月份补 0） */
export function monthTrend(books: BookEntry[], months = 6, now = new Date()): MonthBucket[] {
  const buckets: MonthBucket[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets.push({
      key: `${d.getFullYear()}-${d.getMonth() + 1}`,
      label: `${d.getMonth() + 1}月`,
      net: 0,
      count: 0,
      km: 0,
    });
  }
  const index = new Map(buckets.map(b => [b.key, b]));
  for (const b of books) {
    const d = new Date(b.ts);
    const bucket = index.get(`${d.getFullYear()}-${d.getMonth() + 1}`);
    if (!bucket) continue;
    bucket.net += netOf(b);
    bucket.count += 1;
    bucket.km += numOr0(b.km);
  }
  return buckets.map(b => ({ ...b, net: r2(b.net), km: r2(b.km) }));
}

/* ============================================================
 * 3. 路线排行
 * ============================================================ */

export interface RouteSum {
  route: string;
  count: number;
  net: number;
  perTrip: number;
  km: number;
}

export function routeRanks(books: BookEntry[]): RouteSum[] {
  const map = new Map<string, RouteSum>();
  for (const b of books) {
    const route = `${b.from}→${b.to}`;
    const cur = map.get(route) ?? { route, count: 0, net: 0, perTrip: 0, km: 0 };
    cur.count += 1;
    cur.net += netOf(b);
    cur.km += numOr0(b.km);
    map.set(route, cur);
  }
  return [...map.values()]
    .map(r => ({ ...r, net: r2(r.net), km: r2(r.km), perTrip: r2(r.net / r.count) }))
    .sort((a, b) => b.net - a.net);
}

/* ============================================================
 * 4. 回程：空放 vs 带货
 * ============================================================ */

export interface BackhaulStat {
  count: number;
  net: number;
  perTrip: number;
  /** 回程运费合计（带货才有） */
  backFee: number;
}

export interface BackhaulCompare {
  empty: BackhaulStat | null;
  loaded: BackhaulStat | null;
  /** 认出回程状态的单数（旧数据可能认不出） */
  known: number;
  /** 带货比空放每单多赚多少（两边都有数据才算） */
  diffPerTrip: number | null;
}

export function backhaulCompare(books: BookEntry[]): BackhaulCompare {
  const acc: Record<'empty' | 'loaded', { count: number; net: number; backFee: number }> = {
    empty: { count: 0, net: 0, backFee: 0 },
    loaded: { count: 0, net: 0, backFee: 0 },
  };
  for (const b of books) {
    const mode = backhaulOf(b);
    if (!mode) continue;
    acc[mode].count += 1;
    acc[mode].net += netOf(b);
    acc[mode].backFee += numOr0(b.backFee);
  }
  const build = (a: { count: number; net: number; backFee: number }): BackhaulStat | null =>
    a.count === 0
      ? null
      : { count: a.count, net: r2(a.net), perTrip: r2(a.net / a.count), backFee: r2(a.backFee) };
  const empty = build(acc.empty);
  const loaded = build(acc.loaded);
  return {
    empty,
    loaded,
    known: acc.empty.count + acc.loaded.count,
    diffPerTrip: empty && loaded ? r2(loaded.perTrip - empty.perTrip) : null,
  };
}

/* ============================================================
 * 5. 白烧的钱 / 绿通省的钱
 * ============================================================ */

export function waitTotal(books: BookEntry[]): { hours: number; cost: number } {
  let hours = 0;
  let cost = 0;
  for (const b of books) {
    hours += waitHoursOf(b);
    cost += waitCostOf(b);
  }
  return { hours: r2(hours), cost: r2(cost) };
}

export function greenTotal(books: BookEntry[]): number {
  return r2(books.reduce((sum, b) => sum + numOr0(b.greenSave), 0));
}

/** 每公里净收益低于底线的单数（底线来自「我的车 → 更多设置」） */
export function belowBaseline(books: BookEntry[], minPerKm: number | null): number {
  if (!minPerKm || minPerKm <= 0) return 0;
  let n = 0;
  for (const b of books) {
    const km = numOr0(b.km);
    if (km <= 0) continue;
    if (netOf(b) / km < minPerKm) n += 1;
  }
  return n;
}

/* ============================================================
 * 6. 一句话诊断：挑影响最大的 3 条
 * ============================================================ */

export interface Diagnosis {
  /** 2–3 条洞察，按影响从大到小 */
  insights: string[];
}

/**
 * 诊断优先级：
 *   固定成本占运费 → 回程带货差距 → 等待白烧 → 绿通省下的钱 → 每公里水平
 * 每条都要「说清数字 + 说清该干什么」，不写空话。
 */
export function diagnose(
  books: BookEntry[],
  opts: { minPerKm?: number | null; baseline?: number } = {},
): Diagnosis {
  const cs = costStructure(books);
  const bh = backhaulCompare(books);
  const wait = waitTotal(books);
  const green = greenTotal(books);
  const items: Array<{ weight: number; text: string }> = [];

  if (cs.fee > 0 && cs.fixedOfFeePct > 0.15) {
    items.push({
      weight: cs.fixedOfFeePct,
      text: `固定成本 ¥${fmtNum(cs.fixed)}，吃掉运费的 ${Math.round(cs.fixedOfFeePct * 100)}%——这钱不出发也在烧`,
    });
  }

  if (bh.diffPerTrip !== null && bh.loaded && bh.empty) {
    const diff = bh.diffPerTrip;
    const better = diff >= 0 ? '带货' : '空放';
    items.push({
      weight: Math.abs(diff) / 1000 + 0.5,
      text: `回程${better}更划算：带货 ${bh.loaded.count} 单单均 ${money(bh.loaded.perTrip, true)}，空放 ${bh.empty.count} 单单均 ${money(bh.empty.perTrip, true)}，每单差 ${money(Math.abs(diff))}`,
    });
  }

  if (wait.hours > 0) {
    items.push({
      weight: 0.3 + wait.cost / Math.max(cs.total, 1),
      text: `装卸一共等了 ${fmtNum(wait.hours)} 小时，白烧 ¥${fmtNum(wait.cost)}——能压时间的单要算进报价`,
    });
  }

  if (green > 0) {
    items.push({
      weight: 0.2 + green / Math.max(cs.fee, 1),
      text: `绿通省下 ¥${fmtNum(green)}：饲料/豆粕不免，别把这类单当绿通报`,
    });
  }

  if (cs.total > 0) {
    items.push({
      weight: 0.1,
      text: `油费占成本 ${Math.round((cs.fuel / cs.total) * 100)}%，路费占 ${Math.round((cs.toll / cs.total) * 100)}%——先盯油费，它才是有得省的那项`,
    });
  }

  const minPerKm = opts.minPerKm ?? null;
  if (minPerKm && minPerKm > 0) {
    const below = belowBaseline(books, minPerKm);
    if (below > 0) {
      items.push({
        weight: below / Math.max(books.length, 1) + 0.2,
        text: `${below} 单低于你的底线 ${moneyPerKm(minPerKm)}——这些单接之前该先算一遍`,
      });
    }
  }

  items.sort((a, b) => b.weight - a.weight);
  return { insights: items.slice(0, 3).map(i => i.text) };
}
