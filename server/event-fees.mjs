import { randomUUID } from 'node:crypto'
import { check, text } from './input.mjs'
import { maxFen, priceLabel } from '../src/lib/money.ts'

export const releasedTitleFallback = '已释放名额的活动'

// Extensions keep the existing entries and attendees layouts compatible with existing databases.
// No transfer is initiated here. Only a host can attest that money was actually received or returned.
export const feeSchema = `
  CREATE TABLE IF NOT EXISTS event_fees (
    entryId TEXT PRIMARY KEY REFERENCES entries ON DELETE CASCADE,
    feeFen INTEGER NOT NULL CHECK(typeof(feeFen)='integer' AND feeFen BETWEEN 1 AND 99999999),
    payNote TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS event_payments (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL REFERENCES event_fees ON DELETE CASCADE,
    memberId TEXT NOT NULL REFERENCES members,
    status TEXT NOT NULL CHECK(status IN ('pending','reported','reported_exit','paid','refund_requested','refunded')),
    createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS open_event_payment ON event_payments(entryId,memberId) WHERE status!='refunded';
  CREATE INDEX IF NOT EXISTS event_payments_by_member ON event_payments(memberId,entryId);
  CREATE TABLE IF NOT EXISTS event_payment_terms (
    paymentId TEXT PRIMARY KEY REFERENCES event_payments(id) ON DELETE CASCADE,
    refundUntil INTEGER NOT NULL,
    refundTitle TEXT
  );
  CREATE TABLE IF NOT EXISTS event_payment_exits (
    paymentId TEXT PRIMARY KEY REFERENCES event_payments(id) ON DELETE CASCADE,
    closedAt INTEGER,
    exitRequestedAt INTEGER
  );
  CREATE TABLE IF NOT EXISTS event_payment_release_titles (
    paymentId TEXT PRIMARY KEY REFERENCES event_payments(id) ON DELETE CASCADE,
    title TEXT NOT NULL
  );
  INSERT OR IGNORE INTO event_payment_terms(paymentId,refundUntil)
    SELECT p.id,e.startsAt FROM event_payments p JOIN entries e ON e.id=p.entryId
    WHERE p.status!='refunded';
`

// Preserve the original status CHECK and unique index. The public status also
// invalidates old "pending" actions even when a client has refreshed its timestamp.
function paymentStatus(bill) {
  return bill.status === 'pending' && bill.closedAt != null ? 'cancelled_pending' : bill.status
}

// Keep the latest start promised to each reservation, even before the transfer is confirmed.
export function extendRefundDeadlines(sql, entryId, startsAt) {
  sql.run(
    `UPDATE event_payment_terms SET refundUntil=?
     WHERE paymentId IN (SELECT id FROM event_payments WHERE entryId=? AND status IN ('pending','reported','paid'))
       AND refundUntil<?`,
    startsAt,
    entryId,
    startsAt,
  )
}

export function saveFee(sql, entry, input) {
  const { feeFen = 0, payNote } = input
  check(Number.isSafeInteger(feeFen) && feeFen >= 0 && feeFen <= maxFen, '请填写有效的活动费用')
  if (!feeFen) {
    check(payNote === undefined || payNote === '', '免费活动无需收款说明')
    return
  }
  check(entry.kind === 'event', '只有活动可以收取报名费')
  sql.run(
    'INSERT INTO event_fees(entryId,feeFen,payNote) VALUES(?,?,?)',
    entry.id,
    feeFen,
    text(payNote, '收款说明', 200),
  )
}

export function attachFees(sql, me, byId) {
  // Do not put payment instructions or another member's status in a general snapshot.
  const fees = sql.all(
    `SELECT f.entryId,f.feeFen,
    CASE WHEN e.authorId=? OR EXISTS (SELECT 1 FROM event_payments p
      JOIN attendees a ON a.entryId=p.entryId AND a.userId=p.memberId
      WHERE p.entryId=f.entryId AND p.memberId=? AND p.status!='refunded') THEN f.payNote END AS note
    FROM event_fees f JOIN entries e ON e.id=f.entryId`,
    me.id,
    me.id,
  )
  for (const { entryId, feeFen, note } of fees) {
    const event = byId.get(entryId)
    if (!event) continue
    event.feeFen = feeFen
    if (note != null) event.payNote = note
    if (event.authorId === me.id) event.payments = []
  }
  if (!fees.length) return
  for (const { entryId, ...bill } of sql.all(
    `SELECT p.*,x.closedAt,x.exitRequestedAt,COALESCE(t.refundUntil,e.startsAt) AS refundUntil
      FROM event_payments p JOIN entries e ON e.id=p.entryId
      LEFT JOIN event_payment_terms t ON t.paymentId=p.id
      LEFT JOIN event_payment_exits x ON x.paymentId=p.id
      WHERE e.authorId=? OR p.memberId=? ORDER BY p.rowid DESC`,
    me.id,
    me.id,
  )) {
    const event = byId.get(entryId)
    if (!event) continue
    bill.status = paymentStatus(bill)
    if (bill.closedAt == null) delete bill.closedAt
    if (bill.exitRequestedAt == null) delete bill.exitRequestedAt
    if (event.authorId === me.id) event.payments.push(bill)
    else if (!event.payments) event.payments = [bill]
  }
}

export function checkFeeConsent(sql, event, me, input) {
  const fee = sql.get('SELECT feeFen FROM event_fees WHERE entryId=?', event.id)
  if (!fee) {
    check(input.agreeFeeFen === undefined || input.agreeFeeFen === 0, '活动费用不匹配，请刷新', 409)
    return
  }
  check(
    input.agreeFeeFen === fee.feeFen,
    '本活动每人 ' + priceLabel(fee.feeFen) + '，请在新版活动详情确认费用后报名',
    409,
  )
  check(
    !sql.get(
      "SELECT 1 FROM event_payments WHERE entryId=? AND memberId=? AND status!='refunded'",
      event.id,
      me.id,
    ),
    '上次报名款项尚未处理，请联系发起人',
    409,
  )
  return fee
}

export function reserveFee(sql, event, me, input, now) {
  if (!checkFeeConsent(sql, event, me, input)) return
  const paymentId = randomUUID()
  sql.run("INSERT INTO event_payments VALUES(?,?,?,'pending',?,?)", paymentId, event.id, me.id, now, now)
  sql.run('INSERT INTO event_payment_terms(paymentId,refundUntil) VALUES(?,?)', paymentId, event.startsAt)
}

export function releaseUnpaid(sql, event, me, input) {
  const bill = sql.get(
    `SELECT p.id,p.status,p.updatedAt,x.closedAt FROM event_payments p
     LEFT JOIN event_payment_exits x ON x.paymentId=p.id
     WHERE p.entryId=? AND p.memberId=? AND p.status!='refunded'`,
    event.id,
    me.id,
  )
  if (!bill) return
  check(
    bill.id === input.paymentId && bill.updatedAt === input.expectedUpdatedAt,
    '报名状态已变化，请在活动详情确认',
    409,
  )
  check(bill.closedAt == null, '名额已释放，请联系发起人核对款项', 409)
  check(bill.status === 'pending', '已转账或已收款，请先联系发起人处理退款', 409)
  sql.run('DELETE FROM event_payments WHERE id=?', bill.id)
}

// A cancellation or membership suspension can race an offline transfer.
// The seat and chat access end now, but the host must still reconcile the receipt.
export function closeFees(sql, entryId, now, memberId = null) {
  // Freeze the title only on the first release. A later cancellation must
  // never backfill a legacy receipt with a title edited after access ended.
  sql.run(
    `INSERT OR IGNORE INTO event_payment_release_titles(paymentId,title)
     SELECT p.id,e.title FROM event_payments p JOIN entries e ON e.id=p.entryId
     WHERE p.entryId=? AND p.status='pending' AND (? IS NULL OR p.memberId=?)
       AND NOT EXISTS (SELECT 1 FROM event_payment_exits x WHERE x.paymentId=p.id)`,
    entryId,
    memberId,
    memberId,
  )
  sql.run(
    `DELETE FROM attendees WHERE entryId=? AND userId IN (
    SELECT memberId FROM event_payments WHERE entryId=? AND status='pending'
      AND (? IS NULL OR memberId=?))`,
    entryId,
    entryId,
    memberId,
    memberId,
  )
  sql.run(
    `INSERT OR IGNORE INTO event_payment_exits(paymentId,closedAt)
     SELECT id,? FROM event_payments WHERE entryId=? AND status='pending'
       AND (? IS NULL OR memberId=?)`,
    now,
    entryId,
    memberId,
    memberId,
  )
  sql.run(
    `UPDATE event_payments SET updatedAt=max(updatedAt+1,?) WHERE entryId=? AND status='pending'
       AND (? IS NULL OR memberId=?)`,
    now,
    entryId,
    memberId,
    memberId,
  )
  sql.run(
    `UPDATE event_payments SET status=CASE WHEN status='paid' THEN 'refund_requested' ELSE 'reported_exit' END,
    updatedAt=max(updatedAt+1,?) WHERE entryId=? AND status IN ('paid','reported') AND (? IS NULL OR memberId=?)`,
    now,
    entryId,
    memberId,
    memberId,
  )
}

export function checkRemoval(sql, entry, now) {
  // Even a host can hold a seat. Never cascade-delete an unreconciled receipt
  // when moderation cancels the activity or suspends the host.
  const pending = sql.get(
    "SELECT 1 FROM event_payments WHERE entryId=? AND status='pending' LIMIT 1",
    entry.id,
  )
  check(
    !pending,
    entry.cancelled || now >= entry.startsAt
      ? '仍有未标记转账的报名，请发起人在收退款管理中逐笔核实后再删除'
      : '仍有未标记转账的报名，请先取消活动，由发起人在收退款管理中逐笔核实',
    409,
  )
  const unresolved = sql.get(
    `SELECT 1 FROM event_payments p LEFT JOIN event_payment_terms t ON t.paymentId=p.id
     WHERE p.entryId=? AND (p.status IN ('reported','reported_exit','refund_requested')
       OR (p.status='paid' AND COALESCE(t.refundUntil,?)>?)) LIMIT 1`,
    entry.id,
    entry.startsAt,
    now,
  )
  check(!unresolved, '仍有款项待核实、待退款或在退款申请期内，暂不能删除活动', 409)
}

export function handlePayment(sql, me, event, input, now, notify) {
  const bill = sql.get(
    `SELECT p.*,t.refundUntil,r.title AS releaseTitle,x.closedAt,f.feeFen,m.name, EXISTS(SELECT 1 FROM attendees a
    WHERE a.entryId=p.entryId AND a.userId=p.memberId) AS attending FROM event_payments p
    LEFT JOIN event_payment_terms t ON t.paymentId=p.id
    LEFT JOIN event_payment_release_titles r ON r.paymentId=p.id
    LEFT JOIN event_payment_exits x ON x.paymentId=p.id
    JOIN event_fees f ON p.entryId=f.entryId JOIN members m ON m.id=p.memberId
    WHERE p.id=? AND p.entryId=?`,
    text(input.paymentId, '报名记录', 80),
    event.id,
  )
  check(bill, '报名记录不存在，请刷新', 404)
  const self = ['reportPayment', 'requestRefund'].includes(input.type)
  check((self ? bill.memberId : event.authorId) === me.id, '不能代他人处理报名款项', 403)
  check(
    input.expectedStatus === paymentStatus(bill) && input.expectedUpdatedAt === bill.updatedAt,
    '款项状态已更新，请刷新后核对',
    409,
  )
  const closed = event.cancelled || !bill.attending || bill.status === 'reported_exit'
  const canReportLate = !bill.attending && bill.closedAt != null
  const title = bill.closedAt == null ? event.title : bill.releaseTitle || releasedTitleFallback
  const info = '「' + title + '」' + priceLabel(bill.feeFen)
  let next, message
  switch (input.type) {
    case 'reportPayment':
      check((!closed || canReportLate) && bill.status === 'pending', '当前无法登记转账', 409)
      next = canReportLate ? 'reported_exit' : 'reported'
      message =
        bill.name + (canReportLate ? ' 已补报转账，请核实到账后线下退款 ' : ' 已标记转账，请核实 ') + info
      break
    case 'confirmPayment':
      check(['pending', 'reported', 'reported_exit'].includes(bill.status), '这笔报名费已处理', 409)
      next = closed ? 'refund_requested' : 'paid'
      message = '发起人已确认收到 ' + info + (closed ? '，报名已取消，请与发起人联系退款' : '')
      break
    case 'closeUnpaid':
      check(
        bill.status === 'pending' && (canReportLate || (!closed && now >= event.startsAt)),
        '仅可核实名额已释放或活动已开始的未标记账单',
        409,
      )
      next = null
      message = '发起人核实未收到 ' + info + '，该笔报名已关闭。如已付款，请凭转账记录与发起人核对'
      break
    case 'resetPayment':
      check(['reported', 'reported_exit'].includes(bill.status), '只可退回待核实的转账', 409)
      next = closed ? null : 'pending'
      message = closed
        ? '发起人核实未收到 ' + info + '，报名已结束。如有异议，请凭转账记录与发起人核对'
        : '发起人暂未查到 ' + info + ' 的款项，请与发起人核对'
      break
    case 'requestRefund':
      check(
        !closed && ['reported', 'paid'].includes(bill.status) && now < (bill.refundUntil ?? event.startsAt),
        '当前无法申请退出',
        409,
      )
      sql.run('INSERT INTO event_payment_exits(paymentId,exitRequestedAt) VALUES(?,?)', bill.id, now)
      next = bill.status === 'reported' ? 'reported_exit' : 'refund_requested'
      message =
        bill.name +
        ' 申请退出 ' +
        info +
        (next === 'reported_exit' ? '，请先核实转账，收到后需线下退款' : '，请线下退款后确认')
      break
    case 'confirmRefund':
      check(bill.status === 'refund_requested', '当前没有待退款申请', 409)
      if (bill.closedAt == null)
        sql.run('UPDATE event_payment_terms SET refundTitle=? WHERE paymentId=?', event.title, bill.id)
      next = 'refunded'
      message = '发起人已登记线下退款 ' + info + '，请核对到账情况'
      break
    default:
      check(false, '不支持的收款操作')
  }
  if (!next || next === 'refunded')
    sql.run('DELETE FROM attendees WHERE entryId=? AND userId=?', event.id, bill.memberId)
  if (next)
    sql.run('UPDATE event_payments SET status=?,updatedAt=max(updatedAt+1,?) WHERE id=?', next, now, bill.id)
  else sql.run('DELETE FROM event_payments WHERE id=?', bill.id)
  const target = self ? event.authorId : bill.memberId
  // The member may lose permission to open this event in the same transaction.
  const detached = event.hidden && !self && (bill.closedAt != null || !next || next === 'refunded')
  if (target !== me.id)
    notify(
      sql,
      target,
      message,
      detached ? undefined : event.id,
      false,
      self ? bill.memberId : event.authorId,
      // Event deletion can also detach a receipt that was linked when sent.
      self ? undefined : 'payment:' + randomUUID(),
    )
}
