import { clearTopicRelations } from './topic-engagement.mjs'
import { randomUUID } from 'node:crypto'
import { currentSession } from './access.mjs'
import { check, text } from './input.mjs'

// Internal routing metadata survives object spreads, never JSON serialization.
export const chatAudience = Symbol('chatAudience')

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
  CREATE TABLE IF NOT EXISTS chat_preferences (
    roomId INTEGER NOT NULL, userId TEXT NOT NULL, joinVersion INTEGER NOT NULL,
    pinned INTEGER NOT NULL, muted INTEGER NOT NULL,
    PRIMARY KEY(roomId,userId),
    FOREIGN KEY(roomId,userId) REFERENCES chat_readers(roomId,userId) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS chat_message_context (
    roomId INTEGER NOT NULL, messageId INTEGER NOT NULL,
    replyTo INTEGER, mentionId TEXT REFERENCES members ON DELETE SET NULL,
    PRIMARY KEY(roomId,messageId),
    FOREIGN KEY(roomId,messageId) REFERENCES chat_messages(roomId,id) ON DELETE CASCADE,
    FOREIGN KEY(roomId,replyTo) REFERENCES chat_messages(roomId,id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS chat_replies ON chat_message_context(roomId,replyTo);
  CREATE INDEX IF NOT EXISTS chat_mentions ON chat_message_context(mentionId) WHERE mentionId IS NOT NULL;
  CREATE TABLE IF NOT EXISTS chat_exchanges (
    roomId INTEGER PRIMARY KEY REFERENCES chat_rooms ON DELETE CASCADE,
    requestId TEXT NOT NULL UNIQUE, requester TEXT NOT NULL REFERENCES members,
    offered TEXT NOT NULL, accepted TEXT
  );
  CREATE TABLE IF NOT EXISTS chat_blocks (
    blockerId TEXT NOT NULL REFERENCES members ON DELETE CASCADE,
    blockedId TEXT NOT NULL REFERENCES members ON DELETE CASCADE,
    PRIMARY KEY(blockerId,blockedId), CHECK(blockerId<>blockedId)
  );
  CREATE INDEX IF NOT EXISTS chat_blocked ON chat_blocks(blockedId);
  CREATE TABLE IF NOT EXISTS chat_reports (
    id TEXT PRIMARY KEY, roomId INTEGER NOT NULL, messageId INTEGER NOT NULL,
    reporterId TEXT NOT NULL REFERENCES members ON DELETE CASCADE,
    reason TEXT NOT NULL, createdAt INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0,
    UNIQUE(roomId,messageId,reporterId),
    FOREIGN KEY(roomId,messageId) REFERENCES chat_messages(roomId,id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS chat_pending ON chat_reports(createdAt) WHERE resolved=0;
  CREATE TABLE IF NOT EXISTS chat_removed (
    roomId INTEGER NOT NULL, messageId INTEGER NOT NULL,
    PRIMARY KEY(roomId,messageId),
    FOREIGN KEY(roomId,messageId) REFERENCES chat_messages(roomId,id) ON DELETE CASCADE
  );
  INSERT OR IGNORE INTO chat_rooms(entryId) SELECT id FROM entries WHERE kind='event';
  DROP VIEW IF EXISTS chat_audience;
  CREATE VIEW chat_audience AS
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
      WHERE a.active=1 AND b.active=1 AND NOT EXISTS (
        SELECT 1 FROM chat_blocks x WHERE (x.blockerId=a.id AND x.blockedId=b.id)
          OR (x.blockerId=b.id AND x.blockedId=a.id));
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
  const createdAt = Date.now()
  const type = clientId ? 'text' : 'system'
  sql.run(
    'INSERT INTO chat_messages(roomId,id,senderId,body,createdAt,clientId,type) VALUES(?,?,?,?,?,?,?)',
    room.id,
    id,
    senderId,
    body,
    createdAt,
    clientId,
    type,
  )
  sql.run('UPDATE chat_rooms SET lastId=? WHERE id=?', id, room.id)
  return { id, senderId, body, createdAt, type, clientId }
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

const notRemoved = `NOT EXISTS (
  SELECT 1 FROM chat_removed h WHERE h.roomId=u.roomId AND h.messageId=u.id)`

export function chatSummaries(sql, userId) {
  // No phone numbers or exchange payloads are joined into the community snapshot.
  // Each query starts from the exact viewer's membership, including for admins.
  const summaries = sql.all(
    `
    SELECT CASE WHEN r.entryId IS NULL THEN 'direct' ELSE 'event' END AS kind,
      COALESCE(r.entryId,CASE WHEN r.firstUser=a.userId THEN r.secondUser ELSE r.firstUser END) AS targetId,
      coalesce(c.since,0) AS since, coalesce(c.joinVersion,0) AS joinVersion, coalesce(m.id,0) AS lastId,
      CASE WHEN r.entryId IS NULL THEN coalesce(
        (SELECT MAX(s.id) FROM chat_messages s WHERE s.roomId=r.id AND s.type='system'),0)
        ELSE 0 END AS exchangeVersion,
      coalesce(m.createdAt,e.createdAt,0) AS updatedAt,
      CASE WHEN d.messageId IS NULL THEN m.senderId END AS senderId,
      (SELECT json_group_array(h.messageId) FROM chat_removed h WHERE h.roomId=r.id
        AND h.messageId>coalesce(c.since,0)) AS removedIds,
      coalesce(substr(m.body,1,72),'') AS preview,
      p.pinned,p.muted,
      (SELECT json_array(COUNT(*),MIN(u.id),COUNT(x.mentionId)) FROM chat_messages u
       LEFT JOIN chat_message_context x ON x.roomId=u.roomId AND x.messageId=u.id AND x.mentionId=a.userId
       WHERE u.roomId=r.id AND u.id>max(coalesce(c.readThrough,0),coalesce(c.since,0))
       AND u.senderId<>a.userId AND ${notRemoved}) AS unreadStats,
      CASE WHEN r.entryId IS NULL THEN 2 ELSE
        (SELECT COUNT(*) FROM chat_audience v WHERE v.roomId=r.id) END AS memberCount
    FROM chat_audience a JOIN chat_rooms r ON r.id=a.roomId
    LEFT JOIN entries e ON e.id=r.entryId
    LEFT JOIN chat_readers c ON c.roomId=r.id AND c.userId=a.userId
    LEFT JOIN chat_preferences p ON p.roomId=c.roomId AND p.userId=c.userId AND p.joinVersion=c.joinVersion
    LEFT JOIN chat_messages m ON m.roomId=r.id AND m.id=r.lastId AND m.id>coalesce(c.since,0)
    LEFT JOIN chat_removed d ON d.roomId=r.id AND d.messageId=m.id
    WHERE a.userId=? AND (r.entryId IS NOT NULL OR r.lastId>0)
    ORDER BY coalesce(p.pinned,0) DESC, updatedAt DESC, r.id DESC`,
    userId,
  )
  for (const row of summaries) {
    const [unread, firstUnreadId, mentions] = JSON.parse(row.unreadStats)
    delete row.unreadStats
    row.unread = unread
    if (firstUnreadId) row.firstUnreadId = firstUnreadId
    if (mentions) row.mentions = mentions
    for (const key of ['pinned', 'muted']) {
      if (row[key]) row[key] = true
      else delete row[key]
    }
    if (row.removedIds === '[]') delete row.removedIds
    else row.removedIds = JSON.parse(row.removedIds)
  }
  return summaries
}

function blocked(sql, a, b) {
  return sql.get(
    'SELECT 1 FROM chat_blocks WHERE (blockerId=? AND blockedId=?) OR (blockerId=? AND blockedId=?)',
    a,
    b,
    b,
    a,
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
  check(!blocked(sql, me.id, target), '当前无法私聊', 403)
  const ids = [me.id, target].sort()
  if (create) sql.run('INSERT OR IGNORE INTO chat_rooms(firstUser,secondUser) VALUES(?,?)', ...ids)
  return sql.get('SELECT * FROM chat_rooms WHERE firstUser=? AND secondUser=?', ...ids)
}

export function safetySnapshot(sql, me) {
  const blockedIds = sql
    .all('SELECT blockedId FROM chat_blocks WHERE blockerId=?', me.id)
    .map((x) => x.blockedId)
  const unavailable = new Set(blockedIds)
  for (const row of sql.all('SELECT blockerId FROM chat_blocks WHERE blockedId=?', me.id))
    unavailable.add(row.blockerId)
  // Moderators only receive the specific reported text. Never join the exchange
  // table, the conversation history or the rest of the room's membership.
  const chatReports =
    me.role === 'admin' && me.active
      ? sql.all(
          `SELECT p.id,p.reporterId,p.messageId,p.reason,p.createdAt,m.senderId,m.body,
          CASE WHEN r.entryId IS NULL THEN 'direct' ELSE 'event' END AS kind
        FROM chat_reports p JOIN chat_messages m ON m.roomId=p.roomId AND m.id=p.messageId
        JOIN chat_rooms r ON r.id=p.roomId WHERE p.resolved=0 ORDER BY p.createdAt DESC`,
        )
      : []
  return { blockedIds, unavailableDirectIds: [...unavailable], chatReports }
}

function blockMember(sql, me, input) {
  const id = text(input.memberId, '成员', 80)
  check(id !== me.id && typeof input.blocked === 'boolean', '无效的拉黑设置')
  if (input.blocked) {
    check(sql.get('SELECT 1 FROM members WHERE id=? AND active=1', id), '成员不存在或已离开社区', 404)
    sql.run('INSERT OR IGNORE INTO chat_blocks VALUES(?,?)', me.id, id)
    clearTopicRelations(sql, me.id, id)
    const room = sql.get(
      `SELECT r.id,r.lastId FROM chat_rooms r JOIN chat_exchanges x ON x.roomId=r.id
        WHERE r.firstUser=? AND r.secondUser=?`,
      ...[me.id, id].sort(),
    )
    if (room) {
      // Bump exchangeVersion even if a device misses the entire blocked interval.
      sql.run('DELETE FROM chat_exchanges WHERE roomId=?', room.id)
      appendMessage(sql, room, me.id, '本次微信交换已结束')
    }
  } else {
    sql.run('DELETE FROM chat_blocks WHERE blockerId=? AND blockedId=?', me.id, id)
  }
  return { [chatAudience]: [me.id, id] }
}

function reportMessage(sql, me, input, notify, now, admins) {
  const { kind, messageId } = input
  check(Number.isSafeInteger(messageId) && messageId > 0, '无效的消息编号')
  const reason = text(input.reason, '举报原因', 200)
  const room = locate(sql, me, kind, text(input.targetId, '会话对象', 80), false)
  check(
    room && sql.get('SELECT 1 FROM chat_audience WHERE roomId=? AND userId=?', room.id, me.id),
    '当前无法访问此会话',
    403,
  )
  const key = [room.id, messageId]
  const message = sql.get(
    `SELECT m.senderId FROM chat_messages m
      LEFT JOIN chat_readers c ON c.roomId=m.roomId AND c.userId=?
      WHERE m.roomId=? AND m.id=? AND m.id>coalesce(c.since,0) AND m.type='text'
        AND NOT EXISTS (SELECT 1 FROM chat_removed d WHERE d.roomId=m.roomId AND d.messageId=m.id)`,
    me.id,
    ...key,
  )
  check(message, '消息不存在或已不可见', 404)
  check(message.senderId !== me.id, '不能举报自己的消息')
  check(
    !sql.get('SELECT 1 FROM chat_reports WHERE roomId=? AND messageId=? AND reporterId=?', ...key, me.id),
    '你已举报过这条消息',
    409,
  )
  sql.run(
    'INSERT INTO chat_reports(id,roomId,messageId,reporterId,reason,createdAt) VALUES(?,?,?,?,?,?)',
    randomUUID(),
    ...key,
    me.id,
    reason,
    now,
  )
  for (const admin of admins) notify(sql, admin, '收到聊天举报，请在社区管理的「举报处理」中查看')
  return { [chatAudience]: [me.id, ...admins] }
}

function resolveChatReport(sql, me, input, notify, admins) {
  check(me.role === 'admin', '仅管理员可操作', 403)
  const { remove } = input
  check(typeof remove === 'boolean', '请选择处理方式')
  const report = sql.get(
    `SELECT p.roomId,p.messageId,m.senderId FROM chat_reports p
      JOIN chat_messages m ON m.roomId=p.roomId AND m.id=p.messageId
      WHERE p.id=? AND p.resolved=0`,
    text(input.reportId, '举报编号', 80),
  )
  check(report, '举报已处理或不存在', 409)
  const key = [report.roomId, report.messageId]
  const audience = new Set(admins)
  for (const { reporterId } of sql.all(
    'SELECT reporterId FROM chat_reports WHERE roomId=? AND messageId=? AND resolved=0',
    ...key,
  )) {
    audience.add(reporterId)
    notify(
      sql,
      reporterId,
      remove ? '聊天举报已处理，相关消息已移除' : '管理员已核查你的聊天举报，保留了相关消息',
    )
  }
  // Keep the unique receipt for deduplication, discard the reason once closed.
  sql.run("UPDATE chat_reports SET resolved=1,reason='' WHERE roomId=? AND messageId=?", ...key)
  if (remove) {
    sql.run('INSERT INTO chat_removed(roomId,messageId) VALUES(?,?)', ...key)
    sql.run("UPDATE chat_messages SET body='该消息已移除' WHERE roomId=? AND id=?", ...key)
    notify(sql, report.senderId, '管理员已移除你的一条聊天消息')
    audience.add(report.senderId)
    for (const { userId } of sql.all(
      `SELECT a.userId FROM chat_audience a LEFT JOIN chat_readers c ON c.roomId=a.roomId AND c.userId=a.userId
       WHERE a.roomId=? AND coalesce(c.since,0)<?`,
      ...key,
    ))
      audience.add(userId)
  }
  return { [chatAudience]: [...audience] }
}

export function safetyAction(sql, me, input, notify, now) {
  check(me.active, '成员资格已停用', 403)
  if (input.type === 'blockMember') return blockMember(sql, me, input)
  const admins = sql.all("SELECT id FROM community_members WHERE role='admin' AND active=1").map((x) => x.id)
  if (input.type === 'reportMessage') return reportMessage(sql, me, input, notify, now, admins)
  check(input.type === 'resolveChatReport', '无效的聊天操作')
  return resolveChatReport(sql, me, input, notify, admins)
}

// Resolve just one level, relative to the viewer's membership (not the page
// cursor). Never store or trust a copy of the quoted text.
const visibleOriginal = `o.type='text' AND o.id>? AND NOT EXISTS (
  SELECT 1 FROM chat_removed h WHERE h.roomId=o.roomId AND h.messageId=o.id)`

// Match the original sender before anonymizing removed rows. Only that
// sender can reconcile a queued message with its server-side placeholder.
const selectMessage = `SELECT m.id,CASE WHEN d.messageId IS NULL THEN m.senderId ELSE '' END AS senderId,
  CASE WHEN d.messageId IS NULL THEN m.body ELSE '该消息已移除' END AS body,
  m.createdAt,m.type,d.messageId IS NOT NULL AS removed,
  CASE WHEN m.senderId=? AND m.type='text' THEN m.clientId END AS clientId,
  x.replyTo,x.mentionId,o.senderId AS replySenderId,o.body AS replyBody
  FROM chat_messages m LEFT JOIN chat_removed d ON d.roomId=m.roomId AND d.messageId=m.id
  LEFT JOIN chat_message_context x ON x.roomId=m.roomId AND x.messageId=m.id
  LEFT JOIN chat_messages o ON o.roomId=m.roomId AND o.id=x.replyTo AND d.messageId IS NULL
    AND ${visibleOriginal}`

function formatMessage(message) {
  if (message.replySenderId != null)
    message.reply = { id: message.replyTo, senderId: message.replySenderId, body: message.replyBody }
  delete message.replyTo
  delete message.replySenderId
  delete message.replyBody
  if (message.removed || message.mentionId == null) delete message.mentionId
  if (message.removed) message.removed = true
  else delete message.removed
  if (message.clientId == null) delete message.clientId
  return message
}

function receipt(message, echo) {
  return echo === true && message.type === 'text' ? { id: message.id, message } : { id: message.id }
}

const clientIdPattern = /^[\w-]{8,80}$/

// A committed message can be outside this history page or already removed.
// Match only the caller's receipts within the current membership.
function matchedIds(sql, room, me, since, pendingIds) {
  check(Array.isArray(pendingIds) && pendingIds.length <= 50, '待确认消息列表无效')
  for (const id of pendingIds) check(typeof id === 'string' && clientIdPattern.test(id), '无效的消息标识')
  if (!room || !pendingIds.length) return []
  // Probe the unique (roomId, senderId, clientId) index once per pending ID.
  const matches = sql.all(
    `SELECT p.value AS clientId FROM json_each(?) p WHERE EXISTS (
      SELECT 1 FROM chat_messages m WHERE m.roomId=? AND m.senderId=? AND m.clientId=p.value
        AND m.id>? AND m.type='text'
    ) ORDER BY p.key`,
    JSON.stringify([...new Set(pendingIds)]),
    room.id,
    me.id,
    since,
  )
  return matches.map((row) => row.clientId)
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
        `${selectMessage}
        WHERE m.roomId=? AND m.id>? AND m.id<? ORDER BY m.id ${forward ? 'ASC' : 'DESC'} LIMIT 31`,
        input.echo === true ? me.id : null,
        since,
        room.id,
        Math.max(since, after ?? 0),
        before ?? Number.MAX_SAFE_INTEGER,
      )
    : []
  const hasMore = messages.length > 30
  if (hasMore) messages.pop()
  if (!forward) messages.reverse()
  for (const message of messages) formatMessage(message)
  const chat = {
    messages,
    hasMore,
    memberIds,
    since,
    joinVersion: reader?.joinVersion ?? 0,
    lastId: room?.lastId ?? 0,
  }
  // Capture the unread boundary in the same transaction as the first page.
  // It can precede every message in this page, even when they are all mine.
  if (input.context === true && before === undefined && after === undefined) {
    const through = Math.max(since, reader?.readThrough ?? 0)
    const first =
      room &&
      room.lastId > through &&
      sql.get(
        `SELECT u.id FROM chat_messages u WHERE u.roomId=? AND u.id>? AND u.senderId<>?
       AND ${notRemoved} ORDER BY u.id LIMIT 1`,
        room.id,
        through,
        me.id,
      )
    chat.firstUnreadId = first?.id ?? 0
  }
  if (input.echo === true && input.pendingIds !== undefined)
    chat.matchedIds = matchedIds(sql, room, me, since, input.pendingIds)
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

function setPreferences(sql, room, me, reader, input) {
  check(room.entryId || room.lastId > 0, '会话不存在', 404)
  const { pinned, muted } = input
  check(
    (pinned !== undefined || muted !== undefined) &&
      (pinned === undefined || typeof pinned === 'boolean') &&
      (muted === undefined || typeof muted === 'boolean'),
    '无效的会话设置',
  )
  const chat = { pinned: pinned ?? !!reader?.pinned, muted: muted ?? !!reader?.muted }
  // A legacy member may not have a read cursor yet. Never advance it here.
  if (!reader) sql.run('INSERT INTO chat_readers(roomId,userId) VALUES(?,?)', room.id, me.id)
  sql.run(
    `INSERT INTO chat_preferences(roomId,userId,joinVersion,pinned,muted) VALUES(?,?,?,?,?)
     ON CONFLICT(roomId,userId) DO UPDATE SET
       joinVersion=excluded.joinVersion,pinned=excluded.pinned,muted=excluded.muted`,
    room.id,
    me.id,
    reader?.joinVersion ?? 0,
    Number(chat.pinned),
    Number(chat.muted),
  )
  return { chat, recipients: [me.id] }
}

function send(sql, room, me, since, memberIds, input) {
  const body = text(input.body, '消息', 1000)
  const clientId = text(input.clientId, '消息标识', 80)
  check(clientId === input.clientId && clientIdPattern.test(clientId), '无效的消息标识')
  const { replyTo, mentionId } = input
  if (input.op === 'sendContext')
    check(replyTo !== undefined || mentionId !== undefined, '请选择引用消息或提醒成员')
  if (replyTo !== undefined) check(Number.isSafeInteger(replyTo) && replyTo > 0, '引用的消息已不可用', 422)
  if (mentionId !== undefined) check(typeof mentionId === 'string', '无法提醒该成员', 422)
  // Match the committed identifiers before checking their current availability.
  // Removal of a quoted message or a member leaving must not cause a resend.
  const existing = sql.get(
    `${selectMessage} WHERE m.roomId=? AND m.senderId=? AND m.clientId=?`,
    me.id,
    since,
    room.id,
    me.id,
    clientId,
  )
  if (existing) {
    check(
      existing.id > since &&
        existing.body === body &&
        existing.replyTo === (replyTo ?? null) &&
        existing.mentionId === (mentionId ?? null),
      '消息标识已使用，请重新发送',
      409,
    )
    return { chat: receipt(formatMessage(existing), input.echo) }
  }
  let reply
  if (replyTo !== undefined) {
    reply = sql.get(
      `SELECT o.id,o.senderId,o.body FROM chat_messages o
       WHERE o.roomId=? AND o.id=? AND ${visibleOriginal}`,
      room.id,
      replyTo,
      since,
    )
    check(reply, '引用的消息已不可用', 422)
  }
  if (mentionId !== undefined)
    check(
      room.entryId && mentionId !== me.id && memberIds.includes(mentionId) && !blocked(sql, me.id, mentionId),
      '无法提醒该成员',
      422,
    )
  const message = appendMessage(sql, room, me.id, body, clientId)
  if (reply || mentionId) {
    sql.run(
      'INSERT INTO chat_message_context(roomId,messageId,replyTo,mentionId) VALUES(?,?,?,?)',
      room.id,
      message.id,
      replyTo ?? null,
      mentionId ?? null,
    )
    if (reply) message.reply = { ...reply }
    if (mentionId) message.mentionId = mentionId
  }
  return { chat: receipt(message, input.echo), recipients: memberIds }
}

// The HTTP caller owns the transaction and strips recipients from the response.
export function chatRequest(sql, authorization, input) {
  const { me } = currentSession(sql, authorization)
  check(me.active, '成员资格已停用', 403)
  const { kind } = input
  // Older servers reject this operation instead of silently dropping context.
  const op = input.op === 'sendContext' ? 'send' : input.op
  const target = text(input.targetId, '会话对象', 80)
  check(
    ['list', 'send', 'read', 'prefs', 'request', 'accept', 'decline', 'withdraw', 'reveal'].includes(op),
    '不支持的聊天操作',
  )
  check(kind === 'direct' || ['list', 'send', 'read', 'prefs'].includes(op), '只能在私聊中交换微信', 403)
  const room = locate(sql, me, kind, target, op === 'send' || op === 'request')
  const memberIds = room
    ? sql.all('SELECT userId FROM chat_audience WHERE roomId=?', room.id).map((x) => x.userId)
    : [me.id, target]
  check(memberIds.includes(me.id), '你已不在活动群中，或活动已取消', 403)
  const reader =
    room &&
    sql.get(
      `SELECT c.since,c.readThrough,c.joinVersion,p.pinned,p.muted FROM chat_readers c
       LEFT JOIN chat_preferences p ON p.roomId=c.roomId AND p.userId=c.userId AND p.joinVersion=c.joinVersion
       WHERE c.roomId=? AND c.userId=?`,
      room.id,
      me.id,
    )
  const since = reader?.since ?? 0
  const exchange =
    room && kind === 'direct' && sql.get('SELECT * FROM chat_exchanges WHERE roomId=?', room.id)
  if (op === 'list') return list(sql, room, me, reader, input, memberIds, exchange)
  check(room, '会话不存在', 404)
  // Older clients omit joinVersion. Updated clients bind delayed writes to
  // the membership that was active when the conversation was opened.
  if (kind === 'event' && input.joinVersion !== undefined)
    check(input.joinVersion === (reader?.joinVersion ?? 0), '入群状态已更新，请刷新会话', 409)
  if (op === 'prefs') return setPreferences(sql, room, me, reader, input)
  if (op === 'send') return send(sql, room, me, since, memberIds, input)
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
  const body = exchangeAction(sql, room, me, input, exchange)
  const message = appendMessage(sql, room, me.id, body)
  return { chat: receipt(message, input.echo), recipients: memberIds }
}
