import { randomUUID } from 'node:crypto'
import { currentSession } from './access.mjs'
import { check, text } from './input.mjs'

// Use one room per event and one per unordered pair. A room's local sequence
// is independent of wall-clock time and activity in other people's chats.
export const chatSchema = `
  CREATE TABLE IF NOT EXISTS chat_rooms (
    id INTEGER PRIMARY KEY, entryId TEXT UNIQUE REFERENCES entries ON DELETE CASCADE,
    firstUser TEXT REFERENCES members ON DELETE CASCADE,
    secondUser TEXT REFERENCES members ON DELETE CASCADE, lastId INTEGER NOT NULL DEFAULT 0,
    CHECK ((entryId IS NOT NULL AND firstUser IS NULL AND secondUser IS NULL) OR
      (entryId IS NULL AND firstUser IS NOT NULL AND secondUser IS NOT NULL AND firstUser<secondUser)),
    UNIQUE(firstUser,secondUser)
  );
  CREATE INDEX IF NOT EXISTS chat_peer ON chat_rooms(secondUser);
  CREATE TABLE IF NOT EXISTS chat_messages (
    roomId INTEGER NOT NULL REFERENCES chat_rooms ON DELETE CASCADE,
    id INTEGER NOT NULL, senderId TEXT NOT NULL REFERENCES members,
    body TEXT NOT NULL, createdAt INTEGER NOT NULL, clientId TEXT,
    type TEXT NOT NULL CHECK(type IN ('text','system')),
    PRIMARY KEY(roomId,id), UNIQUE(roomId,senderId,clientId)
  );
  CREATE INDEX IF NOT EXISTS chat_exchange_version ON chat_messages(roomId,id) WHERE type='system';
  CREATE TABLE IF NOT EXISTS chat_readers (
    roomId INTEGER NOT NULL REFERENCES chat_rooms ON DELETE CASCADE,
    userId TEXT NOT NULL REFERENCES members ON DELETE CASCADE,
    since INTEGER NOT NULL DEFAULT 0, readThrough INTEGER NOT NULL DEFAULT 0,
    joinVersion INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(roomId,userId)
  );
  CREATE TABLE IF NOT EXISTS chat_exchanges (
    roomId INTEGER PRIMARY KEY REFERENCES chat_rooms ON DELETE CASCADE,
    requestId TEXT NOT NULL UNIQUE, requester TEXT NOT NULL REFERENCES members,
    offered TEXT NOT NULL, accepted TEXT
  );
  INSERT OR IGNORE INTO chat_rooms(entryId) SELECT id FROM entries WHERE kind='event';
  CREATE VIEW IF NOT EXISTS chat_audience AS
    SELECT r.id AS roomId, e.authorId AS userId FROM chat_rooms r
      JOIN entries e ON e.id=r.entryId JOIN members m ON m.id=e.authorId
      WHERE e.kind='event' AND e.cancelled=0 AND m.active=1
    UNION ALL
    SELECT r.id, a.userId FROM attendees a JOIN entries e ON e.id=a.entryId
      JOIN chat_rooms r ON r.entryId=e.id JOIN members m ON m.id=a.userId
      WHERE e.kind='event' AND e.cancelled=0 AND m.active=1 AND a.userId<>e.authorId
      AND NOT EXISTS (SELECT 1 FROM event_payments p WHERE p.entryId=e.id AND p.memberId=a.userId
        AND p.status IN ('reported_exit','refund_requested'))
    UNION ALL
    SELECT r.id, m.id FROM chat_rooms r JOIN members m ON m.id IN (r.firstUser,r.secondUser)
      JOIN members a ON a.id=r.firstUser JOIN members b ON b.id=r.secondUser
      WHERE a.active=1 AND b.active=1;
`

// A new signup is a new membership, even when the group is still empty.
const restartMembership = `ON CONFLICT(roomId,userId) DO UPDATE SET
  since=excluded.since, readThrough=excluded.readThrough, joinVersion=chat_readers.joinVersion+1`

// Author access is independent of whether the host takes a seat.
export function beginAttendance(sql, entryId, userId) {
  sql.run(
    `INSERT INTO chat_readers(roomId,userId,since,readThrough,joinVersion)
    SELECT r.id,?,r.lastId,r.lastId,1 FROM chat_rooms r JOIN entries e ON e.id=r.entryId
    WHERE e.id=? AND e.authorId<>? ${restartMembership}`,
    userId,
    entryId,
    userId,
  )
}

function appendMessage(sql, room, senderId, body, clientId = null) {
  const id = room.lastId + 1
  sql.run(
    'INSERT INTO chat_messages(roomId,id,senderId,body,createdAt,clientId,type) VALUES(?,?,?,?,?,?,?)',
    room.id,
    id,
    senderId,
    body,
    Date.now(),
    clientId,
    clientId ? 'text' : 'system',
  )
  sql.run('UPDATE chat_rooms SET lastId=? WHERE id=?', id, room.id)
  return id
}

export function membershipChanged(sql, userId, active) {
  if (!active) {
    // Even clients that missed a brief deactivation must see the revocation.
    for (const room of sql.all(
      `SELECT r.id,r.lastId FROM chat_rooms r JOIN chat_exchanges x ON x.roomId=r.id
       WHERE r.firstUser=? OR r.secondUser=?`,
      userId,
      userId,
    ))
      appendMessage(sql, room, userId, '本次微信交换已结束')
    sql.run(
      `DELETE FROM chat_exchanges WHERE roomId IN
      (SELECT id FROM chat_rooms WHERE firstUser=? OR secondUser=?)`,
      userId,
      userId,
    )
    return
  }
  sql.run(
    `INSERT INTO chat_readers(roomId,userId,since,readThrough,joinVersion)
    SELECT r.id,?,r.lastId,r.lastId,1 FROM chat_rooms r JOIN chat_audience a ON a.roomId=r.id
    WHERE r.entryId IS NOT NULL AND a.userId=? ${restartMembership}`,
    userId,
    userId,
  )
}

export function chatSummaries(sql, userId) {
  // No phone numbers or exchange payloads are joined into the community snapshot.
  // Each query starts from the exact viewer's membership, including for admins.
  return sql.all(
    `
    SELECT CASE WHEN r.entryId IS NULL THEN 'direct' ELSE 'event' END AS kind,
      COALESCE(r.entryId,CASE WHEN r.firstUser=a.userId THEN r.secondUser ELSE r.firstUser END) AS targetId,
      coalesce(c.since,0) AS since, coalesce(c.joinVersion,0) AS joinVersion, coalesce(m.id,0) AS lastId,
      CASE WHEN r.entryId IS NULL THEN coalesce(
        (SELECT MAX(s.id) FROM chat_messages s WHERE s.roomId=r.id AND s.type='system'),0)
        ELSE 0 END AS exchangeVersion,
      coalesce(m.createdAt,e.createdAt,0) AS updatedAt, m.senderId AS senderId,
      coalesce(substr(m.body,1,72),'') AS preview,
      (SELECT COUNT(*) FROM chat_messages u WHERE u.roomId=r.id AND
       u.id>coalesce(c.readThrough,0) AND u.senderId<>a.userId) AS unread,
      CASE WHEN r.entryId IS NULL THEN 2 ELSE
        (SELECT COUNT(*) FROM chat_audience v WHERE v.roomId=r.id) END AS memberCount
    FROM chat_audience a JOIN chat_rooms r ON r.id=a.roomId
    LEFT JOIN entries e ON e.id=r.entryId
    LEFT JOIN chat_readers c ON c.roomId=r.id AND c.userId=a.userId
    LEFT JOIN chat_messages m ON m.roomId=r.id AND m.id=r.lastId AND m.id>coalesce(c.since,0)
    WHERE a.userId=? AND (r.entryId IS NOT NULL OR r.lastId>0)
    ORDER BY updatedAt DESC, r.id DESC`,
    userId,
  )
}

function locate(sql, me, kind, target, create) {
  if (kind === 'event') {
    const room = sql.get('SELECT * FROM chat_rooms WHERE entryId=?', target)
    check(room, '活动群不存在或已移除', 404)
    return room
  }
  check(kind === 'direct', '无效的会话类型')
  check(target !== me.id, '不能给自己发私聊')
  check(sql.get('SELECT 1 FROM members WHERE id=? AND active=1', target), '对方不在社区，暂时无法私聊', 403)
  const ids = [me.id, target].sort()
  if (create) sql.run('INSERT OR IGNORE INTO chat_rooms(firstUser,secondUser) VALUES(?,?)', ...ids)
  return sql.get('SELECT * FROM chat_rooms WHERE firstUser=? AND secondUser=?', ...ids)
}

function list(sql, room, me, reader, input, memberIds, exchange) {
  const since = reader?.since ?? 0
  const { before, after } = input
  check(before === undefined || after === undefined, '一次只能选择一个翻页方向')
  for (const n of [before, after])
    if (n !== undefined) check(Number.isSafeInteger(n) && n >= 0, '无效的消息位置')
  const forward = after !== undefined
  const messages = room
    ? sql.all(
        `SELECT id,senderId,body,createdAt,type FROM chat_messages
    WHERE roomId=? AND id>? AND id<? ORDER BY id ${forward ? 'ASC' : 'DESC'} LIMIT 31`,
        room.id,
        Math.max(since, after ?? 0),
        before ?? Number.MAX_SAFE_INTEGER,
      )
    : []
  const hasMore = messages.length > 30
  if (hasMore) messages.pop()
  if (!forward) messages.reverse()
  const chat = {
    messages,
    hasMore,
    memberIds,
    since,
    joinVersion: reader?.joinVersion ?? 0,
    lastId: room?.lastId ?? 0,
  }
  if (exchange)
    chat.exchange = {
      requestId: exchange.requestId,
      status: exchange.accepted ? 'accepted' : exchange.requester === me.id ? 'outgoing' : 'incoming',
    }
  return { chat }
}

function handle(value) {
  const id = text(value, '微信号', 32)
  check(/^[a-zA-Z0-9_-]{2,32}$/.test(id), '请填写微信号，仅限字母、数字、下划线和短横线')
  return id
}

function exchangeAction(sql, room, me, input, exchange) {
  const { op } = input
  check(!room.entryId, '只能在私聊中交换微信', 403)
  if (op === 'request') {
    check(!exchange, '已有交换请求，请先处理当前请求', 409)
    sql.run(
      'INSERT INTO chat_exchanges(roomId,requestId,requester,offered) VALUES(?,?,?,?)',
      room.id,
      randomUUID(),
      me.id,
      handle(input.wechat),
    )
    return '发起了微信交换请求'
  }
  check(exchange && input.requestId === exchange.requestId, '交换状态已变化，请刷新后再操作', 409)
  const mine = exchange.requester === me.id
  if (op === 'accept') {
    check(!mine && !exchange.accepted, '只能同意对方当前的请求', 403)
    sql.run('UPDATE chat_exchanges SET accepted=? WHERE roomId=?', handle(input.wechat), room.id)
    return '同意了微信交换，双方可查看微信号'
  }
  if (op === 'decline') {
    check(!mine && !exchange.accepted, '只能拒绝对方当前的请求', 403)
  } else {
    check(op === 'withdraw', '不支持的聊天操作')
    check(mine || exchange.accepted, '无法撤回他人的请求', 403)
  }
  sql.run('DELETE FROM chat_exchanges WHERE roomId=?', room.id)
  return exchange.accepted ? '已停止共享微信号' : mine ? '撤回了微信交换请求' : '婉拒了微信交换请求'
}

// The HTTP caller owns the transaction and strips recipients from the response.
export function chatRequest(sql, authorization, input) {
  const { me } = currentSession(sql, authorization)
  check(me.active, '成员资格已停用', 403)
  const { op, kind } = input
  const target = text(input.targetId, '会话对象', 80)
  check(
    ['list', 'send', 'read', 'request', 'accept', 'decline', 'withdraw', 'reveal'].includes(op),
    '不支持的聊天操作',
  )
  check(kind === 'direct' || ['list', 'send', 'read'].includes(op), '只能在私聊中交换微信', 403)
  const room = locate(sql, me, kind, target, op === 'send' || op === 'request')
  const memberIds = room
    ? sql.all('SELECT userId FROM chat_audience WHERE roomId=?', room.id).map((x) => x.userId)
    : [me.id, target]
  check(memberIds.includes(me.id), '你已不在活动群中，或活动已取消', 403)
  const reader =
    room &&
    sql.get(
      'SELECT since,readThrough,joinVersion FROM chat_readers WHERE roomId=? AND userId=?',
      room.id,
      me.id,
    )
  const since = reader?.since ?? 0
  const exchange =
    room && kind === 'direct' && sql.get('SELECT * FROM chat_exchanges WHERE roomId=?', room.id)
  if (op === 'list') return list(sql, room, me, reader, input, memberIds, exchange)
  check(room, '会话不存在', 404)
  if (op === 'read') {
    const { through } = input
    check(Number.isSafeInteger(through) && through >= 0 && through <= room.lastId, '无效的已读位置')
    if (through <= (reader?.readThrough ?? 0)) return { chat: { read: true } }
    sql.run(
      `INSERT INTO chat_readers(roomId,userId,readThrough) VALUES(?,?,?)
      ON CONFLICT(roomId,userId) DO UPDATE SET readThrough=excluded.readThrough`,
      room.id,
      me.id,
      through,
    )
    return { chat: { read: true }, recipients: [me.id] }
  }
  if (op === 'reveal') {
    check(exchange?.accepted && exchange.requestId === input.requestId, '双方同意后才能查看微信号', 403)
    return { chat: { wechat: me.id === exchange.requester ? exchange.accepted : exchange.offered } }
  }
  let clientId = null,
    body
  if (op === 'send') {
    // For older clients the field is absent. Updated clients bind a delayed
    // send to the membership that was active when the composer was opened.
    if (kind === 'event' && input.joinVersion !== undefined)
      check(input.joinVersion === (reader?.joinVersion ?? 0), '入群状态已更新，请重新发送', 409)
    body = text(input.body, '消息', 1000)
    clientId = text(input.clientId, '消息标识', 80)
    check(clientId === input.clientId && /^[\w-]{8,80}$/.test(clientId), '无效的消息标识')
    const existing = sql.get(
      'SELECT id,body FROM chat_messages WHERE roomId=? AND senderId=? AND clientId=?',
      room.id,
      me.id,
      clientId,
    )
    if (existing) {
      check(existing.id > since && existing.body === body, '消息标识已使用，请重新发送', 409)
      return { chat: { id: existing.id } }
    }
  } else body = exchangeAction(sql, room, me, input, exchange)
  const id = appendMessage(sql, room, me.id, body, clientId)
  return { chat: { id }, recipients: memberIds }
}
