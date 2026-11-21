/**
 * 首页 —— 司机经营仪表盘（P2.1 视觉升级）
 *
 * 视觉结构：
 *   主视觉卡（白卡 + 左橙条 + 44px 到手数字 + 环比胶囊）
 *   → 三条仪表（固定成本/运费、生活/货运、每公里）
 *   → 经营诊断（带线性图标的分析模块）
 *   → 主按钮
 *   → 最近 3 单（路线行 + 日期）
 *
 * 业务逻辑与统计口径不变：真实到手 = 货运净收益 − 路上生活支出。
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { BookEntry, LifeEntry, Vehicle } from '../api/types';
import { money, moneyPerKm } from '../lib/costModel';
import { filterThisMonth, netOf } from '../lib/booksView';
import { costStructure, diagnose } from '../lib/analysis';
import { isSameMonth } from '../lib/lifeView';
import { fmtPct } from '../utils/format';
import Icon from '../components/Icon';

function dayLabel(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function monthNet(list: BookEntry[], offset: number): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1).getTime();
  const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 1).getTime();
  return list.filter(b => b.ts >= start && b.ts < end).reduce((s, b) => s + netOf(b), 0);
}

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

  const { thisFreight, thisLife, real, orders, delta, insights, cs, perKm } = useMemo(() => {
    const list = books ?? [];
    const mBooks = filterThisMonth(list);
    const freight = mBooks.reduce((s, b) => s + netOf(b), 0);
    const lifeThis = life.filter(e => isSameMonth(e.ts)).reduce((s, e) => s + e.amount, 0);
    const d = books && books.length ? freight - lifeThis - (monthNet(list, -1) - monthLife(life, -1)) : null;
    const structure = costStructure(mBooks);
    const kmSum = mBooks.reduce((s, b) => s + (b.km ?? 0), 0);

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
      cs: structure,
      perKm: kmSum > 0 ? freight / kmSum : 0,
    };
  }, [books, life]);

  const fixedPct = cs.fee > 0 ? Math.min(1, cs.fixedOfFeePct) : 0;
  const lifePct = thisFreight > 0 ? Math.min(1, thisLife / thisFreight) : 0;

  return (
    <div className="screen">
      <header className="hd">
        <div className="hd-t">货运雷达</div>
        <div className="hd-s">
          {vehicle ? `${vehicle.truck} · ${vehicle.currentCity}` : err ? '后端没连上' : '读取中…'}
        </div>
      </header>

      {/* ---------- 主视觉卡 ---------- */}
      <section className="hero-card">
        <div className="hero-label">本月到手（已扣路上生活费）</div>
        <div className={`hero-num ${real < 0 ? 'neg' : ''}`}>{money(real, true)}</div>
        <div className="hero-sub">
          货运 {money(thisFreight, true)} − 生活 {money(thisLife)}
        </div>
        <div className="hero-sub" style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>本月 {orders} 单</span>
          {delta !== null && (
            <span className={`delta ${delta >= 0 ? 'up' : 'down'}`}>
              <Icon name={delta >= 0 ? 'up' : 'down'} size={13} />
              比上月{money(Math.abs(delta))}
            </span>
          )}
        </div>

        <div className="kpi">
          <div>
            <div className="kpi-row">
              <span>固定成本 / 运费</span>
              <b>{cs.fee > 0 ? fmtPct(fixedPct) : '—'}</b>
            </div>
            <div className="ktrack">
              <span className="kfill" style={{ width: `${Math.max(2, fixedPct * 100)}%` }} />
            </div>
          </div>
          <div>
            <div className="kpi-row">
              <span>生活 / 货运</span>
              <b>{thisFreight > 0 ? fmtPct(lifePct) : '—'}</b>
            </div>
            <div className="ktrack">
              <span className="kfill gray" style={{ width: `${Math.max(2, lifePct * 100)}%` }} />
            </div>
          </div>
          <div className="kpi-row">
            <span>每公里净收益</span>
            <b>{perKm !== 0 ? moneyPerKm(perKm) : '—'}</b>
          </div>
        </div>
      </section>

      {/* ---------- 经营诊断 ---------- */}
      {insights.length > 0 && (
        <section className="panel">
          <div className="panel-hd">
            <div className="panel-t">
              <span className="ico sm">
                <Icon name="bulb" size={16} />
              </span>
              经营诊断
            </div>
            <span className="panel-n">本月</span>
          </div>
          <ul className="insights" style={{ marginTop: 0 }}>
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

      {/* ---------- 最近 3 单 ---------- */}
      <section className="panel">
        <div className="panel-hd">
          <div className="panel-t">
            <span className="ico sm gray">
              <Icon name="route" size={16} />
            </span>
            最近 3 单
          </div>
          <span className="panel-n" onClick={() => navigate('/books')} role="button" tabIndex={0}>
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
                  <div className="rline">
                    <span className="dot-s" />
                    <span className="ln" />
                    <span className="dot-s" />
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
