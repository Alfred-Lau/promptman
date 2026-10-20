/**
 * 网关成本金额格式化。
 * - null/undefined → "—"（单价未知）
 * - 0 → "$0.00"
 * - < $0.01 → 保留 4 位小数（避免微小成本被 2 位四舍五入成 $0.00 观感失真）
 * - 其余 → 2 位小数
 */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—"
  if (value === 0) return "$0.00"
  if (value < 0.01) return `$${value.toFixed(4)}`
  return `$${value.toFixed(2)}`
}