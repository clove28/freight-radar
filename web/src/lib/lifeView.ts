/**
 * 路上生活账视图（纯函数）
 *
 * 货运单记「挣多少」，这里记「路上花多少」。
 * 真实到手 = 货运净收益 − 生活支出 —— 这才是司机月底能拿到手的钱。
 */
import type { BookEntry, LifeEntry } from '../api/types';
import { r2 } from './costModel';
import { netOf } from './booksView';

export function isSameDay(ts: number, now = new Date()): boolean {
  const d = new Date(ts);
  return (
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  );
}

export function isSameMonth(ts: number, now = new Date()): boolean {
  const d = new Date(ts);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

export function filterToday(entries: LifeEntry[], now = new Date()): LifeEntry[] {
  return entries.filter(e => isSameDay(e.ts, now));
}

export function filterMonth(entries: LifeEntry[], now = new Date()): LifeEntry[] {
  return entries.filter(e => isSameMonth(e.ts, now));
}

export interface CategorySum {
  category: string;
  amount: number;
  count: number;
  /** 占该范围生活支出的比例 */
  pct: number;
}

export interface LifeSummary {
  total: number;
  count: number;
  /** 分类汇总，按金额从高到低 */
  byCategory: CategorySum[];
  /** 今日合计 */
  today: number;
  todayCount: number;
  /** 本月合计 */
  month: number;
  monthCount: number;
  /** 有记账的天数（去重） */
  days: number;
  /** 日均生活开销 = total / days */
  dailyAvg: number;
}

export function summarizeLife(entries: LifeEntry[], now = new Date()): LifeSummary {
  const map = new Map<string, { amount: number; count: number }>();
  const daySet = new Set<string>();
  let total = 0;
  let today = 0;
  let todayCount = 0;
  let month = 0;
  let monthCount = 0;
  for (const e of entries) {
    total += e.amount;
    const cur = map.get(e.category) ?? { amount: 0, count: 0 };
    cur.amount += e.amount;
    cur.count += 1;
    map.set(e.category, cur);
    const d = new Date(e.ts);
    daySet.add(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
    if (isSameDay(e.ts, now)) {
      today += e.amount;
      todayCount += 1;
    }
    if (isSameMonth(e.ts, now)) {
      month += e.amount;
      monthCount += 1;
    }
  }
  const byCategory = [...map.entries()]
    .map(([category, v]) => ({
      category,
      amount: r2(v.amount),
      count: v.count,
      pct: total > 0 ? v.amount / total : 0,
    }))
    .sort((a, b) => b.amount - a.amount);
  const days = daySet.size;
  return {
    total: r2(total),
    count: entries.length,
    byCategory,
    today: r2(today),
    todayCount,
    month: r2(month),
    monthCount,
    days,
    dailyAvg: days > 0 ? r2(total / days) : 0,
  };
}

/** 真实盈亏：货运净收益 − 生活支出 */
export interface RealProfit {
  /** 货运净收益（运费 − 油/气/电 − 路费 − 其他） */
  freight: number;
  /** 生活支出（住宿/吃饭/烟/药……） */
  life: number;
  /** 真实到手 */
  real: number;
  /** 生活支出占货运净收益的比例（货运为负时不显示） */
  lifeOfFreight: number;
  /** 每公里生活支出（用同范围货运里程摊） */
  perKmLife: number;
  /** 以生活账覆盖范围内的日均 */
  dailyLife: number;
}

export function realProfit(books: BookEntry[], life: LifeEntry[]): RealProfit {
  let freight = 0;
  let km = 0;
  for (const b of books) {
    freight += netOf(b);
    km += typeof b.km === 'number' && Number.isFinite(b.km) ? b.km : 0;
  }
  const lifeSum = life.reduce((s, e) => s + e.amount, 0);
  const days = new Set(life.map(e => new Date(e.ts).toDateString())).size;
  return {
    freight: r2(freight),
    life: r2(lifeSum),
    real: r2(freight - lifeSum),
    lifeOfFreight: freight > 0 ? lifeSum / freight : 0,
    perKmLife: km > 0 ? r2(lifeSum / km) : 0,
    dailyLife: days > 0 ? r2(lifeSum / days) : 0,
  };
}
