/**
 * 生活账「一句话 / 语音」规则解析（确定性，纯函数）
 *
 * 输入：司机说或打的一句中文，例如「今天住店八十、买药三十五」
 * 输出：候选条目（分类 + 金额 + 备注 + 日期偏移），由前端确认后再逐条
 *       调 `POST /api/life` 入库（一条一条落库，结构不改）。
 *
 * 红线（与 AGENTS.md 一致）：
 *  - 只做「自然语言 → 结构化抽取」，**不补算、不猜金额、不联网**；
 *  - 抽不到的片段进 `unparsed`，让司机自己补，而不是硬填一个数；
 *  - 分类只允许落到 LIFE_CATEGORIES（与前端同一份清单）。
 *
 * 为什么规则优先：金额是钱。规则可测、可解释、离线可用；LLM 只适合做
 * 「兜底的结构化」，不适合算钱。这里先把规则这条主路铺好。
 */

/** 与 `web/src/api/types.ts` 的 `LIFE_CATEGORIES` 保持一致（11 类） */
export const LIFE_CATEGORIES = [
  '住宿',
  '餐饮',
  '买菜做饭',
  '水果零食',
  '烟',
  '药',
  '通讯',
  '洗车停车',
  '维修',
  '罚款',
  '其他',
] as const;

export type LifeCategory = (typeof LIFE_CATEGORIES)[number];

export interface LifeVoiceCandidate {
  category: string;
  /** 金额（元，正数，两位小数内） */
  amount: number;
  /** 备注：地点 / 买了什么 */
  note?: string;
  /** 命中的原始片段（可写入 LifeEntry.voiceText 留档） */
  raw: string;
  /** 1 = 分类+金额都命中；0.6 = 只有金额，先归「其他」 */
  confidence: number;
  /** 0 = 今天，-1 = 昨天，-2 = 前天 */
  dayOffset: number;
}

export interface LifeVoiceParseResult {
  /** 归一化后的原文 */
  text: string;
  items: LifeVoiceCandidate[];
  /** 没解析出金额的片段（让用户补，不硬填） */
  unparsed: string[];
}

/** 分类关键词：越具体的放前面，命中即止（顺序有意义，测试会锁） */
const CATEGORY_WORDS: ReadonlyArray<{ category: string; words: readonly string[] }> = [
  { category: '住宿', words: ['住店', '住宿', '宾馆', '旅馆', '招待所', '酒店', '过夜', '房费', '住一晚'] },
  { category: '买菜做饭', words: ['买菜', '菜市场', '食材', '做饭', '菜钱', '米面油'] },
  {
    category: '水果零食',
    words: ['水果', '零食', '苹果', '香蕉', '西瓜', '橘子', '瓜子', '饮料', '矿泉水', '泡面', '火腿肠', '面包'],
  },
  {
    category: '餐饮',
    words: ['吃饭', '早饭', '午饭', '晚饭', '夜宵', '宵夜', '餐费', '饭钱', '盒饭', '面条', '饺子', '食堂', '早点', '早餐', '午餐', '晚餐', '烧烤', '火锅'],
  },
  { category: '烟', words: ['买烟', '香烟', '烟钱', '烟'] },
  { category: '药', words: ['买药', '药店', '药钱', '感冒药', '消炎药', '药'] },
  { category: '通讯', words: ['话费', '流量', '充话费', '电话费', '网费'] },
  { category: '洗车停车', words: ['洗车', '停车费', '停车', '打气', '补气'] },
  { category: '维修', words: ['修车', '维修', '保养', '补胎', '换胎', '机油', '尿素', '配件', '零件'] },
  { category: '罚款', words: ['罚款', '违章', '罚钱', '扣分', '罚了'] },
];

const CN_DIGIT: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const CN_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

/** 中文数字 → 阿拉伯数字；支持「三百五 = 350」「一千二 = 1200」「一百零五 = 105」 */
export function parseCnNumber(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);

  let total = 0;
  let section = 0;
  let num = 0;
  let lastUnit = 0;
  /** 末尾数字是否紧跟「零」（一百零五 = 105，不是 150） */
  let tailAfterZero = false;
  let prevWasZero = false;

  for (const ch of s) {
    if (ch in CN_DIGIT) {
      num = CN_DIGIT[ch]!;
      tailAfterZero = prevWasZero && num > 0;
      prevWasZero = num === 0;
    } else if (ch in CN_UNIT) {
      const u = CN_UNIT[ch]!;
      if (u === 10000) {
        section = (section + num) * u;
        total += section;
        section = 0;
      } else {
        section += (num === 0 ? 1 : num) * u;
      }
      num = 0;
      lastUnit = u;
      tailAfterZero = false;
      prevWasZero = false;
    } else {
      return null;
    }
  }

  // 口语尾巴：三百五 = 350、一千二 = 1200、一万二 = 12000；
  // 「一百零五」有「零」不算口语尾巴，仍是 105。
  if (lastUnit > 0 && num > 0 && !tailAfterZero) {
    const lastChar = s[s.length - 1] ?? '';
    if (lastChar in CN_DIGIT) num *= lastUnit / 10;
  }

  const value = total + section + num;
  return Number.isFinite(value) ? value : null;
}

/** 归一化：全角数字/标点 → 半角；连接词统一成顿号 */
function normalize(text: string): string {
  return text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．]/g, '.')
    .replace(/还有|另外|然后|以及/g, '、')
    .replace(/[，,；;。！!？?\n\r\t]+/g, '、')
    .replace(/、{2,}/g, '、')
    .trim();
}

/** 从文本里找一个分类（按 CATEGORY_WORDS 顺序，命中即止） */
function findCategory(text: string): { category: string; word: string } | null {
  for (const { category, words } of CATEGORY_WORDS) {
    for (const word of words) {
      if (text.includes(word)) return { category, word };
    }
  }
  return null;
}

/** 「今天 / 昨天 / 前天」→ 偏移天数；没有就返回 null（沿用上一段的日期） */
function findDayOffset(text: string): number | null {
  if (/前天|前日/.test(text)) return -2;
  if (/昨天|昨日/.test(text)) return -1;
  if (/今天|今日|刚才|刚刚/.test(text)) return 0;
  return null;
}

interface RawAmount {
  value: number;
  start: number;
  end: number;
  raw: string;
}

/** 金额单位之后不该出现的词（避免把「11 月 22 日」「8 吨」当金额） */
const AFTER_AMOUNT_BLOCK = /^(?:月|号|日|年|点|时|分|秒|公里|千米|km|KM|升|斤|吨|个|岁|天|次|度|℃|折|%)/;

/** 抽取一段文本里的所有金额（中文数字 + 阿拉伯数字，带/不带单位） */
export function extractAmounts(text: string): RawAmount[] {
  const out: RawAmount[] = [];
  const CN = '零〇一二两三四五六七八九十百千万';
  const re = new RegExp(
    `(?<cnw>[${CN}]+)\\s*(?:元|块钱|块)(?:(?<cnj>[${CN}])\\s*(?:毛|角)?)?` +
      `|(?<arw>\\d+(?:\\.\\d+)?)\\s*(?:元|块钱|块)(?:(?<arj>[0-9${CN}])\\s*(?:毛|角)?)?` +
      `|(?<arm>[0-9${CN}])\\s*(?:毛|角)` +
      `|(?<cn>[${CN}]+)` +
      `|(?<ar>\\d+(?:\\.\\d+)?)`,
    'g',
  );

  for (const m of text.matchAll(re)) {
    const groups = m.groups ?? {};
    const start = m.index ?? 0;
    const raw = m[0];
    let value: number | null = null;

    if (groups.cnw) {
      value = parseCnNumber(groups.cnw);
      if (value !== null && groups.cnj) value += parseCnNumber(groups.cnj)! / 10;
    } else if (groups.arw) {
      const base = Number(groups.arw);
      value = Number.isFinite(base) ? base : null;
      if (value !== null && groups.arj) {
        const jiao = /^\d$/.test(groups.arj) ? Number(groups.arj) : CN_DIGIT[groups.arj];
        if (jiao !== undefined) value += jiao / 10;
      }
    } else if (groups.arm) {
      const jiao = /^\d$/.test(groups.arm) ? Number(groups.arm) : CN_DIGIT[groups.arm];
      value = jiao === undefined ? null : jiao / 10;
    } else if (groups.cn) {
      // 裸中文数字：单字（一/两/三…）多半是量词，不当金额
      if (groups.cn.length === 1 && !/[十百千万]/.test(groups.cn)) continue;
      // 「十二点」「三十天」「两百公里」是时间/量词，不是钱
      const after = text.slice(start + raw.length).replace(/^\s+/, '');
      if (AFTER_AMOUNT_BLOCK.test(after)) continue;
      value = parseCnNumber(groups.cn);
    } else if (groups.ar) {
      const after = text.slice(start + raw.length).replace(/^\s+/, '');
      if (AFTER_AMOUNT_BLOCK.test(after)) continue;
      // 「2026 年」这类已在上面拦截；年份裸数字再拦一次
      if (/^\d{4}$/.test(groups.ar) && after.startsWith('年')) continue;
      const n = Number(groups.ar);
      value = Number.isFinite(n) ? n : null;
    }

    if (value === null || !(value > 0) || value > 1_000_000) continue;
    // 防重叠：同一起点已被前一个匹配占用
    if (out.some((a) => start >= a.start && start < a.end)) continue;
    out.push({ value: Math.round(value * 100) / 100, start, end: start + raw.length, raw });
  }

  return out.sort((a, b) => a.start - b.start);
}

/** 去掉日期/语气/连接词，留下可读备注 */
function cleanNote(text: string): string {
  return text
    .replace(/今天|今日|昨天|昨日|前天|前日|刚才|刚刚/g, '')
    .replace(/花了|用了|一共|总共|大概|差不多|一共花了/g, '')
    .replace(/^[了的地得\s]+|[了的地得\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/** 解析一句话 → 候选条目 */
export function parseLifeVoice(input: string, _now: number = Date.now()): LifeVoiceParseResult {
  const text = normalize(input ?? '');
  if (!text) return { text: '', items: [], unparsed: [] };

  const segments = text.split(/[、]+/).map((s) => s.trim()).filter(Boolean);
  const items: LifeVoiceCandidate[] = [];
  const unparsed: string[] = [];
  let carryOffset = 0;

  for (const seg of segments) {
    const day = findDayOffset(seg);
    if (day !== null) carryOffset = day;
    const offset = day ?? carryOffset;

    const amounts = extractAmounts(seg);
    if (amounts.length === 0) {
      // 没金额：如果前面已有条目，就当它是那条的备注（例如「住店八十，在临沂服务区」）
      if (items.length > 0) {
        const tail = cleanNote(seg);
        const last = items[items.length - 1]!;
        if (tail) last.note = cleanNote(last.note ? `${last.note} ${tail}` : tail);
      } else {
        unparsed.push(seg);
      }
      continue;
    }

    let prevEnd = 0;
    for (let i = 0; i < amounts.length; i++) {
      const amt = amounts[i]!;
      const isLast = i === amounts.length - 1;
      const before = seg.slice(prevEnd, amt.start);
      const after = isLast ? seg.slice(amt.end) : '';

      const hit = findCategory(before) ?? findCategory(seg);
      const category = hit?.category ?? '其他';

      let note = cleanNote(before);
      if (hit) note = cleanNote(note.split(hit.word).join(' '));
      const tail = cleanNote(after);
      if (tail) note = cleanNote(note ? `${note} ${tail}` : tail);

      const rawClause = `${before}${amt.raw}`.trim() || seg.trim();
      items.push({
        category,
        amount: amt.value,
        note: note || undefined,
        raw: rawClause,
        confidence: hit ? 1 : 0.6,
        dayOffset: offset,
      });
      prevEnd = amt.end;
    }

    if (items.length >= 20) break;
  }

  return { text, items, unparsed };
}
