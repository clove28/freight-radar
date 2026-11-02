/**
 * 货运雷达 · 数值取整工具（纯函数，只做展示/序列化，不参与业务公式推导）
 *
 * 背景：成本金额（2 位）、行情区间（1 位）、信息完整度（3 位）原先各自内联
 * `Math.round(n * 10^k) / 10^k`，其中 `round2` 在 cost / history / stats 三处重复定义。
 * 收敛到本文件后，**因子、四舍五入方向、除法顺序都与旧写法逐位一致**。
 *
 * 不要改成 `Number(n.toFixed(digits))`：浮点中间值相同，但负数与 .5 边界
 * 的进位方向依赖 `Math.round` 的定义（向 +∞），换实现会改变既有结果。
 */

/** 四舍五入到指定小数位（`digits` 为整数；内部因子 10^digits 与旧内联写法相同） */
export function roundTo(n: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

/** 金额 / 每公里保留两位小数（成本、历史画像、统计共用） */
export function round2(n: number): number {
  return roundTo(n, 2);
}
