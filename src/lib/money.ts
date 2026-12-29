// Money crosses the network as integer fen. Never round user input or use floating-point multiplication.
export const maxFen = 99999999
export const paymentLabels = {
  pending: '待付款',
  cancelled_pending: '报名已关闭',
  reported: '已转账，待核实',
  reported_exit: '退出中，待核实',
  paid: '已确认收款',
  refund_requested: '待退款',
  refunded: '已退款',
}

export function parseFen(value: string): number | null {
  const parts = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!parts) return null
  const fen = Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0'))
  return fen <= maxFen ? fen : null
}

export function formatYuan(fen: number): string {
  const fraction = fen % 100
  return String(Math.trunc(fen / 100)) + (fraction ? '.' + String(fraction).padStart(2, '0') : '')
}

export function priceLabel(fen: number | null): string {
  return fen === null ? '面议' : fen === 0 ? '免费' : '¥' + formatYuan(fen)
}
