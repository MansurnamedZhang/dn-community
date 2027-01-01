import { signImage } from './image-access.mjs'
import { videoSchema, attachVideos } from './video.mjs'
import { imageIndexSchema } from './image-index.mjs'
import { imageMirrorSchema } from './image-mirror.mjs'
import { listingSchema, listingsFor } from './listings.mjs'
import { feeSchema, attachFees, releasedTitleFallback } from './event-fees.mjs'
import { chatSchema, chatSummaries, safetySnapshot } from './chat.mjs'
import { closureSchema } from './account-closure.mjs'
import { engagementSchema, attachEngagement } from './topic-engagement.mjs'
import { topicSchema, attachTopics, insertTopic } from './topics.mjs'
import { badgeSchema, attachBadges } from './member-badges.mjs'
import { eventControlSchema, attachEventControls, lockEventFee } from './event-management.mjs'
import { blockedEvents, viewerParams } from './event-access.mjs'
import { programSchema } from './event-content.mjs'
import { attachPrograms } from './event-program.mjs'
import { identitySchema } from './identity-schema.mjs'
import { staffSchema } from './staff.mjs'
import { identitySession } from './access.mjs'
import { check } from './input.mjs'

export const schema = `
  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK(id = 1), announcement TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('member','admin')), active INTEGER NOT NULL,
    bio TEXT NOT NULL, tags TEXT NOT NULL, offer TEXT NOT NULL, seek TEXT NOT NULL
  );
  ${staffSchema}
  ${badgeSchema}
  ${closureSchema}
  CREATE TABLE IF NOT EXISTS sessions (
    hash TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES members, expires INTEGER NOT NULL,
    imageKey BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS web_accounts (
    memberId TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    salt TEXT NOT NULL, passwordHash TEXT NOT NULL, backupHash TEXT UNIQUE,
    revision TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS web_devices (
    hash TEXT PRIMARY KEY REFERENCES sessions(hash) ON DELETE CASCADE,
    label TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, memberId TEXT REFERENCES members);
  CREATE TABLE IF NOT EXISTS access_codes (
    hash TEXT PRIMARY KEY, purpose TEXT NOT NULL, memberId TEXT REFERENCES members, expires INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS access_code_by_member ON access_codes(memberId, purpose);
  CREATE INDEX IF NOT EXISTS sessions_by_member ON sessions(userId);
  ${identitySchema}
  CREATE TABLE IF NOT EXISTS agent_keys (
    id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES members ON DELETE CASCADE,
    hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, scopes TEXT NOT NULL,
    createdAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL, lastUsedAt INTEGER
  );
  CREATE INDEX IF NOT EXISTS agent_keys_by_member ON agent_keys(userId,expiresAt);
  CREATE TABLE IF NOT EXISTS agent_key_controls (
    keyId TEXT PRIMARY KEY REFERENCES agent_keys(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, paused INTEGER NOT NULL, previewOnly INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_history (
    userId TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, keyId TEXT NOT NULL,
    name TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_history_by_member ON agent_history(userId,at);
  CREATE INDEX IF NOT EXISTS agent_history_expiry ON agent_history(at);
  CREATE TABLE IF NOT EXISTS agent_issue_requests (
    requestHash TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_issue_expiry ON agent_issue_requests(expiresAt);
  CREATE TABLE IF NOT EXISTS agent_issue_ids (
    requestHash TEXT PRIMARY KEY REFERENCES agent_issue_requests(requestHash) ON DELETE CASCADE,
    keyId TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_receipts (
    keyId TEXT NOT NULL REFERENCES agent_keys ON DELETE CASCADE,
    requestHash TEXT NOT NULL, signature TEXT NOT NULL, result TEXT NOT NULL,
    expiresAt INTEGER NOT NULL, PRIMARY KEY(keyId,requestHash)
  );
  CREATE INDEX IF NOT EXISTS agent_receipts_expiry ON agent_receipts(expiresAt);
  CREATE TABLE IF NOT EXISTS entries (
    id TEXT PRIMARY KEY, authorId TEXT NOT NULL REFERENCES members,
    kind TEXT NOT NULL CHECK(kind IN ('event','topic','note')),
    category TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    createdAt INTEGER NOT NULL, images TEXT NOT NULL,
    startsAt INTEGER, deadline INTEGER, location TEXT, capacity INTEGER, cancelled INTEGER
  );
  CREATE TABLE IF NOT EXISTS post_edits (
    entryId TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    postVersion INTEGER NOT NULL DEFAULT 0, editedAt INTEGER NOT NULL
  );
  ${topicSchema}
  ${videoSchema}
  ${listingSchema}
  ${feeSchema}
  CREATE TABLE IF NOT EXISTS images (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE,
    mime TEXT NOT NULL, data BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS images_by_entry ON images(entryId);
  ${imageIndexSchema}
  ${imageMirrorSchema}
  CREATE TABLE IF NOT EXISTS likes (
    entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE,
    userId TEXT NOT NULL REFERENCES members, PRIMARY KEY(entryId, userId)
  );
  CREATE TABLE IF NOT EXISTS attendees (
    entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE,
    userId TEXT NOT NULL REFERENCES members, PRIMARY KEY(entryId, userId)
  );
  ${chatSchema}
  ${eventControlSchema}
  ${programSchema}
  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE,
    authorId TEXT NOT NULL REFERENCES members, body TEXT NOT NULL, createdAt INTEGER NOT NULL,
    replyTo TEXT REFERENCES comments ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
    parentRemoved INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS notices (
    id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES members, text TEXT NOT NULL,
    createdAt INTEGER NOT NULL, entryId TEXT REFERENCES entries ON DELETE SET NULL, read INTEGER NOT NULL,
    removed INTEGER NOT NULL DEFAULT 0
  );
  ${engagementSchema}
  CREATE INDEX IF NOT EXISTS comments_by_entry ON comments(entryId,createdAt DESC);
  CREATE TABLE IF NOT EXISTS notice_actors (
    noticeId TEXT NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
    actorId TEXT NOT NULL REFERENCES members(id), PRIMARY KEY(noticeId,actorId)
  );
  CREATE INDEX IF NOT EXISTS notice_actor_by_member ON notice_actors(actorId);
  CREATE INDEX IF NOT EXISTS notices_by_user ON notices(userId, createdAt DESC);
  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL REFERENCES entries ON DELETE CASCADE,
    commentId TEXT REFERENCES comments ON DELETE CASCADE, reporterId TEXT NOT NULL REFERENCES members,
    reason TEXT NOT NULL, createdAt INTEGER NOT NULL, excerpt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS listing_reports (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL REFERENCES listings(entryId) ON DELETE CASCADE,
    commentId TEXT CHECK(commentId IS NULL), reporterId TEXT NOT NULL REFERENCES members,
    reason TEXT NOT NULL, createdAt INTEGER NOT NULL, excerpt TEXT NOT NULL,
    UNIQUE(entryId,reporterId)
  );
  CREATE TABLE IF NOT EXISTS listing_notices (
    noticeId TEXT PRIMARY KEY REFERENCES notices(id) ON DELETE CASCADE,
    entryId TEXT NOT NULL REFERENCES listings(entryId) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS listing_notices_by_entry ON listing_notices(entryId);
`

export function blankSeed() {
  return { members: [], entries: [], comments: [], notices: [], announcement: '' }
}

export function insertMember(sql, user) {
  sql.run(
    'INSERT INTO members VALUES(?,?,?,?,?,?,?,?,?)',
    user.id,
    user.name,
    user.avatar,
    user.role,
    Number(user.active),
    user.bio,
    JSON.stringify(user.tags),
    user.offer,
    user.seek,
  )
}

export function insertEntry(sql, entry) {
  sql.run(
    'INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    entry.id,
    entry.authorId,
    entry.kind,
    entry.category,
    entry.title,
    entry.body,
    entry.createdAt,
    JSON.stringify(entry.images),
    entry.startsAt ?? null,
    entry.deadline ?? null,
    entry.location ?? null,
    entry.capacity ?? null,
    entry.kind === 'event' ? Number(!!entry.cancelled) : null,
  )
  for (const userId of entry.likes) sql.run('INSERT INTO likes VALUES(?,?)', entry.id, userId)
  for (const userId of entry.attendees) sql.run('INSERT INTO attendees VALUES(?,?)', entry.id, userId)
  if (entry.kind === 'event') {
    sql.run('INSERT INTO chat_rooms(entryId) VALUES(?)', entry.id)
    if (entry.attendees.length) lockEventFee(sql, entry.id)
  }
  if (entry.kind === 'topic' && entry.topic) insertTopic(sql, entry.id, entry.topic)
}

export function insertComment(sql, reply) {
  sql.run(
    'INSERT INTO comments(id,entryId,authorId,body,createdAt,replyTo) VALUES(?,?,?,?,?,?)',
    reply.id,
    reply.entryId,
    reply.authorId,
    reply.body,
    reply.createdAt,
    reply.replyTo ?? null,
  )
}

export function insertNotice(sql, notice) {
  sql.run(
    'INSERT INTO notices(id,userId,text,createdAt,entryId,read) VALUES(?,?,?,?,?,?)',
    notice.id,
    notice.userId,
    notice.text,
    notice.createdAt,
    notice.entryId ?? null,
    Number(notice.read),
  )
}

function member(row, showManagement, showVersion) {
  const { management, staffVersion, ...profile } = row
  return {
    ...profile,
    active: Boolean(row.active),
    tags: JSON.parse(row.tags),
    ...(showManagement && management ? { management } : {}),
    ...(showVersion ? { staffVersion } : {}),
  }
}

// Before 0.7.3 a detached payment notice could quote a later, hidden title.
// The payment may since have been closed and deleted. Only mask the title at
// read time, even if it contains another closing quote and currency symbol.
function noticeText(row) {
  if (row.entryId || row.id.startsWith('payment:')) return row.text
  return row.text.replace(
    /^(发起人(?:已确认收到|核实未收到|暂未查到|已登记线下退款) )「[\s\S]*」(?=¥\d)/u,
    '$1「' + releasedTitleFallback + '」',
  )
}

function omitNulls(row) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null))
}

// Only a browser that understands migration can resume an unclassified
// session. Its original token still authorizes identity operations only.
export function resumeSnapshot(sql, current, hash, { weixin, webIdentityVersion }) {
  const state = snapshot(sql, current, hash)
  if (state.identityOnly && !weixin && sql.get('SELECT 1 FROM migrated_sessions WHERE hash=?', hash)) {
    check(webIdentityVersion === 'v1', '请刷新网页后继续确认原账号身份', 426)
    state.legacy = true
  }
  return state
}

export function snapshot(sql, current, sessionHash) {
  if (identitySession(sql, sessionHash)) {
    const { id, name, active, avatar } = current
    return { me: { id, name, active: Boolean(active), avatar }, identityOnly: true }
  }
  // New logins and mutations can supply a raw member row. Resolve the same
  // effective permissions here as on a resumed session.
  const viewer = sql.get('SELECT * FROM community_members WHERE id=?', current.id)
  const me = member(viewer, viewer.active, false)
  if (!me.active) {
    return {
      me,
      members: [],
      entries: [],
      listings: [],
      comments: [],
      notices: [],
      chats: [],
      announcement: '',
      reports: [],
    }
  }

  const session = sql.get('SELECT rowid, imageKey FROM sessions WHERE hash=?', sessionHash)
  // Expose only the owner's own setup status. Never extend members.* with login data.
  if (sql.get('SELECT 1 FROM web_accounts WHERE memberId=?', me.id)) me.webLoginSet = true
  if (me.management === 'owner') {
    me.webLoginCount = sql.get(
      'SELECT COUNT(*) AS total FROM web_accounts a JOIN members m ON m.id=a.memberId WHERE m.active=1',
    ).total
  }
  const members = sql
    .all('SELECT * FROM community_members WHERE id NOT IN (SELECT memberId FROM closed_accounts)')
    .map((row) => member(row, me.role === 'admin', me.management === 'owner'))
  attachBadges(sql, me, members)
  const listings = listingsFor(sql, me, session)
  const blocked = new Set(sql.all(blockedEvents, ...viewerParams(me.role, me.id)).map((row) => row.entryId))
  // SQLite can return BLOB lengths without loading the media into the snapshot.
  const imageBytes = new Map(
    sql
      .all(
        `SELECT id,length(data) AS size FROM images WHERE entryId IN
         (SELECT id FROM entries WHERE authorId=? AND kind IN ('topic','note'))`,
        me.id,
      )
      .map(({ id, size }) => ['/api/images/' + id, size]),
  )
  const entries = sql
    .all(
      `SELECT e.*,p.postVersion,p.editedAt FROM entries e
       LEFT JOIN post_edits p ON p.entryId=e.id ORDER BY e.createdAt DESC,e.rowid DESC`,
    )
    .filter((row) => !blocked.has(row.id))
    .map((row) => {
      if (row.kind === 'event') row.cancelled = Boolean(row.cancelled)
      const paths = JSON.parse(row.images)
      if (row.kind !== 'event' && row.authorId === me.id)
        row.postImageBytes = paths.map((path) => imageBytes.get(path) ?? 0)
      const images = paths.map((path) => signImage(session, path))
      return { ...omitNulls(row), images, likes: [], attendees: [] }
    })
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  attachEventControls(sql, me, byId)
  attachFees(sql, me, byId)
  attachTopics(sql, byId)
  attachVideos(sql, byId, session, me.id)
  attachEngagement(sql, byId, me.id)
  for (const { entryId, userId } of sql.all('SELECT * FROM likes ORDER BY rowid')) {
    byId.get(entryId)?.likes.push(userId)
  }
  for (const { entryId, userId } of sql.all('SELECT * FROM attendees ORDER BY rowid')) {
    byId.get(entryId)?.attendees.push(userId)
  }
  attachPrograms(sql, me, byId)
  const comments = sql
    .all(
      `SELECT id, entryId, authorId, body, createdAt,
    CASE WHEN parentRemoved THEN 'deleted' ELSE replyTo END AS replyTo
    FROM comments ORDER BY createdAt, rowid`,
    )
    .filter((row) => !blocked.has(row.entryId))
    .map(omitNulls)
  const notices = sql
    .all(
      `SELECT n.id,n.text,n.createdAt,COALESCE(n.entryId,l.entryId) AS entryId,n.read,n.removed
      FROM notices n LEFT JOIN listing_notices l ON l.noticeId=n.id
      WHERE n.userId=? ORDER BY n.createdAt DESC, n.rowid DESC`,
      me.id,
    )
    .filter((row) => !blocked.has(row.entryId))
    .map(({ removed, ...row }) => ({
      ...omitNulls(row),
      text: noticeText(row),
      read: Boolean(row.read),
      ...(removed && { removed: true }),
    }))
  const reports =
    me.role === 'admin'
      ? sql
          .all(
            'SELECT * FROM reports UNION ALL SELECT * FROM listing_reports ORDER BY createdAt DESC,id DESC',
          )
          .map(omitNulls)
      : []
  // A released reservation must not grant access to a hidden event. Keep the
  // member's own payment reference usable without exposing a link or pay note.
  const closedPayments = blocked.size
    ? sql
        .all(
          `SELECT p.id,COALESCE(NULLIF(r.title,''),?) AS title,f.feeFen,p.updatedAt,x.closedAt,
          m.active AS hostActive,
          CASE WHEN p.status='pending' THEN 'cancelled_pending' ELSE p.status END AS status
         FROM event_payments p JOIN event_payment_exits x ON x.paymentId=p.id
         LEFT JOIN event_payment_release_titles r ON r.paymentId=p.id
         JOIN event_fees f ON f.entryId=p.entryId JOIN entries e ON e.id=p.entryId
         JOIN members m ON m.id=e.authorId
         WHERE p.memberId=? AND x.closedAt IS NOT NULL
           AND p.status IN ('pending','reported_exit','refund_requested')
           AND p.entryId IN (${blockedEvents}) ORDER BY p.updatedAt DESC`,
          releasedTitleFallback,
          me.id,
          ...viewerParams(me.role, me.id),
        )
        .map(({ hostActive, ...receipt }) => (hostActive ? receipt : { ...receipt, hostInactive: true }))
    : []
  // A completed refund is still the member's own receipt after group and event access end.
  const eventRefunds = blocked.size
    ? sql.all(
        // Legacy refundTitle was captured at refund, potentially AFTER access
        // ended. Released seats may only use a snapshot from the release itself.
        `SELECT p.id,COALESCE(NULLIF(CASE WHEN x.closedAt IS NULL THEN t.refundTitle ELSE r.title END,''),'已退款活动') AS title,
       f.feeFen,p.updatedAt FROM event_payments p
       LEFT JOIN event_payment_terms t ON t.paymentId=p.id
       LEFT JOIN event_payment_exits x ON x.paymentId=p.id
       LEFT JOIN event_payment_release_titles r ON r.paymentId=p.id
       JOIN event_fees f ON f.entryId=p.entryId
       WHERE p.memberId=? AND p.status='refunded' AND p.entryId IN (${blockedEvents})
       ORDER BY p.updatedAt DESC`,
        me.id,
        ...viewerParams(me.role, me.id),
      )
    : []
  const { announcement } = sql.get('SELECT announcement FROM settings')
  return {
    me,
    topicTools: true,
    videoPosts: true,
    postEditing: true,
    members,
    entries,
    ...(closedPayments.length ? { closedPayments } : {}),
    ...(eventRefunds.length ? { eventRefunds } : {}),
    listings,
    comments,
    notices,
    chats: chatSummaries(sql, me.id),
    ...safetySnapshot(sql, me),
    announcement,
    reports,
  }
}
