/**
 * 账本 —— 分层改造（阶段 3 · 页面 3）
 *
 * 原问题：9 个区块堆在一页，单页 2400–3000px，汇总/分析/明细混在一起。
 * 现在的三层：
 *   ① 经营总览：货运净收益 + 真实盈亏（货运 − 生活 = 到手）+ 3 个关键指标 + 一句话结论
 *   ② 经营分析：7 个折叠区块（钱花在哪默认展开，其余收起），分析能力一个不删
 *   ③ 经营明细：默认最近 5 条，可「查看全部」
 *
 * 口径保护：
 *   - 所有聚合仍由 lib/booksView + lib/analysis + lib/lifeView 计算，本页只负责展示与折叠；
 *   - 顶部明确写「本月账目 / 全部账目」，趋势固定近 6 个月并标注不受筛选影响；
 *   - 不改任何计算公式，不改筛选语义。
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { BookEntry, DriverPrefs, LifeEntry } from '../api/types';
import { fuelLabel, money, moneyPerKm } from '../lib/costModel';
import { clsOf, dayLabel, filterByClass, filterThisMonth, netOf, summarize } from '../lib/booksView';
import {
  backhaulCompare,
  costStructure,
  diagnose,
  greenTotal,
  monthTrend,
  routeRanks,
  waitTotal,
} from '../lib/analysis';
import { filterMonth, realProfit } from '../lib/lifeView';
import { fmtNum, fmtPct } from '../utils/format';
import Icon, { type IconName } from '../components/Icon';

/** 货类 → 线性图标（只做视觉，不参与判断） */
function clsIcon(cls: string): IconName {
  if (cls === '绿通果蔬') return 'leaf';
  if (cls === '饲料' || cls === '粮食') return 'basket';
  if (cls === '建材') return 'truck';
  if (cls === '家电') return 'phone';
  if (cls === '化工') return 'wrench';
  return 'other';
}

type Scope = 'month' | 'all';

/** 明细默认显示条数 */
const RECENT = 5;

export default function Books() {
  const navigate = useNavigate();
  const [books, setBooks] = useState<BookEntry[] | null>(null);
  const [life, setLife] = useState<LifeEntry[]>([]);
  const [prefs, setPrefs] = useState<DriverPrefs | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('all');
  const [cls, setCls] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [toast, setToast] = useState('');

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  };

  const load = () => {
    setErr(null);
    api
      .listBooks()
      .then(list => setBooks([...list].sort((a, b) => b.ts - a.ts)))
      .catch(e => {
        setBooks([]);
        setErr((e as Error).message);
      });
  };

  useEffect(() => {
    load();
    api.getPrefs().then(setPrefs).catch(() => setPrefs(null));
    api
      .listLife()
      .then(setLife)
      .catch(() => setLife([]));
  }, []);

  /** 先按时间范围筛，再按货类筛 */
  const scoped = useMemo(() => {
    if (!books) return [];
    return scope === 'month' ? filterThisMonth(books) : books;
  }, [books, scope]);

  const summary = useMemo(() => summarize(scoped), [scoped]);
  const rows = useMemo(() => filterByClass(scoped, cls), [scoped, cls]);

  /** 各块分析：都用同一份「当前范围」的账目，口径不会互相打架 */
  const analysis = useMemo(() => {
    const minPerKm = prefs?.minPerKm ?? null;
    return {
      cs: costStructure(scoped),
      diag: diagnose(scoped, { minPerKm }),
      routes: routeRanks(scoped),
      backhaul: backhaulCompare(scoped),
      wait: waitTotal(scoped),
      green: greenTotal(scoped),
    };
  }, [scoped, prefs]);

  /** 趋势固定看近 6 个月（不受「本月/全部」影响，否则只有一根柱子） */
  const trend = useMemo(() => monthTrend(books ?? []), [books]);

  // 筛某个货类时，总览数字跟着这个货类走
  const shown = useMemo(
    () => (cls === null ? summary : summarize(filterByClass(scoped, cls))),
    [summary, scoped, cls],
  );

  const del = async (id: string) => {
    if (!window.confirm('删掉这一单？删了就没了')) return;
    try {
      await api.deleteBook(id);
      flash('已删除');
      load();
    } catch (e) {
      flash(`删除失败：${(e as Error).message}`);
    }
  };

  const { cs, diag, routes, backhaul, wait, green } = analysis;
  const trendMax = Math.max(...trend.map(t => Math.abs(t.net)), 1);
  const maxClsAbs = Math.max(...summary.classes.map(c => Math.abs(c.net)), 1);

  /** 真实盈亏：货运净收益 − 生活支出（生活账按同一时间范围取） */
  const lifeScoped = useMemo(() => (scope === 'month' ? filterMonth(life) : life), [life, scope]);
  const rp = useMemo(() => realProfit(scoped, lifeScoped), [scoped, lifeScoped]);

  /** 分燃料看每公里燃料成本（气车/电车/油车不能混着比，先折成元/公里） */
  const fuelStats = useMemo(() => {
    const map = new Map<string, { fuelType: string; count: number; cost: number; km: number; priceSum: number; priceN: number }>();
    for (const b of scoped) {
      const km = b.km ?? 0;
      if (!b.fuelType || km <= 0) continue;
      const cur = map.get(b.fuelType) ?? {
        fuelType: b.fuelType,
        count: 0,
        cost: 0,
        km: 0,
        priceSum: 0,
        priceN: 0,
      };
      cur.count += 1;
      cur.cost += b.fuel;
      cur.km += km;
      if (b.energyPrice) {
        cur.priceSum += b.energyPrice;
        cur.priceN += 1;
      }
      map.set(b.fuelType, cur);
    }
    return [...map.values()]
      .map(s => ({
        ...s,
        perKm: s.km > 0 ? s.cost / s.km : 0,
        avgPrice: s.priceN > 0 ? s.priceSum / s.priceN : null,
      }))
      .sort((a, b) => b.count - a.count);
  }, [scoped]);

  const costSegs = [
    { key: 'fuel', label: '燃料', value: cs.fuel, pct: cs.fuelPct },
    { key: 'toll', label: '路费', value: cs.toll, pct: cs.tollPct },
    { key: 'fixed', label: '固定成本', value: cs.fixed, pct: cs.fixedPct },
    { key: 'wait', label: '等待', value: cs.wait, pct: cs.waitPct },
    { key: 'misc', label: '杂项', value: cs.misc, pct: cs.miscPct },
  ].filter(s => s.value > 0);

  const visibleRows = showAll ? rows : rows.slice(0, RECENT);

  return (
    <div className="screen">
      <header className="hd hd-row">
        <div>
          <div className="hd-t">账本</div>
          <div className="hd-s">
            {scope === 'month' ? '本月账目' : '全部账目'} · {summary.count} 单
          </div>
        </div>
        <div className="scope">
          <button className={`scope-b ${scope === 'month' ? 'on' : ''}`} onClick={() => setScope('month')}>
            本月
          </button>
          <button className={`scope-b ${scope === 'all' ? 'on' : ''}`} onClick={() => setScope('all')}>
            全部
          </button>
        </div>
      </header>

      {/* ---------- ① 经营总览 ---------- */}
      <section className="panel" style={{ marginTop: 12 }}>
        <div className="panel-hd">
          <div className="panel-t">
            <span className="ico sm">
              <Icon name="gauge" size={16} />
            </span>
            {cls === null ? '经营总览' : `${cls} 总览`}
          </div>
          <span className="panel-n">
            {scope === 'month' ? '本月' : '全部'} · {shown.count} 单
          </span>
        </div>

        <div className="hero-label">货运净收益</div>
        <div className={`hero-num ${shown.net < 0 ? 'neg' : ''}`}>{money(shown.net, true)}</div>
        <div className="hero-sub">
          {shown.count} 单
          {shown.km > 0 ? ` · ${shown.km} km` : ' · 里程未填'}
          {shown.km > 0 ? ` · 每公里 ${moneyPerKm(shown.perKm)}` : ''}
        </div>

        <div className="flow">
          <div className="flow-box">
            <div className="flow-l">路上生活</div>
            <div className="flow-v neg">−{money(rp.life)}</div>
          </div>
          <div className="flow-box hl">
            <div className="flow-l">真实到手</div>
            <div className={`flow-v ${rp.real < 0 ? 'neg' : ''}`}>{money(rp.real, true)}</div>
          </div>
        </div>
        {rp.freight > 0 && (
          <>
            <div className="ratio-bar">
              <span
                className="ratio-seg b"
                style={{ width: `${Math.max(1, (rp.life / rp.freight) * 100)}%` }}
                title={`生活 ${money(rp.life)}`}
              />
              <span
                className="ratio-seg c"
                style={{ width: `${Math.max(1, (rp.real / rp.freight) * 100)}%` }}
                title={`到手 ${money(rp.real)}`}
              />
            </div>
            <div className="hero-sub" style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6 }}>
              货运净收益里，{(rp.lifeOfFreight * 100).toFixed(0)}% 花在路上生活，其余是到手
            </div>
          </>
        )}
      </section>

      <div className="facts">
        <div className="fact">
          <div className="fact-l">固定成本 / 运费</div>
          <div className="fact-v">{cs.fee > 0 ? fmtPct(cs.fixedOfFeePct) : '—'}</div>
        </div>
        <div className="fact">
          <div className="fact-l">日均生活</div>
          <div className="fact-v">{money(rp.dailyLife)}</div>
        </div>
        <div className="fact">
          <div className="fact-l">每公里净收益</div>
          <div className="fact-v">{shown.km > 0 ? moneyPerKm(shown.perKm) : '—'}</div>
        </div>
      </div>

      {summary.conclusion && <div className="conclusion">{summary.conclusion}</div>}

      {/* 货类筛选：放在总览下方，数字跟着筛选走 */}
      {summary.classes.length > 0 && (
        <div className="chips">
          <button className={`chip ${cls === null ? 'on' : ''}`} onClick={() => setCls(null)}>
            全部货类
          </button>
          {summary.classes.map(c => (
            <button
              key={c.cls}
              className={`chip ${cls === c.cls ? 'on' : ''}`}
              onClick={() => setCls(cls === c.cls ? null : c.cls)}
            >
              {c.cls} <b>{c.count}</b>
            </button>
          ))}
        </div>
      )}

      {/* ---------- ② 经营分析（折叠） ---------- */}
      <div className="fold-hd">经营分析</div>

      {cs.total > 0 && (
        <details className="fold" open>
          <summary>
            <span className="ico sm gray">
              <Icon name="wrench" size={15} />
            </span>
            钱花在哪
            <span className="fold-n">
              成本 {money(cs.total)} / 运费 {money(cs.fee)}
            </span>
          </summary>
          <div className="fold-bd">
            <div className="bar">
              {costSegs.map(s => (
                <span
                  key={s.key}
                  className={`bar-seg seg-${s.key}`}
                  style={{ width: `${Math.max(2, s.pct * 100)}%` }}
                  title={`${s.label} ${money(s.value)}`}
                />
              ))}
            </div>
            <div className="legend">
              {costSegs.map(s => (
                <div className="legend-row" key={s.key}>
                  <span className={`dot seg-${s.key}`} />
                  <span className="legend-l">{s.label}</span>
                  <span className="legend-v">{money(s.value)}</span>
                  <span className="legend-p">{fmtPct(s.pct)}</span>
                </div>
              ))}
            </div>
          </div>
        </details>
      )}

      {fuelStats.length > 0 && (
        <details className="fold">
          <summary>
            <span className="ico sm gray">
              <Icon name="fuel" size={15} />
            </span>
            燃料
            <span className="fold-n">折成元/公里才比得了</span>
          </summary>
          <div className="fold-bd">
            {fuelStats.map(f => (
              <div className="row" key={f.fuelType}>
                <div className="row-l">
                  <div className="row-t">{fuelLabel(f.fuelType)}</div>
                  <div className="row-s">
                    {f.count} 单{f.avgPrice !== null ? ` · 均价 ${fmtNum(f.avgPrice)} 元` : ''}
                  </div>
                </div>
                <div className="row-n">{moneyPerKm(f.perKm)}</div>
              </div>
            ))}
          </div>
        </details>
      )}

      <details className="fold">
        <summary>
          <span className="ico sm gray">
            <Icon name="calendar" size={15} />
          </span>
          近 6 个月
          <span className="fold-n">不受上方筛选影响</span>
        </summary>
        <div className="fold-bd">
          <div className="trend">
            {trend.map(t => {
              const h = t.count === 0 ? 0 : Math.max(3, (Math.abs(t.net) / trendMax) * 84);
              return (
                <div className="tcol" key={t.key}>
                  <div className="tval">{t.count === 0 ? '' : fmtNum(t.net)}</div>
                  <div className="tbar-wrap">
                    <div
                      className={`tbar ${t.net < 0 ? 'neg' : t.key === trend[trend.length - 1]?.key ? 'cur' : ''}`}
                      style={{ height: `${h}px` }}
                    />
                  </div>
                  <div className="tlabel">{t.label}</div>
                </div>
              );
            })}
          </div>
        </div>
      </details>

      {summary.classes.length > 0 && (
        <details className="fold">
          <summary>
            <span className="ico sm gray">
              <Icon name="list" size={15} />
            </span>
            按货类排名
            <span className="fold-n">点一行可筛选</span>
          </summary>
          <div className="fold-bd">
            {summary.classes.map(c => {
              const w = Math.max(2, (Math.abs(c.net) / maxClsAbs) * 100);
              return (
                <button
                  key={c.cls}
                  className={`cbar ${cls === c.cls ? 'on' : ''}`}
                  onClick={() => setCls(cls === c.cls ? null : c.cls)}
                >
                  <span className="ico sm gray">
                    <Icon name={clsIcon(c.cls)} size={15} />
                  </span>
                  <div className="cbar-main">
                    <div className="cbar-nm">
                      {c.cls}{' '}
                      <small style={{ color: 'var(--ink-3)', fontWeight: 400 }}>
                        {c.count} 单 · 单均 {money(c.avgNet, true)}
                      </small>
                    </div>
                    <div className="cbar-track">
                      <span className="cbar-fill" style={{ width: `${w}%` }} />
                    </div>
                  </div>
                  <span className={`cbar-v ${c.net < 0 ? 'neg' : 'pos'}`}>{money(c.net, true)}</span>
                </button>
              );
            })}
          </div>
        </details>
      )}

      <details className="fold">
        <summary>
          <span className="ico sm gray">
            <Icon name="route" size={15} />
          </span>
          回程带货值不值
          <span className="fold-n">{backhaul.known} 单认得出回程</span>
        </summary>
        <div className="fold-bd">
          <div className="cmp">
            <div className={`cmp-col ${backhaul.loaded ? '' : 'off'}`}>
              <div className="cmp-l">带货</div>
              <div className="cmp-v">{backhaul.loaded ? money(backhaul.loaded.perTrip, true) : '—'}</div>
              <div className="cmp-s">
                {backhaul.loaded ? `${backhaul.loaded.count} 单 · 单均净利` : '还没有带货的单'}
              </div>
            </div>
            <div className={`cmp-col ${backhaul.empty ? '' : 'off'}`}>
              <div className="cmp-l">空放</div>
              <div className="cmp-v">{backhaul.empty ? money(backhaul.empty.perTrip, true) : '—'}</div>
              <div className="cmp-s">
                {backhaul.empty ? `${backhaul.empty.count} 单 · 单均净利` : '还没有空放的单'}
              </div>
            </div>
          </div>
          {backhaul.diffPerTrip !== null && (
            <div className="cmp-note">
              每单差 {money(Math.abs(backhaul.diffPerTrip))}：
              {backhaul.diffPerTrip >= 0 ? '带货更划算，回程能配就配' : '带货反而更差，别为了凑回程倒贴'}
            </div>
          )}
          <div className="facts">
            <div className="fact">
              <div className="fact-l">等待白烧</div>
              <div className="fact-v">
                {wait.hours > 0 ? `${fmtNum(wait.hours)} 小时 · ${money(wait.cost)}` : '没记等待'}
              </div>
            </div>
            <div className="fact">
              <div className="fact-l">绿通省下</div>
              <div className="fact-v">{green > 0 ? money(green) : '没有绿通单'}</div>
            </div>
            <div className="fact">
              <div className="fact-l">每公里生活</div>
              <div className="fact-v">{moneyPerKm(rp.perKmLife)}</div>
            </div>
          </div>
        </div>
      </details>

      {routes.length > 0 && (
        <details className="fold">
          <summary>
            <span className="ico sm gray">
              <Icon name="route" size={15} />
            </span>
            跑哪条线更赚
            <span className="fold-n">{routes.length} 条线</span>
          </summary>
          <div className="fold-bd">
            {routes.slice(0, 5).map(r => (
              <div className="row" key={r.route}>
                <div className="row-l">
                  <div className="row-t">{r.route}</div>
                  <div className="rline">
                    <span className="dot-s" />
                    <span className="ln" />
                    <span className="dot-s" />
                  </div>
                  <div className="row-s">
                    {r.count} 单 · 单均 {money(r.perTrip, true)}
                    {r.km > 0 ? ` · 每公里 ${moneyPerKm(r.net / r.km)}` : ''}
                  </div>
                </div>
                <div className={`row-n ${r.net < 0 ? 'neg' : 'pos'}`}>{money(r.net, true)}</div>
              </div>
            ))}
          </div>
        </details>
      )}

      {diag.insights.length > 0 && (
        <details className="fold">
          <summary>
            <span className="ico sm gray">
              <Icon name="bulb" size={15} />
            </span>
            经营诊断
            <span className="fold-n">{diag.insights.length} 条</span>
          </summary>
          <div className="fold-bd">
            <ul className="insights">
              {diag.insights.map((t, i) => (
                <li key={i} className="insight">
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}

      {/* ---------- ③ 经营明细 ---------- */}
      <div className="fold-hd">经营明细</div>
      <section className="ana">
        <div className="list-hd">
          最近账目<span className="list-n">{rows.length} 单</span>
        </div>
        {books === null ? (
          <div className="empty">读取中…</div>
        ) : rows.length === 0 ? (
          <div className="empty">这一屏还没有账目</div>
        ) : (
          <>
            {visibleRows.map(b => {
              const net = netOf(b);
              return (
                <div className="row" key={b.id}>
                  <div className="row-l">
                    <div className="row-t">
                      {b.from} → {b.to}
                    </div>
                    <div className="row-s">
                      {dayLabel(b.ts)} · {clsOf(b)}
                      {b.km ? ` · ${b.km} km` : ''}
                    </div>
                  </div>
                  <div className="row-r">
                    <div className={`row-n ${net < 0 ? 'neg' : 'pos'}`}>{money(net, net !== 0)}</div>
                    <button className="row-x" onClick={() => del(b.id)} aria-label="删除这一单">
                      删
                    </button>
                  </div>
                </div>
              );
            })}
            {rows.length > RECENT && (
              <button className="btn-g" style={{ marginTop: 10 }} onClick={() => setShowAll(v => !v)}>
                {showAll ? '收起，只看最近 5 条' : `查看全部 ${rows.length} 条`}
              </button>
            )}
          </>
        )}
      </section>

      <button className="btn-p btn-lg" onClick={() => navigate('/record')}>
        记一单
      </button>

      <div className="links">
        <button onClick={() => window.print()}>打印 / 存 PDF</button>
        <span>·</span>
        <button onClick={() => api.exportBooksHtml()}>导出报表</button>
        <span>·</span>
        <button onClick={() => api.exportBooksCsv()}>导出 CSV</button>
      </div>

      {err && <div className="tip">读取失败：{err}（确认后端已启动）</div>}
      {toast && <div className="tip">{toast}</div>}
    </div>
  );
}
