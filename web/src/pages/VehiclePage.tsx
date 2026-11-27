/**
 * 我的车辆 —— 只登记「会影响算账」的字段，两段共 8 项（P-02）
 *
 * 车（4）：车长 / 轴数 / 燃料 / 百公里耗
 * 钱（4）：月供 / 保险 / 保养轮胎 / 年行驶里程
 *
 * 三条规则：
 *   1. 选车长、轴数、燃料时自动带出默认值，司机只改不对的
 *   2. 先填「车」4 项就能记账，「钱」4 项后补
 *   3. 填完能算出「每公里固定成本」—— 这是整个分析的地基，也是司机自己不知道的数
 *
 * 页面只有一个主按钮（保存）。账号、常跑路线、底线偏好收在「更多设置」里。
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { DriverAccount, DriverPrefs, SavedRoute, Vehicle } from '../api/types';
import {
  AXIS_OPTIONS,
  AXIS_TOLL_RATE,
  FUEL_DEFAULTS,
  TRUCK_LENGTHS,
  fixedPerKmFrom,
  fuelLabel,
  money,
  moneyPerKm,
} from '../lib/costModel';
import Icon from '../components/Icon';

const EMPTY_PREFS: DriverPrefs = { minPerKm: null, minNetIncome: null, maxKm: null, preferredStrategy: null };

/** 车长选项：label 同时是车型名（与货源车型字符串包含匹配，别改成"13m"） */
const TRUCK_OPTIONS = [
  { len: 4.2, label: '4.2米厢货' },
  { len: 6.8, label: '6.8米中卡' },
  { len: 9.6, label: '9.6米高栏' },
  { len: 13, label: '13米高栏' },
  { len: 17.5, label: '17.5米平板' },
];

/** 从车型名（"13米高栏"）反推车长，档案里没有 truckLen 时用 */
function lenOfTruck(truck: string): number {
  const m = String(truck || '').match(/(\d+(?:\.\d+)?)\s*米/);
  const n = m ? Number(m[1]) : NaN;
  return (TRUCK_LENGTHS as readonly number[]).includes(n) ? n : 13;
}

function num(s: string): number {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export default function VehiclePage() {
  const navigate = useNavigate();
  const [v, setV] = useState<Vehicle | null>(null);
  const [prefs, setPrefs] = useState<DriverPrefs>(EMPTY_PREFS);
  const [homeDraft, setHomeDraft] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errMsg, setErrMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');

  // 数据管理：清空演示数据（账本 + 生活账）
  const [demoCounts, setDemoCounts] = useState<{ books: number; life: number } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  // 更多设置：账号
  const [token, setToken] = useState<string>(() => localStorage.getItem('fr_token') ?? '');
  const [loggedIn, setLoggedIn] = useState<DriverAccount | null>(null);
  const [drivers, setDrivers] = useState<DriverAccount[]>([]);
  const [currentDriver, setCurrentDriver] = useState<DriverAccount | null>(null);
  const [driverErr, setDriverErr] = useState('');
  const [newDriverName, setNewDriverName] = useState('');
  // 更多设置：常跑路线
  const [rtFrom, setRtFrom] = useState('');
  const [rtTo, setRtTo] = useState('');

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  };

  /** 刷新演示数据条数（账本 + 生活账） */
  const refreshDemoCounts = () => {
    Promise.all([api.listBooks().catch(() => []), api.listLife().catch(() => [])])
      .then(([books, life]) => setDemoCounts({ books: books.length, life: life.length }))
      .catch(() => setDemoCounts(null));
  };

  /** 清空演示数据：后端要求显式 confirm，清了不可撤销 */
  const clearDemoData = async () => {
    setClearing(true);
    try {
      const r = await api.clearDemo();
      flash(`已清空 ${r.removed.books} 条账本、${r.removed.life} 条生活账`);
      setConfirmClear(false);
      refreshDemoCounts();
    } catch (e) {
      flash(`清空失败：${(e as Error).message}`);
    } finally {
      setClearing(false);
    }
  };

  const load = () => {
    setState('loading');
    api
      .getVehicle()
      .then(vehicle => {
        setV(vehicle);
        setHomeDraft(vehicle.homeCities.join('、'));
        setState('ready');
      })
      .catch(e => {
        setErrMsg((e as Error).message);
        setState('error');
      });
    api
      .getPrefs()
      .then(setPrefs)
      .catch(() => setPrefs(EMPTY_PREFS));
    api
      .listDrivers()
      .then(r => {
        setDrivers(r.drivers);
        setCurrentDriver(r.current);
        if (r.error) setDriverErr(r.error);
      })
      .catch(() => setDriverErr('司机账号需 SQLite 模式（PERSIST=sqlite）'));
    refreshDemoCounts();
    if (token) {
      api
        .me(token)
        .then(r => setLoggedIn(r.driver))
        .catch(() => {
          localStorage.removeItem('fr_token');
          setToken('');
          setLoggedIn(null);
        });
    }
  };

  useEffect(load, []);

  const patch = (p: Partial<Vehicle>) => setV(cur => (cur ? { ...cur, ...p } : cur));

  /** 车长：同时把车型名改成对应标签，保证和货源车型能匹配上 */
  const pickLen = (len: number) => {
    const opt = TRUCK_OPTIONS.find(t => t.len === len);
    patch({ truckLen: len, truck: opt ? opt.label : `${len}米` });
  };

  /** 轴数：高速按轴收费，路费系数跟着走 */
  const pickAxis = (axis: number) => {
    const rate = AXIS_TOLL_RATE[axis];
    patch(rate ? { axis, tollPerKm: rate } : { axis });
  };

  /** 燃料：燃料单价与百公里耗带默认值 */
  const pickFuel = (fuelType: keyof typeof FUEL_DEFAULTS) => {
    const d = FUEL_DEFAULTS[fuelType];
    patch({ fuelType, fuelPrice: d.price, fuelPer100km: d.per100 });
  };

  const addRoute = () => {
    if (!v) return;
    const a = rtFrom.trim();
    const b = rtTo.trim();
    if (!a || !b) return;
    const route: SavedRoute = { id: `r${Date.now() % 100000}`, from: a, to: b };
    patch({ routes: [...v.routes, route] });
    setRtFrom('');
    setRtTo('');
  };

  const delRoute = (id: string) => {
    if (!v) return;
    patch({ routes: v.routes.filter(r => r.id !== id) });
  };

  const save = () => {
    if (!v) return;
    setSaving(true);
    Promise.all([
      api.updateVehicle({
        ...v,
        homeCities: homeDraft
          .split(/[、,，]/)
          .map(s => s.trim())
          .filter(Boolean),
      }),
      api.updatePrefs(prefs),
    ])
      .then(([vehicle]) => {
        setV(vehicle);
        setHomeDraft(vehicle.homeCities.join('、'));
        flash('已保存，算账按新档案走');
      })
      .catch(e => flash(`保存失败：${(e as Error).message}`))
      .finally(() => setSaving(false));
  };

  // P7 登录 / 登出（收在更多设置里）
  const doLogout = () => {
    if (token) api.logout(token).catch(() => {});
    localStorage.removeItem('fr_token');
    setToken('');
    setLoggedIn(null);
    flash('已退出登录');
  };

  const createDriver = () => {
    const name = newDriverName.trim();
    if (!name) return;
    api
      .createDriver(name)
      .then(d => {
        setDrivers(prev => [...prev, d]);
        setNewDriverName('');
        flash(`已创建司机「${d.name}」`);
      })
      .catch(e => flash(`创建失败：${(e as Error).message}`));
  };

  const switchDriver = (id: string) => {
    api
      .switchDriver(id)
      .then(d => {
        setCurrentDriver(d);
        flash(`已切换到「${d.name}」`);
        load();
      })
      .catch(e => flash(`切换失败：${(e as Error).message}`));
  };

  if (state === 'loading') return <div className="screen"><div className="empty">正在读取车辆档案…</div></div>;
  if (state === 'error') {
    return (
      <div className="screen">
        <div className="empty">读取失败：{errMsg}</div>
        <button className="btn-p" onClick={load}>重试</button>
      </div>
    );
  }
  if (!v) return null;

  const len = v.truckLen ?? lenOfTruck(v.truck);
  const fuelType = v.fuelType ?? 'diesel';
  const fuel = FUEL_DEFAULTS[fuelType];
  const fixedPerKm = fixedPerKmFrom(v);
  const yearFixed = (v.monthlyPayment ?? 0) * 12 + (v.insurancePerYear ?? 0) + (v.maintPerYear ?? 0);

  return (
    <div className="screen">
      <header className="hd">
        <div className="hd-t">我的车</div>
        <div className="hd-s">{v.plate} · 所有账都按这台车算</div>
      </header>

      {/* 车辆档案卡：有辨识度的信息区（只读展示，值仍来自下方输入） */}
      <section className="veh">
        <div className="veh-top">
          <span className="veh-ico">
            <Icon name="truck" size={24} />
          </span>
          <div>
            <div className="veh-t">{v.truck}</div>
            <div className="veh-s">
              {v.plate} · 当前 {v.currentCity}
            </div>
          </div>
        </div>
        <div className="veh-chips">
          <span className="veh-chip">{len} 米</span>
          <span className="veh-chip">{v.axis ?? 6} 轴</span>
          <span className="veh-chip">{fuelLabel(v.fuelType)}</span>
          <span className="veh-chip">核定 {v.maxLoad} 吨</span>
          {v.homeCities.length > 0 && <span className="veh-chip">常回 {v.homeCities.join('、')}</span>}
        </div>
      </section>

      <section className="grp">
        <div className="grp-hd">
          <span className="ico sm">
            <Icon name="truck" size={16} />
          </span>
          车（4 项）
        </div>

        <div className="field">
          <label>车长</label>
          <select className="inp" value={len} onChange={e => pickLen(Number(e.target.value))}>
            {TRUCK_OPTIONS.map(t => (
              <option key={t.len} value={t.len}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label>轴数</label>
          <div className="seg seg-3">
            {AXIS_OPTIONS.map(a => (
              <button key={a} className={`seg-b ${v.axis === a ? 'on' : ''}`} onClick={() => pickAxis(a)}>
                {a} 轴
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>燃料</label>
          <div className="seg seg-3">
            {(Object.keys(FUEL_DEFAULTS) as Array<keyof typeof FUEL_DEFAULTS>).map(t => (
              <button key={t} className={`seg-b ${fuelType === t ? 'on' : ''}`} onClick={() => pickFuel(t)}>
                {FUEL_DEFAULTS[t].label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>百公里耗</label>
          <div className="inp-row">
            <input
              className="inp num"
              inputMode="decimal"
              value={v.fuelPer100km || ''}
              onChange={e => patch({ fuelPer100km: num(e.target.value) })}
            />
            <span className="unit">{fuel.unit}/100km</span>
          </div>
        </div>
      </section>

      <section className="grp">
        <div className="grp-hd">
          <span className="ico sm">
            <Icon name="wallet" size={16} />
          </span>
          钱（4 项）
        </div>

        <div className="field">
          <label>月供</label>
          <div className="inp-row">
            <input
              className="inp num"
              inputMode="decimal"
              value={v.monthlyPayment ?? ''}
              onChange={e => patch({ monthlyPayment: num(e.target.value) })}
              placeholder="元/月"
            />
            <span className="unit">元/月</span>
          </div>
        </div>

        <div className="field">
          <label>保险</label>
          <div className="inp-row">
            <input
              className="inp num"
              inputMode="decimal"
              value={v.insurancePerYear ?? ''}
              onChange={e => patch({ insurancePerYear: num(e.target.value) })}
              placeholder="元/年"
            />
            <span className="unit">元/年</span>
          </div>
        </div>

        <div className="field">
          <label>保养轮胎</label>
          <div className="inp-row">
            <input
              className="inp num"
              inputMode="decimal"
              value={v.maintPerYear ?? ''}
              onChange={e => patch({ maintPerYear: num(e.target.value) })}
              placeholder="元/年"
            />
            <span className="unit">元/年</span>
          </div>
        </div>

        <div className="field">
          <label>年行驶</label>
          <div className="inp-row">
            <input
              className="inp num"
              inputMode="decimal"
              value={v.annualKm ?? ''}
              onChange={e => patch({ annualKm: num(e.target.value) })}
              placeholder="万公里"
            />
            <span className="unit">万公里</span>
          </div>
        </div>
      </section>

      <section className="fc">
        <div className="fc-label">每公里固定成本 · 怎么算出来的</div>
        <div className="fc-formula">
          <div className="fc-row">
            <span>月供 {money(v.monthlyPayment ?? 0)} × 12</span>
            <b>{money((v.monthlyPayment ?? 0) * 12)}</b>
          </div>
          <div className="fc-row">
            <span>保险（一年）</span>
            <b>{money(v.insurancePerYear ?? 0)}</b>
          </div>
          <div className="fc-row">
            <span>保养 + 轮胎（一年）</span>
            <b>{money(v.maintPerYear ?? 0)}</b>
          </div>
          <div className="fc-row sum">
            <span>一年固定成本</span>
            <b>{money(yearFixed)}</b>
          </div>
          <div className="fc-eq">÷ 一年行驶 {v.annualKm ?? 0} 万公里</div>
        </div>
        <div className="fc-num">{moneyPerKm(fixedPerKm)}</div>
        <div className="fc-sub">
          这钱不出发也在烧：跑 1000 公里，先欠固定成本 {money(fixedPerKm * 1000)}。
        </div>
      </section>

      <button className="btn-p btn-lg" onClick={save} disabled={saving}>
        {saving ? '保存中…' : '保存车辆档案'}
      </button>

      <details className="more">
        <summary>更多设置</summary>

        <div className="list-hd">位置</div>
        <div className="field">
          <label>当前城市</label>
          <input className="inp" value={v.currentCity} onChange={e => patch({ currentCity: e.target.value })} />
        </div>
        <div className="field">
          <label>回程基地</label>
          <input
            className="inp"
            value={homeDraft}
            onChange={e => setHomeDraft(e.target.value)}
            placeholder="顿号分隔，如：临汾、太原"
          />
        </div>

        <div className="list-hd">常跑路线</div>
        {v.routes.length === 0 && <div className="empty">还没有常跑路线</div>}
        {v.routes.map(r => (
          <div className="row" key={r.id}>
            <div className="row-l">
              <div className="row-t">
                {r.from} → {r.to}
              </div>
            </div>
            <button className="row-x" onClick={() => delRoute(r.id)}>
              删
            </button>
          </div>
        ))}
        <div className="two" style={{ marginTop: 8 }}>
          <input className="inp" placeholder="出发城市" value={rtFrom} onChange={e => setRtFrom(e.target.value)} />
          <input className="inp" placeholder="目的城市" value={rtTo} onChange={e => setRtTo(e.target.value)} />
        </div>
        <button className="btn-g" style={{ marginTop: 8 }} onClick={addRoute}>
          加一条常跑路线
        </button>

        <div className="list-hd">我的底线</div>
        <div className="two">
          <input
            className="inp num"
            inputMode="decimal"
            placeholder="每公里最低净收益（元）"
            value={prefs.minPerKm ?? ''}
            onChange={e => setPrefs({ ...prefs, minPerKm: e.target.value === '' ? null : Number(e.target.value) })}
          />
          <input
            className="inp num"
            inputMode="decimal"
            placeholder="单趟最低净收益（元）"
            value={prefs.minNetIncome ?? ''}
            onChange={e => setPrefs({ ...prefs, minNetIncome: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </div>
        <div className="two" style={{ marginTop: 8 }}>
          <input
            className="inp num"
            inputMode="decimal"
            placeholder="最多运距（公里，留空不限）"
            value={prefs.maxKm ?? ''}
            onChange={e => setPrefs({ ...prefs, maxKm: e.target.value === '' ? null : Number(e.target.value) })}
          />
          <button className="btn-g" onClick={() => navigate('/credits')}>
            货主信用
          </button>
        </div>

        <div className="list-hd">账号{currentDriver ? `（当前：${currentDriver.name}）` : ''}</div>
        <div className="row">
          <div className="row-l">
            <div className="row-t">{loggedIn ? `已登录：${loggedIn.name}` : '未登录'}</div>
            <div className="row-s">{loggedIn ? '数据归属该账号' : '登录后账号才带密码保护'}</div>
          </div>
          {loggedIn ? (
            <button className="row-x" onClick={doLogout}>
              退出
            </button>
          ) : (
            <button className="row-x" onClick={() => navigate('/login')}>
              去登录
            </button>
          )}
        </div>
        {driverErr && <div className="tip">{driverErr}</div>}
        {drivers.length > 0 && (
          <div className="chips" style={{ marginTop: 8 }}>
            {drivers.map(d => (
              <button
                key={d.id}
                className={`chip ${currentDriver?.id === d.id ? 'on' : ''}`}
                onClick={() => switchDriver(d.id)}
                disabled={currentDriver?.id === d.id}
              >
                {d.name}
              </button>
            ))}
          </div>
        )}
        <div className="two" style={{ marginTop: 8 }}>
          <input
            className="inp"
            placeholder="新司机姓名（如：二哥）"
            value={newDriverName}
            onChange={e => setNewDriverName(e.target.value)}
          />
          <button className="btn-g" onClick={createDriver}>
            新建司机
          </button>
        </div>
      </details>

      <details className="more">
        <summary>数据管理</summary>

        <div className="list-hd">演示数据</div>
        <div className="tip" style={{ marginTop: 0 }}>
          录真实数据前可以一键清空演示账目；车辆档案、底线偏好、账号、订单与信用都不会动。
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <div className="row-l">
            <div className="row-t">
              账本 {demoCounts ? `${demoCounts.books} 条` : '读取中…'} · 生活账{' '}
              {demoCounts ? `${demoCounts.life} 条` : '读取中…'}
            </div>
            <div className="row-s">只清账本与生活账，清了不可撤销</div>
          </div>
          <button className="row-x" onClick={() => setConfirmClear(c => !c)}>
            {confirmClear ? '取消' : '清空'}
          </button>
        </div>
        {confirmClear && (
          <div className="tip" style={{ color: 'var(--red)' }}>
            确认清空{demoCounts ? `这 ${demoCounts.books + demoCounts.life} 条` : '全部'}演示账目？无法撤销。
            <button className="btn-g" style={{ marginTop: 8 }} disabled={clearing} onClick={clearDemoData}>
              {clearing ? '清空中…' : '确认清空'}
            </button>
          </div>
        )}
      </details>

      {toast && <div className="tip">{toast}</div>}
    </div>
  );
}
