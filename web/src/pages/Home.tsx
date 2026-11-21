/**
 * 首页 —— 只回答一个问题：这个月我到底拿到手多少
 *
 * 阶段 3（页面 1）改造：
 *   1. 主视觉只留「本月到手」，40px；货运/生活/环比作为辅助信息，不再抢大数字；
 *   2. 诊断区收进一张「经营诊断」卡（2 条），不再散落在页面上；
 *   3. 去掉「平均每公里」——它和账本的每公里是两个口径（首页原来用城市粗估单程、
 *      账本用账目真实往返里程），统一到账本口径后首页不再展示第二个来源；
 *   4. 不再调用 /api/dashboard（首页只需要车辆信息 + 本月单数，本地就能算准），
 *      减少后端与前端两套口径的分叉。
 *
 * 真实到手 = 货运净收益 − 路上生活支出（住宿/吃饭/烟/药……）。
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { BookEntry, LifeEntry, Vehicle } from '../api/types';
import { money } from '../lib/costModel';
import { filterThisMonth, netOf } from '../lib/booksView';
import { diagnose } from '../lib/analysis';
import { isSameMonth } from '../lib/lifeView';

function dayLabel(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 某个自然月的货运净收益（offset=0 本月，-1 上月） */
function monthNet(list: BookEntry[], offset: number): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1).getTime();
  const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 1).getTime();
  return list.filter(b => b.ts >= start && b.ts < end).reduce((s, b) => s + netOf(b), 0);
}

/** 某个自然月的生活支出（offset=0 本月，-1 上月） */
function monthLife(list: LifeEntry[], offset: number): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1).getTime();
  const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 1).getTime();
  return list.filter(e => e.ts >= start && e.ts < end).reduce((s, e) => s + e.amount, 0);
}

export default function Home() {
  const navigate = useNavigate();
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [books, setBooks] = useState<BookEntry[] | null>(null);
  const [life, setLife] = useState<LifeEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api
      .getVehicle()
      .then(setVehicle)
      .catch(e => setErr((e as Error).message));
    api
      .listBooks()
      .then(list => setBooks([...list].sort((a, b) => b.ts - a.ts)))
      .catch(() => setBooks([]));
    api
      .listLife()
      .then(setLife)
      .catch(() => setLife([]));
  }, []);

  const { thisFreight, thisLife, real, orders, delta, insights } = useMemo(() => {
    const list = books ?? [];
    const mBooks = filterThisMonth(list);
    const freight = mBooks.reduce((s, b) => s + netOf(b), 0);
    const lifeThis = life.filter(e => isSameMonth(e.ts)).reduce((s, e) => s + e.amount, 0);
    const d = books && books.length ? freight - lifeThis - (monthNet(list, -1) - monthLife(life, -1)) : null;

    // 诊断：一条货运结构 + 一条生活开销（有就显示），最多 2 条
    const lines: string[] = [];
    const top = diagnose(mBooks).insights[0];
    if (top) lines.push(top);
    if (freight > 0 && lifeThis > 0) {
      const pct = Math.round((lifeThis / freight) * 100);
      lines.push(`路上生活费 ¥${Math.round(lifeThis)}，占货运净收益 ${pct}%——记账别只记货运`);
    }
    return {
      thisFreight: freight,
      thisLife: lifeThis,
      real: freight - lifeThis,
      orders: mBooks.length,
      delta: d,
      insights: lines.slice(0, 2),
    };
  }, [books, life]);

  return (
    <div className="screen">
      <header className="hd">
        <div className="hd-t">货运雷达</div>
        <div className="hd-s">
          {vehicle ? `${vehicle.truck} · ${vehicle.currentCity}` : err ? '后端没连上' : '读取中…'}
        </div>
      </header>

      <section className="hero">
        <div className="hero-label">本月到手（已扣路上生活费）</div>
        <div className={`hero-num ${real < 0 ? 'neg' : ''}`}>{money(real, true)}</div>
        <div className="hero-sub">
          货运 {money(thisFreight, true)} − 生活 {money(thisLife)}
        </div>
        <div className="hero-sub">
          本月 {orders} 单
          {delta !== null && (
            <span className={delta >= 0 ? 'pos' : 'neg'}>
              {' '}
              · 比上月{delta >= 0 ? '多' : '少'} {money(Math.abs(delta))}
            </span>
          )}
        </div>
      </section>

      {insights.length > 0 && (
        <section className="diag">
          <div className="diag-hd">经营诊断</div>
          <ul className="insights">
            {insights.map((t, i) => (
              <li key={i} className="insight">
                {t}
              </li>
            ))}
          </ul>
        </section>
      )}

      <button className="btn-p btn-lg" onClick={() => navigate('/record')}>
        记一单
      </button>

      <section className="list">
        <div className="list-hd">
          最近 3 单
          <span className="list-n" onClick={() => navigate('/books')} role="button" tabIndex={0}>
            看分析 ›
          </span>
        </div>
        {books === null ? (
          <div className="empty">读取中…</div>
        ) : books.length === 0 ? (
          <div className="empty">还没有记账，点上面的「记一单」开始</div>
        ) : (
          books.slice(0, 3).map(b => {
            const net = netOf(b);
            return (
              <div className="row" key={b.id}>
                <div className="row-l">
                  <div className="row-t">
                    {b.from} → {b.to}
                  </div>
                  <div className="row-s">
                    {dayLabel(b.ts)}
                    {b.km ? ` · ${b.km} km` : ''}
                  </div>
                </div>
                <div className={`row-n ${net < 0 ? 'neg' : 'pos'}`}>{money(net, net !== 0)}</div>
              </div>
            );
          })
        )}
      </section>

      {err && <div className="tip">读取失败：{err}（确认后端已启动）</div>}
    </div>
  );
}
