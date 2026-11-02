/**
 * 共享取整工具 roundTo / round2（只做展示 / 序列化，不改变业务公式）
 *
 * 锁三件事：
 *   1. roundTo 与原先散落在 cost / quote / credibility 的内联写法逐位等价；
 *   2. 1 / 2 / 3 位小数与负数、.5 边界的进位方向；
 *   3. round2 就是 roundTo(n, 2)，避免将来两套实现分叉。
 */
import { describe, expect, it } from 'vitest';
import { round2, roundTo } from '../src/core/round.js';

/** 覆盖正负、.5 边界、经典浮点误差值（1.005 / 2.675）与长尾小数 */
const VALUES = [0, 0.4, 0.5, 1.005, 2.675, 12.345, 99.995, 1234.5678, -0.4, -0.5, -1.005, -2.675, -12.345];

describe('roundTo 与历史内联写法逐位等价', () => {
  it('两位小数 === Math.round(n * 100) / 100（成本 / 画像 / 统计）', () => {
    for (const n of VALUES) {
      expect(roundTo(n, 2)).toBe(Math.round(n * 100) / 100);
    }
  });

  it('一位小数 === Math.round(n * 10) / 10（行情区间）', () => {
    for (const n of VALUES) {
      expect(roundTo(n, 1)).toBe(Math.round(n * 10) / 10);
    }
  });

  it('三位小数 === Math.round(n * 1000) / 1000（信息完整度）', () => {
    for (const n of VALUES) {
      expect(roundTo(n, 3)).toBe(Math.round(n * 1000) / 1000);
    }
  });

  it('0 位小数 === Math.round(n)', () => {
    for (const n of VALUES) {
      expect(roundTo(n, 0)).toBe(Math.round(n));
    }
  });
});

describe('roundTo 边界', () => {
  it('位数越多精度越高，且对同一位数幂等', () => {
    expect(roundTo(12.3456, 1)).toBe(12.3);
    expect(roundTo(12.3456, 2)).toBe(12.35);
    expect(roundTo(12.3456, 3)).toBe(12.346);
    for (const digits of [0, 1, 2, 3]) {
      const once = roundTo(12.3456, digits);
      expect(roundTo(once, digits)).toBe(once);
    }
  });

  it('.5 边界沿用 Math.round 方向（向 +∞），负数得 -0 但 === 0', () => {
    expect(roundTo(2.5, 0)).toBe(3);
    expect(roundTo(-2.5, 0)).toBe(-2);
    // Math.round(-0.5) === -0；再除一次仍为 -0。用 Object.is 锁定负零，避免被 0 掩盖。
    expect(Object.is(roundTo(-0.5, 0), -0)).toBe(true);
    expect(roundTo(-0.5, 0) === 0).toBe(true);
  });

  it('NaN / Infinity 保持旧的传播行为（不额外吞掉非有限值）', () => {
    expect(Number.isNaN(roundTo(Number.NaN, 2))).toBe(true);
    expect(roundTo(Number.POSITIVE_INFINITY, 2)).toBe(Number.POSITIVE_INFINITY);
    expect(roundTo(Number.NEGATIVE_INFINITY, 3)).toBe(Number.NEGATIVE_INFINITY);
  });

  it('round2 就是 roundTo(n, 2)，不另立实现', () => {
    for (const n of VALUES) {
      expect(round2(n)).toBe(roundTo(n, 2));
    }
    // 1.005 在二进制里是 1.00499…，旧写法同样进不到 1.01；锁定「不做 toFixed 修正」。
    expect(round2(1.005)).toBe(1);
    expect(round2(-1.005)).toBe(-1);
  });
});
