import { categories } from '../src/lib/model.ts'
import { check, eventFields, text } from './input.mjs'
import { replacementImages } from './image-access.mjs'
import { extendRefundDeadlines, saveFee } from './event-fees.mjs'
import { hasApplicants, readProgram, saveProgram } from './event-content.mjs'

// Old events are public at version zero. All mutations run in the caller's write transaction.
export const eventControlSchema = `
  CREATE TABLE IF NOT EXISTS event_controls (
    entryId TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 0, editedAt INTEGER,
    hidden INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '',
    feeLocked INTEGER NOT NULL DEFAULT 0
  );
  INSERT OR IGNORE INTO event_controls(entryId,feeLocked)
    SELECT entryId,1 FROM attendees
    UNION SELECT entryId,1 FROM event_payments
    UNION SELECT r.entryId,1 FROM chat_rooms r JOIN chat_readers cr ON cr.roomId=r.id
      WHERE r.entryId IS NOT NULL AND cr.joinVersion>0;
`

export function attachEventControls(sql, me, byId) {
  for (const row of sql.all('SELECT * FROM event_controls')) {
    const event = byId.get(row.entryId)
    if (!event) continue
    if (row.version) event.eventVersion = row.version
    if (row.editedAt) event.editedAt = row.editedAt
    if (row.feeLocked && me.id === event.authorId) event.feeLocked = true
    if (!row.hidden) continue
    event.hidden = true
    if (row.reason && (me.role === 'admin' || me.id === event.authorId)) event.hiddenReason = row.reason
  }
}

export function lockEventFee(sql, entryId) {
  sql.run(
    `INSERT INTO event_controls(entryId,feeLocked) VALUES(?,1)
     ON CONFLICT(entryId) DO UPDATE SET feeLocked=1 WHERE feeLocked=0`,
    entryId,
  )
}

export function checkEventVersion(event, version) {
  check((event.eventVersion ?? 0) === version, '活动信息已更新，请使用新版页面核对后再操作', 409)
}

function participants(sql, id) {
  return sql.all('SELECT userId FROM attendees WHERE entryId=?', id).map((row) => row.userId)
}

function when(ms) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}

function notifyApplicants(sql, event, summary, now, notify) {
  if (event.deadline <= now) return
  for (const { memberId, required } of sql.all(
    `SELECT r.memberId,c.requestId IS NOT NULL AS required FROM event_requests r
     LEFT JOIN event_reconfirmations c ON c.requestId=r.id
     WHERE r.entryId=? AND (r.status IN ('pending','waiting') OR (r.status='offered' AND r.expiresAt>?))`,
    event.id,
    now,
  )) {
    if (memberId === event.authorId && !required) continue
    const prompt = required ? '。请在报名截止前重新确认安排，确认前暂停审核和递补' : ''
    notify(sql, memberId, summary + prompt, event.id)
  }
}

function updateFee(sql, event, input, occupied) {
  const current = sql.get('SELECT feeFen,payNote FROM event_fees WHERE entryId=?', event.id)
  const { feeFen = current?.feeFen ?? 0 } = input
  const payNote = input.payNote === undefined && feeFen ? current?.payNote : input.payNote
  const note = text(payNote, '收款说明', 200, !!feeFen)
  if (feeFen === (current?.feeFen ?? 0) && note === (current?.payNote ?? '')) return false
  // Never replace a fee row that owns a payment, including a historical refund.
  check(
    !event.feeLocked &&
      !occupied &&
      !hasApplicants(sql, event.id) &&
      !sql.get('SELECT 1 FROM event_payments WHERE entryId=?', event.id),
    '已有报名记录，不能修改费用或收款说明',
    409,
  )
  if (current) sql.run('DELETE FROM event_fees WHERE entryId=?', event.id)
  saveFee(sql, event, { feeFen, payNote: note })
  return true
}

export function transferEvent(sql, actor, event, input, now, notify) {
  check(event.kind === 'event', '请选择活动')
  check(actor.id === event.authorId || actor.role === 'admin', '只有发布者可以转让活动', 403)
  check(!event.cancelled && event.startsAt > now, '已取消或已开始的活动不能转让', 409)
  const targetId = text(input.memberId, '成员编号', 80)
  check(targetId !== actor.id, '不能转让给自己')
  const target = sql.get('SELECT * FROM members WHERE id=?', targetId)
  check(target && target.active, '请选择在册成员')
  check(
    !sql.get(
      "SELECT 1 FROM event_payments WHERE entryId=? AND status NOT IN ('paid','refunded') LIMIT 1",
      event.id,
    ),
    '有报名款项未处理完，先在收退款管理里核对完再转让',
    409,
  )
  sql.run('UPDATE entries SET authorId=?,hostName=NULL WHERE id=?', targetId, event.id)
  sql.run('INSERT INTO event_transfers VALUES(?,?,?,?)', event.id, actor.id, targetId, now)
  notify(sql, targetId, `${actor.name} 把活动「${event.title}」的发起人转给了你`, event.id, false, actor.id)
  for (const { userId } of sql.all('SELECT DISTINCT userId FROM attendees WHERE entryId=?', event.id))
    if (userId !== targetId)
      notify(sql, userId, `活动「${event.title}」的发起人已变更为 ${target.name}`, event.id, false, actor.id)
}

export function editEvent(sql, actor, event, input, now, notify) {
  check(event.kind === 'event' && (input.kind === undefined || input.kind === 'event'), '请选择活动')
  check(actor.id === event.authorId, '只有发布者可以修改活动', 403)
  check(!event.cancelled && event.startsAt > now, '已取消或已开始的活动不能修改', 409)
  checkEventVersion(event, input.version)
  check(categories.includes(input.category), '请选择有效分类')
  const title = text(input.title, '标题', 60)
  const body = text(input.body, '正文', 2000, false)
  const { startsAt, deadline, location, capacity, hostName } = eventFields(input, now, event.deadline)
  const nextHost = hostName === undefined ? (event.hostName ?? null) : hostName
  const users = participants(sql, event.id)
  check(capacity >= users.length, '名额不能少于当前已报名人数', 409)
  const photos =
    input.images === undefined
      ? { paths: event.images, uploads: [], removed: [] }
      : replacementImages(sql, actor.id, now, input.images, JSON.parse(event.images))
  const changes = []
  const program = saveProgram(
    sql,
    { ...event, startsAt, deadline, location, capacity, images: JSON.parse(photos.paths) },
    input,
    now,
    event,
  )
  if (startsAt !== event.startsAt) changes.push('时间改为 ' + when(startsAt))
  if (program) {
    if (program.newEnd) changes.push('结束时间改为 ' + when(program.newEnd))
    if (program.placeChanged) changes.push('集合点已更新')
    if (!program.newEnd && !program.placeChanged) changes.push('活动安排或报名设置已更新')
  }
  if (location !== event.location) changes.push('地点改为' + location)
  if (deadline !== event.deadline) changes.push('报名截止改为 ' + when(deadline))
  if (capacity !== event.capacity) changes.push('名额改为 ' + capacity + ' 人')
  if (nextHost !== (event.hostName ?? null))
    changes.push(nextHost ? '发起人改为 ' + nextHost : '代发发起人已清空')
  if (title !== event.title) changes.push('原名「' + event.title + '」')
  if (body !== event.body || input.category !== event.category || photos.paths !== event.images)
    changes.push('活动详情有更新')
  if (updateFee(sql, event, input, users.length)) changes.push('报名费用信息已更新')
  if (!changes.length) return
  if (startsAt > event.startsAt) extendRefundDeadlines(sql, event.id, startsAt)
  sql.run(
    `UPDATE entries SET title=?,category=?,body=?,images=?,startsAt=?,deadline=?,location=?,capacity=?,hostName=?
     WHERE id=?`,
    title,
    input.category,
    body,
    photos.paths,
    startsAt,
    deadline,
    location,
    capacity,
    nextHost,
    event.id,
  )
  for (const url of photos.removed) {
    if (url.startsWith('/api/images/'))
      sql.run('DELETE FROM images WHERE id=? AND entryId=?', url.slice('/api/images/'.length), event.id)
  }
  for (const file of photos.uploads)
    sql.run('INSERT INTO images VALUES(?,?,?,?)', file.id, event.id, file.mime, file.data)
  sql.run(
    `INSERT INTO event_controls(entryId,version,editedAt) VALUES(?,1,?)
     ON CONFLICT(entryId) DO UPDATE SET version=version+1,editedAt=excluded.editedAt`,
    event.id,
    now,
  )
  // Invalidate only obsolete generated reminders. The next scan uses the new schedule and place.
  if (startsAt !== event.startsAt || title !== event.title || location !== event.location)
    sql.run("DELETE FROM notices WHERE entryId=? AND id LIKE 'reminder:%'", event.id)
  const summary = '活动「' + title + '」已修改，' + changes.join('，')
  for (const id of users) if (id !== actor.id) notify(sql, id, summary, event.id)
  if (!event.hidden) notifyApplicants(sql, { ...event, deadline }, summary, now, notify)
  if (event.hidden) {
    for (const { id } of sql.all(
      "SELECT id FROM members WHERE role='admin' AND active=1 AND id<>?",
      actor.id,
    ))
      notify(sql, id, '已下架活动「' + title + '」已由发布者修改，请复核', event.id)
  }
}

export function setEventHidden(sql, actor, event, input, notify, now) {
  check(actor.role === 'admin', '仅管理员可下架或恢复活动', 403)
  check(event.kind === 'event', '请选择活动')
  check(!event.cancelled, '活动已取消', 409)
  checkEventVersion(event, input.version)
  check(typeof input.hidden === 'boolean', '请选择活动展示状态')
  check(!!event.hidden !== input.hidden, '活动展示状态已变化，请刷新', 409)
  const reason = input.hidden ? text(input.reason, '下架说明', 120, false) : ''
  sql.run(
    `INSERT INTO event_controls(entryId,version,hidden,reason) VALUES(?,1,?,?)
     ON CONFLICT(entryId) DO UPDATE SET version=version+1,hidden=excluded.hidden,reason=excluded.reason`,
    event.id,
    Number(input.hidden),
    reason,
  )
  const recipients = new Set([event.authorId, ...participants(sql, event.id)])
  recipients.delete(actor.id)
  const message =
    '活动「' + event.title + '」' + (input.hidden ? '已下架，暂停新报名，原报名及活动群保留' : '已恢复展示')
  for (const id of recipients) {
    const suffix = id === event.authorId && reason ? '。下架说明：' + reason : ''
    notify(sql, id, message + suffix, event.id)
  }
  // Only publish the final arrangement. Intermediate edits and the moderation
  // reason must never be copied into an applicant's notices.
  if (!input.hidden && event.deadline > now && hasApplicants(sql, event.id)) {
    const program = readProgram(sql, event.id)
    const summary =
      message +
      '，当前安排为 ' +
      when(event.startsAt) +
      ' 至 ' +
      when(program.endsAt) +
      '，地点为' +
      event.location
    notifyApplicants(sql, event, summary, now, notify)
  }
}
