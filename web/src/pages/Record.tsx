/**
 * 记一单 —— 单屏填写，四段分组（阶段 3 · 页面 2）
 *
 * 结构（按任务书）：
 *   行程（起点/终点/单程里程） → 收入（运费/燃料单价/货类/绿通）
 *   → 净收益结果卡（最重要的结果，放中间，不放到页底）
 *   → 回程（空放或带货；带货填回程运费） → 额外成本（装卸等待/其他支出）
 *   → 成本明细（折叠，次级信息）
 *
 * 规则：
 *   1. 保持单屏，不做多步骤向导；
 *   2. 不删任何字段、不改任何计算公式（口径仍是往返 + 固定成本摊销 + 绿通只免去程 + ETC 95 折）；
 *   3. 必填项带 *，缺项时保存条上方明确说缺哪几个；
 *   4. 自动算的永远能看到公式（成本明细里），司机看懂才敢信。
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { Vehicle } from '../api/types';
import {
  CARGO_CLASSES,
  calc,
  ETC_DISCOUNT,
  fuelLabel,
  fuelUnit,
  isGreenByDefault,
  money,
  moneyPerKm,
  paramsFromVehicle,
  r2,
  type BackhaulMode,
  type CargoClass,
} from '../lib/costModel';
import Icon from '../components/Icon';

function num(s: string): number {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export default function Record() {
  const navigate = useNavigate();
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [km, setKm] = useState('');
  const [fee, setFee] = useState('');
  const [cls, setCls] = useState<CargoClass>('饲料');
  const [green, setGreen] = useState(false);
  const [backhaul, setBackhaul] = useState<BackhaulMode>('empty');
  const [backFee, setBackFee] = useState('');
  const [waitHours, setWaitHours] = useState('');
  const [otherCost, setOtherCost] = useState('');
  /** 本次实际加注单价（气价/油价/电价天天变，必须按单记） */
  const [energyPrice, setEnergyPrice] = useState('');
  /** 用户是否动过表单：动过才把缺项标红，避免一进来满屏红 */
  const [touched, setTouched] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  useEffect(() => {
    api
      .getVehicle()
      .then(v => {
        setVehicle(v);
        setEnergyPrice(v?.fuelPrice ? String(v.fuelPrice) : '');
      })
      .catch(() => setVehicle(null));
  }, []);

  /** 选货类时自动预判绿通（司机仍可手动改） */
  const pickClass = (next: CargoClass) => {
    setTouched(true);
    setCls(next);
    setGreen(isGreenByDefault(next));
  };

  const params = paramsFromVehicle(vehicle);
  /** 实际用哪个单价算燃料费：填了就用填的，没填回退档案价 */
  const price = num(energyPrice) > 0 ? num(energyPrice) : params.fuelPrice;
  const result = useMemo(
    () =>
      calc({
        km: num(km),
        fee: num(fee),
        green,
        backhaul,
        backFee: num(backFee),
        waitHours: num(waitHours),
        otherCost: num(otherCost),
        ...params,
        fuelPrice: price,
      }),
    [km, fee, green, backhaul, backFee, waitHours, otherCost, params.fuelPer100km, params.fuelPrice, params.tollPerKm, params.fixedPerKm, price],
  );

  // 必填：起点、终点、单程里程、运费（与保存条件一致）
  const missing: string[] = [];
  if (!from.trim()) missing.push('起点');
  if (!to.trim()) missing.push('终点');
  if (!(num(km) > 0)) missing.push('单程里程');
  if (!(num(fee) > 0)) missing.push('运费');
  const canSave = missing.length === 0 && !saving;
  /** 必填项没填全时不给结论：否则空白单会显示「能接，但薄：每公里只赚 ¥0」 */
  const ready = num(km) > 0 && num(fee) > 0;

  const onSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setSaveErr(null);
    try {
      const greenSave = green ? r2(num(km) * params.tollPerKm * ETC_DISCOUNT) : 0;
      await api.addBook({
        from: from.trim(),
        to: to.trim(),
        fee: result.revenue,
        fuel: result.fuel,
        toll: result.toll,
        other: r2(result.fixed + result.waitCost + num(otherCost)),
        greenSave,
        km: result.roundKm,
        cls,
        // 分析用结构化字段：别只靠 note 字符串，账本的趋势/结构/回程对比都要读这些
        oneWayKm: num(km),
        backhaul,
        backFee: backhaul === 'loaded' ? num(backFee) : undefined,
        waitHours: num(waitHours) || undefined,
        fixedCost: result.fixed,
        fuelType: vehicle?.fuelType,
        energyPrice: price,
        note: `${cls}｜回程${backhaul === 'empty' ? '空放' : '带货'}｜等待${num(waitHours)}h｜固定成本${result.fixed}｜单程${num(km)}km`,
      });
      navigate('/');
    } catch (e) {
      setSaveErr((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="screen record">
      <header className="hd hd-row">
        <button className="hd-back" onClick={() => navigate('/')}>
          ←
        </button>
        <div>
          <div className="hd-t">记一单</div>
          <div className="hd-s">往返口径 · 含固定成本</div>
        </div>
      </header>

      {/* ---------- 一、行程 ---------- */}
      <section className="grp">
        <div className="grp-hd">
          <span className="ico sm">
            <Icon name="route" size={16} />
          </span>
          行程
        </div>
        <div className={`field ${touched && !from.trim() ? 'err' : ''}`}>
          <label>
            起点
            <i className="req">*</i>
          </label>
          <input
            className="inp"
            value={from}
            onChange={e => {
              setTouched(true);
              setFrom(e.target.value);
            }}
            placeholder="成都"
          />
        </div>
        <div className={`field ${touched && !to.trim() ? 'err' : ''}`}>
          <label>
            终点
            <i className="req">*</i>
          </label>
          <input
            className="inp"
            value={to}
            onChange={e => {
              setTouched(true);
              setTo(e.target.value);
            }}
            placeholder="西安"
          />
        </div>
        <div className={`field ${touched && !(num(km) > 0) ? 'err' : ''}`}>
          <label>
            单程里程
            <i className="req">*</i>
          </label>
          <input
            className="inp num"
            inputMode="numeric"
            value={km}
            onChange={e => {
              setTouched(true);
              setKm(e.target.value);
            }}
            placeholder="按导航里程填"
          />
        </div>
      </section>

      {/* ---------- 二、收入 ---------- */}
      <section className="grp">
        <div className="grp-hd">
          <span className="ico sm">
            <Icon name="wallet" size={16} />
          </span>
          收入
        </div>
        <div className={`field ${touched && !(num(fee) > 0) ? 'err' : ''}`}>
          <label>
            运费
            <i className="req">*</i>
          </label>
          <input
            className="inp num"
            inputMode="decimal"
            value={fee}
            onChange={e => {
              setTouched(true);
              setFee(e.target.value);
            }}
            placeholder="元"
          />
        </div>
        <div className="field">
          <label>货类</label>
          <select className="inp" value={cls} onChange={e => pickClass(e.target.value as CargoClass)}>
            {CARGO_CLASSES.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>绿通</label>
          <button className={`toggle ${green ? 'on' : ''}`} onClick={() => setGreen(v => !v)}>
            {green ? '免过路费（去程）' : '正常收费'}
          </button>
        </div>
        {(cls === '饲料' || cls === '粮食') && !green && (
          <div className="tip">饲料 / 豆粕 <b>不在绿通目录</b>，不能免过路费</div>
        )}
      </section>

      {/* ---------- 三、净收益结果（最重要的结果，放中间） ---------- */}
      <section className="net-card">
        <div className="net-label">这趟净收益</div>
        <div className={`net-num ${result.net < 0 ? 'neg' : ''}`}>{money(result.net, true)}</div>
        <div className="net-sub">
          {ready ? `往返 ${result.roundKm} km · 每公里 ${moneyPerKm(result.perKm)}` : '填完起终点、里程、运费就能算'}
        </div>
        <div className={`net-sug ${ready ? result.level : ''}`}>
          {ready ? result.suggestion : '净收益边填边算，不用按计算器'}
        </div>
      </section>

      {/* ---------- 四、回程 ---------- */}
      <section className="grp">
        <div className="grp-hd">
          <span className="ico sm">
            <Icon name="route" size={16} />
          </span>
          回程
        </div>
        <div className="field">
          <label>空放 / 带货</label>
          <div className="seg">
            <button className={`seg-b ${backhaul === 'empty' ? 'on' : ''}`} onClick={() => setBackhaul('empty')}>
              空放
            </button>
            <button className={`seg-b ${backhaul === 'loaded' ? 'on' : ''}`} onClick={() => setBackhaul('loaded')}>
              带货
            </button>
          </div>
        </div>
        {backhaul === 'loaded' && (
          <div className="field">
            <label>回程运费</label>
            <input
              className="inp num"
              inputMode="decimal"
              value={backFee}
              onChange={e => setBackFee(e.target.value)}
              placeholder="元"
            />
          </div>
        )}
      </section>

      {/* ---------- 五、额外成本 ---------- */}
      <section className="grp">
        <div className="grp-hd">
          <span className="ico sm">
            <Icon name="wrench" size={16} />
          </span>
          额外成本
        </div>
        <div className="field">
          <label>{fuelLabel(vehicle?.fuelType)}单价</label>
          <div className="inp-row">
            <input
              className="inp num"
              inputMode="decimal"
              value={energyPrice}
              onChange={e => setEnergyPrice(e.target.value)}
              placeholder="按这次实际加的价填"
            />
            <span className="unit">元/{fuelUnit(vehicle?.fuelType)}</span>
          </div>
        </div>
        <div className="field">
          <label>装卸等待</label>
          <input
            className="inp num"
            inputMode="numeric"
            value={waitHours}
            onChange={e => setWaitHours(e.target.value)}
            placeholder="小时（可不填）"
          />
        </div>
        <div className="field">
          <label>其他支出</label>
          <input
            className="inp num"
            inputMode="decimal"
            value={otherCost}
            onChange={e => setOtherCost(e.target.value)}
            placeholder="罚款 / 停车 / 食宿（可不填）"
          />
        </div>
      </section>

      {/* ---------- 六、成本明细（次级信息，折叠） ---------- */}
      <details className="more">
        <summary>看成本明细（燃料 / 路费 / 固定成本）</summary>
        <div className="calc">
          <div className="calc-row">
            <span>往返燃料费</span>
            <span className="num">
              {money(result.fuel)}{' '}
              <em>
                {result.roundKm}km × {params.fuelPer100km}
                {fuelUnit(vehicle?.fuelType)}/100km × {price}元
              </em>
            </span>
          </div>
          <div className="calc-row">
            <span>去程路费</span>
            <span className="num">
              {money(result.tollGo)} <em>{green ? '绿通免' : `${num(km)}km × ${params.tollPerKm} × ETC 0.95`}</em>
            </span>
          </div>
          <div className="calc-row">
            <span>回程路费</span>
            <span className="num">
              {money(result.tollBack)} <em>{num(km)}km × {params.tollPerKm} × ETC 0.95</em>
            </span>
          </div>
          <div className="calc-row">
            <span>固定成本</span>
            <span className="num">
              {money(result.fixed)} <em>{result.roundKm}km × {params.fixedPerKm.toFixed(2)}元/km</em>
            </span>
          </div>
          {num(waitHours) > 0 && (
            <div className="calc-row">
              <span>等待成本</span>
              <span className="num">
                {money(result.waitCost)} <em>停着车也在烧固定成本</em>
              </span>
            </div>
          )}
          {num(otherCost) > 0 && (
            <div className="calc-row">
              <span>其他支出</span>
              <span className="num">{money(num(otherCost))}</span>
            </div>
          )}
        </div>
      </details>

      {saveErr && <div className="tip">保存失败：{saveErr}</div>}

      <div className="savebar">
        <div className="savebar-l">
          {missing.length > 0 && !saving ? (
            <div className="missing">还差：{missing.join('、')}</div>
          ) : (
            <div className="savebar-t">{ready ? result.suggestion : '填完必填项就能保存'}</div>
          )}
          <div className="savebar-s">
            {ready ? `每公里 ${moneyPerKm(result.perKm)} · 往返 ${result.roundKm} km` : '必填 4 项'}
          </div>
        </div>
        <button className="btn-p save-btn" disabled={!canSave} onClick={onSave}>
          {saving ? '保存中…' : '保存'}
        </button>
      </div>
    </div>
  );
}
