/**
 * 账本视图（纯函数）
 *
 * 账本要回答两个问题（P-01 / P-03）：
 *   1. 这个月/这段跑了哪些货类，每个货类多少单、净赚多少
 *   2. 哪个货类在赚钱、哪个在拉分（一句话结论）
 *
 * 这里只做「聚合与文案」，不重算任何一条账目的金额：
 * 单票净收益 = 运费 − 油费 − 路费 − 其他（记一单时已算好并落库，
 * 其中「其他」含固定成本与等待成本）。
 */
import type { BookEntry } from '../api/types';
import { CARGO_CLASSES, money, r2 } from './costModel';

/** 没有货类信息的旧账目归到这里 */
export const UNCLASSIFIED = '未分类';

/** 一条账目的净收益（元） */
export function netOf(b: BookEntry): number {
  return b.fee - b.fuel - b.toll - b.other;
}

/**
 * 取货类：优先用落库的 cls；
 * 旧数据（P-03 之前）把货类写在 note 首段，形如「饲料｜回程空放｜等待4h」。
 */
export function clsOf(b: BookEntry): string {
  const known = CARGO_CLASSES as readonly string[];
  if (b.cls && known.indexOf(b.cls) >= 0) return b.cls;
  const head = String(b.note || '').split('｜')[0].trim();
  if (head && known.indexOf(head) >= 0) return head;
  return UNCLASSIFIED;
}

/** 一个货类的汇总 */
export interface ClassSum {
  cls: string;
  count: number;
  net: number;
  /** 该货类所有账目里填了里程的那部分（往返公里） */
  km: number;
  /** 单均净收益 */
  avgNet: number;
}

/** 按货类汇总；净收益从高到低，未分类垫底 */
export function sumByClass(books: BookEntry[]): ClassSum[] {
  const map = new Map<string, ClassSum>();
  for (const b of books) {
    const cls = clsOf(b);
    const cur = map.get(cls) ?? { cls, count: 0, net: 0, km: 0, avgNet: 0 };
    cur.count += 1;
    cur.net += netOf(b);
    cur.km += b.km ?? 0;
    map.set(cls, cur);
  }
  const list = [...map.values()].map(s => ({
    cls: s.cls,
    count: s.count,
    net: r2(s.net),
    km: r2(s.km),
    avgNet: s.count ? r2(s.net / s.count) : 0,
  }));
  list.sort((a, b) => {
    if (a.cls === UNCLASSIFIED) return 1;
    if (b.cls === UNCLASSIFIED) return -1;
    return b.net - a.net;
  });
  return list;
}

/** 一句话结论：谁在赚钱、谁在拉分 */
export function conclusionOf(list: ClassSum[]): string {
  if (!list.length) return '';
  const named = list.filter(s => s.cls !== UNCLASSIFIED);
  const pool = named.length ? named : list;
  const best = pool[0];
  const worst = pool[pool.length - 1];
  if (!best) return '';
  if (best === worst) {
    return `${best.cls} ${best.count} 单，净 ${money(best.net, true)}`;
  }
  const tail = worst.net < 0
    ? `；${worst.cls} 在倒贴 ${money(Math.abs(worst.net))}，建议少接`
    : `；${worst.cls} 最拉分`;
  return `最赚钱：${best.cls} ${money(best.net, true)}${tail}`;
}

/** 账本整体汇总（当前筛选范围内） */
export interface BooksSummary {
  count: number;
  net: number;
  km: number;
  /** 每公里净收益，没填里程时为 0 */
  perKm: number;
  classes: ClassSum[];
  conclusion: string;
}

export function summarize(books: BookEntry[]): BooksSummary {
  let net = 0;
  let km = 0;
  for (const b of books) {
    net += netOf(b);
    km += b.km ?? 0;
  }
  const classes = sumByClass(books);
  return {
    count: books.length,
    net: r2(net),
    km: r2(km),
    perKm: km > 0 ? r2(net / km) : 0,
    classes,
    conclusion: conclusionOf(classes),
  };
}

/** 按货类筛选；cls 为 null 表示全部 */
export function filterByClass(books: BookEntry[], cls: string | null): BookEntry[] {
  return cls === null ? books : books.filter(b => clsOf(b) === cls);
}

/** 只保留本月账目（按账目时间戳） */
export function filterThisMonth(books: BookEntry[], now = new Date()): BookEntry[] {
  const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  return books.filter(b => b.ts >= start);
}

/** 账目时间显示：11/20 */
export function dayLabel(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
