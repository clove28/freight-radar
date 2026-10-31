/**
 * 前端展示格式化（纯函数）
 *
 * 背景：Dashboard 曾把「比率 → 百分比」的内联公式抄了两遍（完成率、超损率各一次），
 * 改一处漏一处的风险靠人眼守不住。这里锁定 `web/src/utils/format.ts` 的展示契约
 * （只做字符串格式化，不参与任何业务计算），并静态校验页面确实复用了 `fmtPct`。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { fmtMoney, fmtNum, fmtPct, fmtPerKm } from '../web/src/utils/format';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const dashboard = readFileSync(join(rootDir, 'web/src/pages/Dashboard.tsx'), 'utf8');

describe('fmtNum / fmtMoney / fmtPerKm（纯展示）', () => {
  it('保留两位小数并加千分位', () => {
    expect(fmtNum(1234.567)).toBe('1,234.57');
    expect(fmtNum(1234.5)).toBe('1,234.5');
    expect(fmtNum(1234567.891)).toBe('1,234,567.89');
    expect(fmtNum(1000)).toBe('1,000');
    expect(fmtNum(0)).toBe('0');
  });

  it('负数的千分位与四舍五入方向', () => {
    expect(fmtNum(-1234.567)).toBe('-1,234.57');
    // Math.round(-0.5) === -0，String(-0) 是 "0"——展示层不应出现 "-0"
    expect(fmtNum(-0.005)).toBe('0');
  });

  it('999.999 进位后不出现裸 "1000"', () => {
    expect(fmtNum(999.999)).toBe('1,000');
  });

  it('金额与每公里收益只在 fmtNum 外拼符号/单位', () => {
    expect(fmtMoney(1234.5)).toBe('¥1,234.5');
    expect(fmtMoney(-12.34)).toBe('¥-12.34');
    expect(fmtPerKm(3.8333)).toBe('¥3.83/km');
  });
});

describe('fmtPct（比率 → 百分比）', () => {
  it('与旧的 Math.round(ratio * 100) 内联公式逐项等价', () => {
    for (const ratio of [0, 0.004, 0.005, 0.1234, 0.145, 0.5, 0.996, 1, 1.5, -0.05]) {
      expect(fmtPct(ratio)).toBe(`${Math.round(ratio * 100)}%`);
    }
  });

  it('常见边界：0 / 50% / 100% / 超 100% / 负数', () => {
    expect(fmtPct(0)).toBe('0%');
    expect(fmtPct(0.5)).toBe('50%');
    expect(fmtPct(0.996)).toBe('100%');
    expect(fmtPct(1)).toBe('100%');
    expect(fmtPct(1.5)).toBe('150%');
    expect(fmtPct(-0.05)).toBe('-5%');
  });

  it('Dashboard 的完成率/超损率复用 fmtPct，不再内联四舍五入', () => {
    expect(dashboard).toContain('fmtPct(history.completionRate)');
    expect(dashboard).toContain('fmtPct(history.lossOverRate)');
    expect(dashboard).not.toMatch(/Math\.round\(history\.\w+Rate \* 100\)/);
  });
});
