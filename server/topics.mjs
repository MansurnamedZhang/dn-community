import { notifyTopic, recordTopicChange } from './topic-engagement.mjs'
import { check, text } from './input.mjs'
import { canUpdateTopic, nextTopicStatuses, topicStatusLabels } from '../src/lib/topics.ts'

// An ordinary discussion needs no row until first pinned, including all pre-existing posts.
export const topicSchema = `
  CREATE TABLE IF NOT EXISTS topics (
    entryId TEXT PRIMARY KEY REFERENCES entries ON DELETE CASCADE,
    type TEXT NOT NULL, status TEXT,
    version INTEGER NOT NULL DEFAULT 0, pinnedAt INTEGER,
    CHECK (
      (type='discussion' AND status IS NULL) OR
      (status IS NOT NULL AND (
        (type='feedback' AND status IN ('pending','processing','resolved')) OR
        (type='help' AND status IN ('seeking','resolved')) OR
        (type='recruit' AND status IN ('recruiting','closed'))
      ))
    )
  );
  CREATE TABLE IF NOT EXISTS topic_updates (
    id INTEGER PRIMARY KEY, entryId TEXT NOT NULL REFERENCES topics(entryId) ON DELETE CASCADE,
    actorId TEXT NOT NULL REFERENCES members, status TEXT NOT NULL, note TEXT NOT NULL, createdAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS topic_updates_by_entry ON topic_updates(entryId);
`

function appendUpdate(sql, entryId, actorId, status, note, now) {
  sql.run(
    'INSERT INTO topic_updates(entryId,actorId,status,note,createdAt) VALUES(?,?,?,?,?)',
    entryId,
    actorId,
    status,
    note,
    now,
  )
}

export function insertTopic(sql, entryId, topic) {
  sql.run(
    'INSERT INTO topics(entryId,type,status,version,pinnedAt) VALUES(?,?,?,?,?)',
    entryId,
    topic.type,
    topic.status ?? null,
    topic.version,
    topic.pinnedAt ?? null,
  )
  for (const update of topic.updates) {
    appendUpdate(sql, entryId, update.actorId, update.status, update.note, update.createdAt)
  }
}

export function attachTopics(sql, byId) {
  for (const { entryId, type, status, version, pinnedAt } of sql.all('SELECT * FROM topics')) {
    if (!byId.has(entryId)) continue
    byId.get(entryId).topic = {
      type,
      version,
      updates: [],
      ...(status !== null && { status }),
      ...(pinnedAt !== null && { pinnedAt }),
    }
  }
  // Negative IDs mark automatic reopenings. All ordinary update IDs remain unchanged.
  for (const { entryId, ...update } of sql.all(`SELECT id,entryId,actorId,status,note,createdAt FROM (
    SELECT *,id AS sortId,0 AS automatic FROM topic_updates
    UNION ALL SELECT -id,entryId,'','seeking','采纳的回答已移除，问题重新开放',createdAt,afterId,id FROM topic_auto_reopens
    ) ORDER BY sortId,automatic`)) {
    byId.get(entryId)?.topic?.updates.push(update)
  }
}

export function notifyFeedback(sql, entry, notify) {
  for (const { id } of sql.all(
    "SELECT id FROM community_members WHERE role='admin' AND active=1 AND id<>?",
    entry.authorId,
  ))
    notify(sql, id, `收到新反馈「${entry.title}」，请查看并跟进`, entry.id)
}

const maxPins = 3

// All reads and writes run in the caller's single write transaction (SQLite or Durable Object).
export function handleTopic(sql, me, entry, input, now, notify) {
  check(entry.kind === 'topic', '仅支持社区话题')
  const topic = sql.get('SELECT * FROM topics WHERE entryId=?', entry.id)
  if (input.type === 'topicPin') {
    check(me.role === 'admin', '仅管理员可置顶或取消置顶', 403)
    check(typeof input.pinned === 'boolean', '请选择置顶状态')
  } else {
    check(topic?.status, '日常讨论没有待更新的进度')
    check(canUpdateTopic({ ...entry, topic }, me), '你没有权限更新此话题的进度', 403)
  }
  check(input.version === (topic?.version ?? 0), '话题有新变化，请查看最新状态后再操作', 409)
  if (input.type === 'topicPin') {
    check(Boolean(topic?.pinnedAt) !== input.pinned, '置顶状态已变化，请刷新后重试', 409)
    let pinnedAt = null
    if (input.pinned) {
      const { count, last } = sql.get(
        'SELECT count(*) AS count, max(pinnedAt) AS last FROM topics WHERE pinnedAt IS NOT NULL',
      )
      check(count < maxPins, `最多置顶 ${maxPins} 条话题，请先取消一条置顶`, 409)
      pinnedAt = Math.max(now, (last ?? 0) + 1)
    }
    if (!topic) insertTopic(sql, entry.id, { type: 'discussion', version: 1, pinnedAt, updates: [] })
    else sql.run('UPDATE topics SET pinnedAt=?,version=version+1 WHERE entryId=?', pinnedAt, entry.id)
    return
  }

  const { status } = input
  const changed = status !== topic.status
  check(!changed || nextTopicStatuses(topic.type, topic.status).includes(status), '无法变更为此状态')
  const note = text(input.note, '进展说明', 200, !changed)
  sql.run('UPDATE topics SET status=?,version=version+1 WHERE entryId=?', status, entry.id)
  appendUpdate(sql, entry.id, me.id, status, note, now)
  recordTopicChange(sql, entry.id, now)
  if (changed && status === 'seeking')
    sql.run('UPDATE topic_details SET acceptedId=NULL WHERE entryId=?', entry.id)
  if (changed && status === 'resolved' && topic.type === 'feedback')
    sql.run('UPDATE topic_details SET handlerId=NULL WHERE entryId=?', entry.id)
  const message = changed ? '已更新为「' + topicStatusLabels[status] + '」' : '有新进展'
  const terminal = (value) => value === 'resolved' || value === 'closed'
  notifyTopic(sql, entry, me.id, notify, message, {
    result: changed && (terminal(topic.status) || terminal(status)),
  })
}
