/**
 * 路上生活账（阶段 3 · 页面 4）
 *
 * 结构：录入 → 统计 → 排名 → 明细，四块分开，层与层之间不再混在一起。
 *  ① 录入卡（置顶、独立成卡）：金额 36px → 分类胶囊 → 备注/地点 → 记一笔
 *  ② 统计：今日 / 本月 / 日均 + 本月对账（货运 − 生活 = 到手）
 *  ③ 哪类最花钱
 *  ④ 今天逐笔（可删）
 *
 * 「语音记账」只占一个明确标注「下一版」的占位按钮，不假装已实现。
 * 分类清单、金额校验、到手口径全部保持原样。
 */
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { BookEntry, LifeEntry } from '../api/types';
import { LIFE_CATEGORIES } from '../api/types';
import { fmtNum, fmtPct } from '../utils/format';
import { money } from '../lib/costModel';
import { netOf } from '../lib/booksView';
import { filterMonth, filterToday, isSameMonth, summarizeLife } from '../lib/lifeView';

function timeLabel(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export default function Life() {
  const [life, setLife] = useState<LifeEntry[] | null>(null);
  const [books, setBooks] = useState<BookEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string>('餐饮');
  const [note, setNote] = useState('');
  const [place, setPlace] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  };

  const load = () => {
    setErr(null);
    api
      .listLife()
      .then(list => setLife([...list].sort((a, b) => b.ts - a.ts)))
      .catch(e => {
        setLife([]);
        setErr((e as Error).message);
      });
    api
      .listBooks()
      .then(setBooks)
      .catch(() => setBooks([]));
    api
      .getVehicle()
      .then(v => setPlace(prev => prev || v.currentCity || ''))
      .catch(() => {});
  };

  useEffect(load, []);

  const summary = useMemo(() => summarizeLife(life ?? []), [life]);
  const today = useMemo(() => filterToday(life ?? []), [life]);
  const month = useMemo(() => filterMonth(life ?? []), [life]);
  const monthLife = useMemo(() => month.reduce((s, e) => s + e.amount, 0), [month]);
  /** 本月货运净收益：用来对出「本月到手」 */
  const monthFreight = useMemo(
    () => (books ?? []).filter(b => isSameMonth(b.ts)).reduce((s, b) => s + netOf(b), 0),
    [books],
  );

  const canSave = Number(amount) > 0 && category !== '' && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await api.addLife({
        ts: Date.now(),
        category,
        amount: Math.round(Number(amount) * 100) / 100,
        note: note.trim() || undefined,
        place: place.trim() || undefined,
      });
      setAmount('');
      setNote('');
      flash('记上了');
      load();
    } catch (e) {
      flash(`保存失败：${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const del = async (id: string) => {
    try {
      await api.deleteLife(id);
      load();
    } catch (e) {
      flash(`删除失败：${(e as Error).message}`);
    }
  };

  return (
    <div className="screen">
      <header className="hd">
        <div className="hd-t">生活账</div>
        <div className="hd-s">
          今天花了 {money(summary.today)}
          {summary.todayCount > 0 ? ` · ${summary.todayCount} 笔` : ''}
        </div>
      </header>

      {/* ---------- ① 录入 ---------- */}
      <section className="quick">
        <div className="quick-hd">记一笔</div>
        <div className="quick-amount">
          <span className="quick-yen">¥</span>
          <input
            className="quick-inp"
            inputMode="decimal"
            placeholder="0"
            value={amount}
            onChange={e => setAmount(e.target.value)}
          />
        </div>
        <div className="cats">
          {LIFE_CATEGORIES.map(c => (
            <button key={c} className={`cat ${category === c ? 'on' : ''}`} onClick={() => setCategory(c)}>
              {c}
            </button>
          ))}
        </div>
        <input
          className="inp"
          placeholder="备注：买了什么（可不填）"
          value={note}
          onChange={e => setNote(e.target.value)}
        />
        <div className="inp-row" style={{ marginTop: 8 }}>
          <span className="unit">地点</span>
          <input
            className="inp"
            placeholder="城市 / 服务区"
            value={place}
            onChange={e => setPlace(e.target.value)}
          />
        </div>
        <button className="btn-p" style={{ marginTop: 12 }} disabled={!canSave} onClick={save}>
          {saving ? '保存中…' : `记一笔 · ${category}`}
        </button>
        <button className="btn-g" style={{ marginTop: 8 }} disabled>
          语音记账 · 下一版
        </button>
      </section>

      {/* ---------- ② 统计 ---------- */}
      <section className="grp">
        <div className="grp-hd">统计</div>
        <div className="facts">
          <div className="fact">
            <div className="fact-l">今日</div>
            <div className="fact-v">{money(summary.today)}</div>
          </div>
          <div className="fact">
            <div className="fact-l">本月</div>
            <div className="fact-v">{money(summary.month)}</div>
          </div>
          <div className="fact">
            <div className="fact-l">日均</div>
            <div className="fact-v">{money(summary.dailyAvg)}</div>
          </div>
        </div>
        <div className="profit" style={{ marginTop: 12 }}>
          <div className="profit-row">
            <span>本月货运净收益</span>
            <b className={monthFreight < 0 ? 'neg' : ''}>{money(monthFreight, true)}</b>
          </div>
          <div className="profit-row">
            <span>本月生活支出</span>
            <b className="neg">−{money(monthLife)}</b>
          </div>
          <div className="profit-row total">
            <span>本月到手</span>
            <b className={monthFreight - monthLife < 0 ? 'neg' : 'pos'}>{money(monthFreight - monthLife, true)}</b>
          </div>
        </div>
      </section>

      {/* ---------- ③ 哪类最花钱 ---------- */}
      <section className="ana">
        <div className="list-hd">
          哪类最花钱<span className="list-n">共 {summary.count} 笔</span>
        </div>
        {summary.byCategory.length === 0 ? (
          <div className="empty">还没有生活费记录</div>
        ) : (
          summary.byCategory.map(c => (
            <div className="row" key={c.category}>
              <div className="row-l">
                <div className="row-t">{c.category}</div>
                <div className="row-s">
                  {c.count} 笔 · 占 {fmtPct(c.pct)}
                </div>
              </div>
              <div className="row-n">{money(c.amount)}</div>
            </div>
          ))
        )}
      </section>

      {/* ---------- ④ 今天逐笔 ---------- */}
      <section className="ana">
        <div className="list-hd">
          今天<span className="list-n">本月 ¥{fmtNum(monthLife)}</span>
        </div>
        {life === null ? (
          <div className="empty">读取中…</div>
        ) : today.length === 0 ? (
          <div className="empty">今天还没记账</div>
        ) : (
          today.map(e => (
            <div className="row" key={e.id}>
              <div className="row-l">
                <div className="row-t">
                  {e.category}
                  {e.note ? ` · ${e.note}` : ''}
                </div>
                <div className="row-s">
                  {timeLabel(e.ts)}
                  {e.place ? ` · ${e.place}` : ''}
                </div>
              </div>
              <div className="row-r">
                <div className="row-n">{money(e.amount)}</div>
                <button className="row-x" onClick={() => del(e.id)} aria-label="删除">
                  删
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <div className="tip">
        下一步：说一句「今天住店八十、买药三十五」，自动拆成两笔记上（语音录入）。数据层已经按一条一条存好，接语音不用改结构。
      </div>

      {err && <div className="tip">读取失败：{err}（确认后端已启动）</div>}
      {toast && <div className="tip">{toast}</div>}
    </div>
  );
}
