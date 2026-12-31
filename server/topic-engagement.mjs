import { check, text } from './input.mjs'
import { digest } from './access.mjs'

// Keep per-viewer relationships separate from the public topic and its edit revision.
// Old clients can still write ordinary posts and update the original progress history.
export const engagementSchema = `
  CREATE TABLE IF NOT EXISTS post_receipts (
    authorId TEXT NOT NULL REFERENCES members, clientPostId TEXT NOT NULL,
    entryId TEXT UNIQUE REFERENCES entries ON DELETE SET NULL, fingerprint TEXT NOT NULL,
    PRIMARY KEY(authorId,clientPostId)
  );
  CREATE TABLE IF NOT EXISTS topic_details (
    entryId TEXT PRIMARY KEY REFERENCES entries ON DELETE CASCADE, updatedAt INTEGER NOT NULL,
    summary TEXT, handlerId TEXT REFERENCES members, acceptedId TEXT UNIQUE REFERENCES comments ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS topic_auto_reopens (
    id INTEGER PRIMARY KEY, entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE,
    afterId INTEGER NOT NULL, createdAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS topic_follows (
    entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE,
    userId TEXT NOT NULL REFERENCES members, mode TEXT NOT NULL CHECK(mode IN ('progress','result')),
    PRIMARY KEY(entryId,userId)
  );
  CREATE INDEX IF NOT EXISTS topic_follows_by_user ON topic_follows(userId);
  CREATE TABLE IF NOT EXISTS topic_responses (
    entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE, userId TEXT NOT NULL REFERENCES members,
    createdAt INTEGER NOT NULL, PRIMARY KEY(entryId,userId)
  );
  CREATE INDEX IF NOT EXISTS topic_responses_by_user ON topic_responses(userId);
`

// A deliberate second post has a fresh client ID. Retries must also match the media.
// Append video only when present to preserve existing receipts byte-for-byte.
export function postReceipt(sql, entry, uploads, clientId, video) {
  if (clientId === undefined) return
  check(
    entry.kind !== 'event' && typeof clientId === 'string' && /^[a-zA-Z0-9_-]{16,80}$/.test(clientId),
    '发布编号无效',
  )
  const fingerprint = digest(
    JSON.stringify([
      entry.kind,
      entry.topic?.type,
      entry.title,
      entry.body,
      entry.category,
      uploads.map((file) => [file.mime, digest(file.data)]),
      ...(video ? [digest(video)] : []),
    ]),
  )
  const old = sql.get(
    'SELECT entryId,fingerprint FROM post_receipts WHERE authorId=? AND clientPostId=?',
    entry.authorId,
    clientId,
  )
  if (old) {
    check(old.entryId && old.fingerprint === fingerprint, '原发布内容已变更或移除，请重新核对', 409)
    return { entryId: old.entryId }
  }
  return { fingerprint }
}

export function attachEngagement(sql, byId, userId) {
  for (const row of sql.all(
    'SELECT entryId,clientPostId FROM post_receipts WHERE authorId=? AND entryId IS NOT NULL',
    userId,
  )) {
    const entry = byId.get(row.entryId)
    if (entry) entry.clientPostId = row.clientPostId
  }
  function view(id) {
    const entry = byId.get(id)
    if (!entry) return {}
    return (entry.engagement ??= {})
  }
  for (const { entryId, updatedAt, summary, handlerId, acceptedId } of sql.all(
    'SELECT * FROM topic_details',
  )) {
    const detail = view(entryId)
    detail.updatedAt = updatedAt
    if (summary) detail.summary = summary
    if (handlerId) detail.handlerId = handlerId
    if (acceptedId) detail.acceptedId = acceptedId
  }
  for (const { entryId, mode } of sql.all('SELECT entryId,mode FROM topic_follows WHERE userId=?', userId))
    view(entryId).follow = mode
  for (const { entryId } of sql.all('SELECT entryId FROM topic_responses WHERE userId=?', userId))
    view(entryId).responded = true
  for (const { entryId, total } of sql.all(
    'SELECT entryId,count(*) AS total FROM topic_responses GROUP BY entryId',
  ))
    view(entryId).responseCount = total
  // Intentionally no administrator exception. Nobody sees a list of feedback reporters.
  for (const row of sql.all(
    `SELECT r.entryId,r.userId FROM topic_responses r
       JOIN entries e ON e.id=r.entryId JOIN topics t ON t.entryId=e.id
       WHERE e.authorId=? AND t.type='recruit' ORDER BY r.createdAt,r.rowid`,
    userId,
  )) {
    ;(view(row.entryId).interestIds ??= []).push(row.userId)
  }
}

export function canContact(sql, a, b) {
  return !!sql.get(
    `SELECT 1 FROM members m WHERE m.id=? AND m.active=1 AND NOT EXISTS (
     SELECT 1 FROM chat_blocks WHERE (blockerId=? AND blockedId=m.id) OR (blockedId=? AND blockerId=m.id))`,
    b,
    a,
    a,
  )
}
function ensureContact(sql, a, b) {
  check(canContact(sql, a, b), '当前无法与该成员互动', 403)
}

// One write revision produces at most one delivery to each active recipient, even
// when the author, the selected answerer and a follower overlap. No comment bodies in alerts.
export function notifyTopic(
  sql,
  entry,
  actor,
  notify,
  event,
  { result = false, answerer, system = false } = {},
) {
  const users = sql.all(
    `SELECT m.id FROM members m LEFT JOIN topic_follows f ON f.userId=m.id AND f.entryId=?
    WHERE m.active=1 AND m.id<>? AND (m.id=? OR m.id=? OR f.mode='progress' OR (f.mode='result' AND ?=1))
    AND NOT EXISTS(SELECT 1 FROM chat_blocks b WHERE
      (b.blockerId=m.id AND b.blockedId IN (?,?)) OR (b.blockedId=m.id AND b.blockerId IN (?,?)))`,
    entry.id,
    actor,
    entry.authorId,
    answerer ?? null,
    Number(result),
    actor,
    entry.authorId,
    actor,
    entry.authorId,
  )
  for (const { id } of users) {
    const who = id === entry.authorId ? '你的话题' : id === answerer ? '你回答的话题' : '你关注的话题'
    notify(sql, id, who + '「' + entry.title + '」' + event, entry.id, false, system ? undefined : actor)
  }
}

function subscribe(sql, entry, me, mode) {
  check(['result', 'progress', 'off'].includes(mode), '请选择提醒方式')
  if (mode === 'off') {
    sql.run('DELETE FROM topic_follows WHERE entryId=? AND userId=?', entry.id, me.id)
    return
  }
  ensureContact(sql, me.id, entry.authorId)
  sql.run(
    `INSERT INTO topic_follows VALUES(?,?,?) ON CONFLICT(entryId,userId) DO UPDATE SET mode=excluded.mode`,
    entry.id,
    me.id,
    mode,
  )
}

function respond(sql, me, entry, topic, enabled, now, notify) {
  check(typeof enabled === 'boolean' && ['feedback', 'recruit'].includes(topic?.type), '该话题不支持回应')
  check(entry.authorId !== me.id, '不能回应自己发起的话题', 403)
  if (!enabled) {
    sql.run('DELETE FROM topic_responses WHERE entryId=? AND userId=?', entry.id, me.id)
    return
  }
  ensureContact(sql, me.id, entry.authorId)
  check(!['resolved', 'closed'].includes(topic.status), '这条话题已结束', 409)
  if (sql.get('SELECT 1 FROM topic_responses WHERE entryId=? AND userId=?', entry.id, me.id)) return
  sql.run('INSERT INTO topic_responses VALUES(?,?,?)', entry.id, me.id, now)
  if (topic.type === 'feedback') {
    sql.run("INSERT OR IGNORE INTO topic_follows VALUES(?,?,'result')", entry.id, me.id)
  } else {
    // A generic unread alert can cover several requests. The live list is the only
    // source of names and is redacted immediately on withdrawal or blocking.
    const message = '你的招募「' + entry.title + '」收到新意向，去看看吧'
    if (
      !sql.get(
        'SELECT 1 FROM notices WHERE userId=? AND entryId=? AND read=0 AND text=?',
        entry.authorId,
        entry.id,
        message,
      )
    )
      notify(sql, entry.authorId, message, entry.id)
  }
}

export function recordTopicChange(sql, entryId, now) {
  sql.run(
    `INSERT INTO topic_details(entryId,updatedAt) VALUES(?,?)
    ON CONFLICT(entryId) DO UPDATE SET updatedAt=excluded.updatedAt`,
    entryId,
    now,
  )
}
function progress(sql, entry, actor, status, note, now) {
  sql.run('UPDATE topics SET status=?,version=version+1 WHERE entryId=?', status, entry.id)
  sql.run(
    'INSERT INTO topic_updates(entryId,actorId,status,note,createdAt) VALUES(?,?,?,?,?)',
    entry.id,
    actor,
    status,
    note,
    now,
  )
  recordTopicChange(sql, entry.id, now)
}

export function handleEngagement(sql, me, entry, input, now, notify) {
  check(entry.kind === 'topic', '仅支持社区话题')
  if (input.type === 'topicFollow') return subscribe(sql, entry, me, input.mode)
  const topic = sql.get('SELECT * FROM topics WHERE entryId=?', entry.id)
  if (input.type === 'topicRespond') return respond(sql, me, entry, topic, input.enabled, now, notify)
  if (input.type === 'topicClaim') check(me.role === 'admin', '仅管理员可以认领反馈', 403)
  else check(me.id === entry.authorId, '仅话题作者可以操作', 403)
  check(input.version === (topic?.version ?? 0), '话题有新变化，请核对后再操作', 409)
  const current = sql.get('SELECT * FROM topic_details WHERE entryId=?', entry.id)
  if (input.type === 'topicSummary') {
    check(!topic || topic.type === 'discussion', '仅日常讨论可补充小结')
    const summary = text(input.summary, '讨论小结', 500)
    if (current?.summary === summary) return
    sql.run(
      `INSERT INTO topics(entryId,type,version) VALUES(?,'discussion',1)
      ON CONFLICT(entryId) DO UPDATE SET version=version+1`,
      entry.id,
    )
    recordTopicChange(sql, entry.id, now)
    sql.run('UPDATE topic_details SET summary=? WHERE entryId=?', summary, entry.id)
    return notifyTopic(sql, entry, me.id, notify, '更新了讨论小结', { result: true })
  }
  if (input.type === 'topicClaim') {
    check(topic?.type === 'feedback' && typeof input.claimed === 'boolean', '请选择反馈处理方式')
    check(topic.status !== 'resolved', '已解决的反馈不能认领', 409)
    check(
      input.claimed ? !current?.handlerId : current?.handlerId === me.id,
      '处理人已变化，请刷新后重试',
      409,
    )
    const note = input.claimed ? '已认领，正在跟进' : '已释放认领，等待其他管理员跟进'
    progress(sql, entry, me.id, 'processing', note, now)
    sql.run('UPDATE topic_details SET handlerId=? WHERE entryId=?', input.claimed ? me.id : null, entry.id)
    return notifyTopic(sql, entry, me.id, notify, input.claimed ? '已有管理员认领' : '已释放认领')
  }
  check(input.type === 'topicAccept' && topic?.type === 'help', '仅互助问答可以采纳回答')
  const accepting = input.commentId !== ''
  let answer
  if (accepting) {
    const commentId = text(input.commentId, '回答编号', 80)
    answer = sql.get('SELECT id,authorId FROM comments WHERE entryId=? AND id=?', entry.id, commentId)
    check(answer, '回答不存在或已删除', 404)
    check(answer.authorId !== me.id, '不能采纳自己的回答', 403)
    ensureContact(sql, me.id, answer.authorId)
    if (current?.acceptedId === answer.id) return
  } else check(current?.acceptedId, '目前没有已采纳的回答', 409)
  const note = accepting ? '已采纳回答' : '已取消采纳，重新征求解答'
  progress(sql, entry, me.id, accepting ? 'resolved' : 'seeking', note, now)
  sql.run('UPDATE topic_details SET acceptedId=? WHERE entryId=?', answer?.id ?? null, entry.id)
  notifyTopic(sql, entry, me.id, notify, note, { result: true, answerer: answer?.authorId })
}

// Called before the comment FK is detached, also for batch deletion on account closure.
export function removeAccepted(sql, actor, notify, now, commentId) {
  const matches = sql.all(
    `SELECT e.id,e.title,e.authorId FROM topic_details d
    JOIN comments c ON c.id=d.acceptedId JOIN entries e ON e.id=d.entryId
    WHERE ` + (commentId ? 'c.id=?' : 'c.authorId=?'),
    commentId || actor,
  )
  for (const entry of matches) {
    const note = '采纳的回答已移除，问题重新开放'
    // A system transition cannot be attributed to the departing account. Order
    // it after the last change even when two operations share the same millisecond.
    sql.run("UPDATE topics SET status='seeking',version=version+1 WHERE entryId=?", entry.id)
    sql.run(
      `INSERT INTO topic_auto_reopens(entryId,afterId,createdAt)
      SELECT ?,COALESCE(MAX(id),0),? FROM topic_updates WHERE entryId=?`,
      entry.id,
      now,
      entry.id,
    )
    recordTopicChange(sql, entry.id, now)
    sql.run('UPDATE topic_details SET acceptedId=NULL WHERE entryId=?', entry.id)
    // Account closure erases public associations. The actor is not named in this alert.
    if (notify) notifyTopic(sql, entry, actor, notify, '的' + note, { result: true, system: true })
  }
}

export function clearTopicRelations(sql, user, peer, closing = false) {
  for (const table of ['topic_follows', 'topic_responses']) {
    // Blocking must not change an anonymous feedback tally. Remove contactable
    // relationships only. Account closure still erases all personal data.
    const scope =
      table === 'topic_responses' && !closing
        ? "entryId IN (SELECT entryId FROM topics WHERE type='recruit') AND "
        : ''
    if (peer) {
      sql.run(
        `DELETE FROM ${table} WHERE ${scope}(
        (userId=? AND entryId IN (SELECT id FROM entries WHERE authorId=?)) OR
        (userId=? AND entryId IN (SELECT id FROM entries WHERE authorId=?)))`,
        user,
        peer,
        peer,
        user,
      )
    } else {
      sql.run(
        `DELETE FROM ${table} WHERE ${scope}(userId=? OR entryId IN
        (SELECT id FROM entries WHERE authorId=?))`,
        user,
        user,
      )
    }
  }
}
