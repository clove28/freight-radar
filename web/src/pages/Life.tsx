/**
 * 路上生活账（阶段 3 · 页面 4）
 *
 * 结构：录入 → 统计 → 排名 → 明细，四块分开，层与层之间不再混在一起。
 *  ① 录入卡（置顶、独立成卡）：金额 36px → 分类胶囊 → 备注/地点 → 记一笔
 *  ② 统计：今日 / 本月 / 日均 + 本月对账（货运 − 生活 = 到手）
 *  ③ 哪类最花钱
 *  ④ 今天逐笔（可删）
 *
 * 「一句话记账」：语音或手输一句话 → 后端规则解析 → 候选卡片（分类/金额/备注）→
 * 司机确认后逐条入库。规则只做抽取，金额不补算、LLM 不参与。
 */
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { BookEntry, LifeEntry, LifeVoiceCandidate } from '../api/types';
import { LIFE_CATEGORIES } from '../api/types';
import { fmtNum, fmtPct } from '../utils/format';
import { money } from '../lib/costModel';
import { netOf } from '../lib/booksView';
import { filterMonth, filterToday, isSameMonth, summarizeLife } from '../lib/lifeView';
import Icon, { type IconName } from '../components/Icon';

/** 生活分类 → 线性图标（只做视觉） */
function catIcon(c: string): IconName {
  switch (c) {
    case '住宿':
      return 'bed';
    case '餐饮':
      return 'food';
    case '买菜做饭':
      return 'basket';
    case '水果零食':
      return 'fruit';
    case '烟':
      return 'smoke';
    case '药':
      return 'pill';
    case '通讯':
      return 'phone';
    case '洗车停车':
      return 'parking';
    case '维修':
      return 'repair';
    case '罚款':
      return 'fine';
    default:
      return 'other';
  }
}

function timeLabel(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

/** Web Speech API 的最小类型（DOM lib 未带 SpeechRecognition） */
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results?: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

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

  // ---------- 一句话/语音记账 ----------
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceText, setVoiceText] = useState('');
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceErr, setVoiceErr] = useState('');
  const [listening, setListening] = useState(false);
  const [cands, setCands] = useState<LifeVoiceCandidate[] | null>(null);
  const [savingVoice, setSavingVoice] = useState(false);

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
  const maxCat = Math.max(...summary.byCategory.map(c => c.amount), 1);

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

  const startListening = () => {
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceErr('这个浏览器不支持语音识别，直接在下面打字也一样');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'zh-CN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = e => {
        const said = e.results?.[0]?.[0]?.transcript ?? '';
        if (said) setVoiceText(prev => (prev ? `${prev}，${said}` : said));
        setListening(false);
      };
      rec.onerror = () => {
        setListening(false);
        setVoiceErr('没听清，再试一次或直接打字');
      };
      rec.onend = () => setListening(false);
      setVoiceErr('');
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceErr('语音启动失败，直接打字也行');
    }
  };

  const parseVoice = async () => {
    const text = voiceText.trim();
    if (!text) return;
    setVoiceBusy(true);
    setVoiceErr('');
    try {
      const r = await api.parseLife(text);
      setCands(r.items);
      if (r.items.length === 0) {
        setVoiceErr('没听出金额，换个说法试试，例如「住店八十、吃饭二十」');
      } else if (r.unparsed.length > 0) {
        setVoiceErr(`有 ${r.unparsed.length} 段没听出金额：${r.unparsed.join('；')}`);
      }
    } catch (e) {
      setCands(null);
      setVoiceErr(`解析失败：${(e as Error).message}`);
    } finally {
      setVoiceBusy(false);
    }
  };

  const patchCand = (index: number, patch: Partial<LifeVoiceCandidate>) => {
    setCands(prev => (prev ? prev.map((c, i) => (i === index ? { ...c, ...patch } : c)) : prev));
  };

  const saveVoice = async () => {
    const list = (cands ?? []).filter(c => c.amount > 0);
    if (list.length === 0) return;
    setSavingVoice(true);
    try {
      for (const c of list) {
        await api.addLife({
          ts: Date.now() - c.dayOffset * 86_400_000,
          category: c.category,
          amount: Math.round(c.amount * 100) / 100,
          note: c.note?.trim() || undefined,
          place: place.trim() || undefined,
          voiceText: c.raw || voiceText.trim(),
        });
      }
      flash(`记上了 ${list.length} 笔`);
      setCands(null);
      setVoiceText('');
      setVoiceOpen(false);
      load();
    } catch (e) {
      flash(`保存失败：${(e as Error).message}`);
    } finally {
      setSavingVoice(false);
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
        <div className="quick-hd">
          <span className="ico sm">
            <Icon name="wallet" size={16} />
          </span>
          记一笔
        </div>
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
        <div className="cgrid">
          {LIFE_CATEGORIES.map(c => (
            <button key={c} className={`citem ${category === c ? 'on' : ''}`} onClick={() => setCategory(c)}>
              <Icon name={catIcon(c)} size={20} />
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
        <button
          className="btn-g"
          style={{ marginTop: 8 }}
          onClick={() => {
            setVoiceOpen(v => !v);
            setVoiceErr('');
          }}
        >
          {voiceOpen ? '收起一句话记账' : '🎤 一句话记账（说一句，自动拆几笔）'}
        </button>
        {voiceOpen && (
          <div className="voice">
            <textarea
              className="inp voice-ta"
              rows={3}
              placeholder="例：今天住店八十、买药三十五"
              value={voiceText}
              onChange={e => setVoiceText(e.target.value)}
            />
            <div className="voice-row">
              <button className="btn-g" onClick={startListening} disabled={listening}>
                {listening ? '听着…' : '🎤 说话'}
              </button>
              <button
                className="btn-g"
                onClick={() => {
                  setVoiceText('今天住店八十、买药三十五');
                  setVoiceErr('');
                }}
              >
                示例
              </button>
              <button className="btn-p" onClick={parseVoice} disabled={!voiceText.trim() || voiceBusy}>
                {voiceBusy ? '解析中…' : '解析'}
              </button>
            </div>
            {voiceErr && <div className="voice-tip">{voiceErr}</div>}
            {cands && cands.length > 0 && (
              <div className="voice-list">
                <div className="voice-hint">核对一下，不对就改；金额只从你说的话里抽取，不补算。</div>
                {cands.map((c, i) => (
                  <div className="vrow" key={`${c.raw}-${i}`}>
                    <select
                      className="vsel"
                      value={c.category}
                      onChange={e => patchCand(i, { category: e.target.value })}
                    >
                      {LIFE_CATEGORIES.map(cat => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <input
                      className="vamount"
                      inputMode="decimal"
                      value={String(c.amount)}
                      onChange={e => patchCand(i, { amount: Number(e.target.value) || 0 })}
                    />
                    <input
                      className="vnote"
                      placeholder={c.dayOffset === -1 ? '备注（昨天）' : c.dayOffset === -2 ? '备注（前天）' : '备注'}
                      value={c.note ?? ''}
                      onChange={e => patchCand(i, { note: e.target.value })}
                    />
                  </div>
                ))}
                <button className="btn-p" style={{ marginTop: 8 }} disabled={savingVoice} onClick={saveVoice}>
                  {savingVoice ? '保存中…' : `全部记上 · ${cands.length} 笔`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ---------- ② 统计 ---------- */}
      <section className="panel">
        <div className="panel-hd">
          <div className="panel-t">
            <span className="ico sm">
              <Icon name="gauge" size={16} />
            </span>
            统计
          </div>
          <span className="panel-n">本月 {month.length} 笔</span>
        </div>
        <div className="facts" style={{ marginTop: 0 }}>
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
        <div className="flow">
          <div className="flow-box">
            <div className="flow-l">本月货运净收益</div>
            <div className={`flow-v ${monthFreight < 0 ? 'neg' : ''}`}>{money(monthFreight, true)}</div>
          </div>
          <div className="flow-box hl">
            <div className="flow-l">本月到手</div>
            <div className={`flow-v ${monthFreight - monthLife < 0 ? 'neg' : ''}`}>
              {money(monthFreight - monthLife, true)}
            </div>
          </div>
        </div>
        {monthFreight > 0 && (
          <div className="ratio-bar">
            <span
              className="ratio-seg b"
              style={{ width: `${Math.max(1, (monthLife / monthFreight) * 100)}%` }}
            />
            <span
              className="ratio-seg c"
              style={{ width: `${Math.max(1, ((monthFreight - monthLife) / monthFreight) * 100)}%` }}
            />
          </div>
        )}
        <div style={{ marginTop: 10, fontSize: 12, color: 'var(--ink-3)' }}>
          货运 − 生活 = 到手；生活支出本月 {money(monthLife)}
        </div>
      </section>

      {/* ---------- ③ 哪类最花钱 ---------- */}
      <section className="panel">
        <div className="panel-hd">
          <div className="panel-t">
            <span className="ico sm gray">
              <Icon name="list" size={16} />
            </span>
            哪类最花钱
          </div>
          <span className="panel-n">共 {summary.count} 笔</span>
        </div>
        {summary.byCategory.length === 0 ? (
          <div className="empty">还没有生活费记录</div>
        ) : (
          summary.byCategory.map(c => (
            <div className="cbar" key={c.category}>
              <span className="ico sm gray">
                <Icon name={catIcon(c.category)} size={15} />
              </span>
              <div className="cbar-main">
                <div className="cbar-nm">
                  {c.category}{' '}
                  <small style={{ color: 'var(--ink-3)', fontWeight: 400 }}>
                    {c.count} 笔 · 占 {fmtPct(c.pct)}
                  </small>
                </div>
                <div className="cbar-track">
                  <span className="cbar-fill" style={{ width: `${Math.max(2, (c.amount / maxCat) * 100)}%` }} />
                </div>
              </div>
              <span className="cbar-v">{money(c.amount)}</span>
            </div>
          ))
        )}
      </section>

      {/* ---------- ④ 今天逐笔 ---------- */}
      <section className="panel">
        <div className="panel-hd">
          <div className="panel-t">
            <span className="ico sm gray">
              <Icon name="clock" size={16} />
            </span>
            今天
          </div>
          <span className="panel-n">本月 ¥{fmtNum(monthLife)}</span>
        </div>
        {life === null ? (
          <div className="empty">读取中…</div>
        ) : today.length === 0 ? (
          <div className="empty">今天还没记账</div>
        ) : (
          today.map(e => (
            <div className="row" key={e.id}>
              <span className="ico sm gray">
                <Icon name={catIcon(e.category)} size={15} />
              </span>
              <div className="row-l" style={{ marginLeft: 10 }}>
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
        说一句「今天住店八十、买药三十五」，规则会拆成候选，你确认后逐条记上；金额只由代码抽取，LLM 不参与。
      </div>

      {err && <div className="tip">读取失败：{err}（确认后端已启动）</div>}
      {toast && <div className="tip">{toast}</div>}
    </div>
  );
}
