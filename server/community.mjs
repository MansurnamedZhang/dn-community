import { randomBytes, randomUUID } from 'node:crypto'
import {
  insertMember,
  insertComment,
  insertEntry,
  insertNotice,
  resumeSnapshot,
  snapshot,
} from './repository.mjs'
import {
  currentSession,
  digest,
  identityRestriction,
  issueCode,
  recoverMember,
  redeemLogin,
  redeemRegistration,
  sessionHash,
} from './access.mjs'
import { check, text, profile, publication } from './input.mjs'
import { insertVideo, videoUpload } from './video.mjs'
import { checkPostVersion, editPost } from './post-edit.mjs'
import { hideMemberListings, listingAction } from './listings.mjs'
import { membershipChanged, safetyAction } from './chat.mjs'
import { closeAccount, isClosed } from './account-closure.mjs'
import {
  canContact,
  clearTopicRelations,
  handleEngagement,
  postReceipt,
  removeAccepted,
} from './topic-engagement.mjs'
import { handleTopic, notifyFeedback } from './topics.mjs'
import { clearBadge, setBadge } from './member-badges.mjs'
import { revokePairs } from './identity-pair.mjs'
import { clearStaff, requireOwner, setStaff } from './staff.mjs'
import { admissionFormLifetime } from './identity-schema.mjs'
import { checkEventVersion, editEvent, lockEventFee, setEventHidden } from './event-management.mjs'
import { isAvatar } from '../src/lib/avatars.ts'
import { saveFee, releaseUnpaid, closeFees, handlePayment, checkRemoval } from './event-fees.mjs'
import { saveProgram, readProgram } from './event-content.mjs'
import {
  announceInvitations,
  checkDirectJoin,
  handleEnrollment,
  takeSeat,
  reconcileEvent,
  removeApplications,
} from './event-program.mjs'

export { authorizeSession } from './access.mjs'

const sessionLifetime = 30 * 24 * 60 * 60 * 1000

function issueInvite(sql, memberId, shared) {
  let id
  if (memberId !== undefined) {
    id = text(memberId, '成员编号', 80)
    const target = sql.get('SELECT active, role FROM community_members WHERE id=?', id)
    check(target, '未找到成员', 404)
    // Only accounts created through invitation have UUIDs. Seeded personas use fixed names.
    check(
      target.active &&
        target.role === 'member' &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id),
      '仅可为在地的邀请成员生成重新登录码',
      403,
    )
  }
  if (shared) return issueCode(sql, id ? 'recovery' : 'invite', id)
  const invite = randomBytes(6).toString('hex').toUpperCase()
  if (!id) {
    sql.run('INSERT INTO invites(hash) VALUES(?)', digest(invite))
  } else {
    sql.run(
      `INSERT INTO invites(hash, memberId) VALUES(?,?)
      ON CONFLICT(memberId) DO UPDATE SET hash=excluded.hash`,
      digest(invite),
      id,
    )
  }
  return { invite }
}

export function login(sql, input, { shared = false, identityOnly = false } = {}) {
  const now = Date.now()
  let id
  if (input.demo !== undefined) {
    check(!shared, '共享社区不支持演示身份', 403)
    check(['admin', 'member', 'other'].includes(input.demo), '请选择演示身份')
    id = input.demo
  } else if (input.name === undefined && shared) {
    id = redeemLogin(sql, input.invite, now)
  } else if (input.name === undefined) {
    const code = text(input.invite, '重新登录码', 12).toUpperCase()
    // Loopback also accepts a one-time device code without revoking the
    // approving phone. Its older local recovery codes still revoke sessions.
    if (sql.get("SELECT 1 FROM access_codes WHERE hash=? AND purpose='device'", digest(code)))
      return startSession(sql, redeemLogin(sql, code, now), now, { identityOnly, deviceKey: input.deviceKey })
    const used = sql.get(
      `DELETE FROM invites WHERE hash=? AND memberId IN
      (SELECT id FROM community_members WHERE active=1 AND role='member') RETURNING memberId`,
      digest(code),
    )
    check(used, '重新登录码无效或已使用')
    id = used.memberId
    recoverMember(sql, id)
  } else {
    const name = text(input.name, '昵称', 24)
    let role = 'member'
    if (shared) {
      role = redeemRegistration(sql, input.invite, now)
    } else {
      const code = text(input.invite, '邀请码', 12).toUpperCase()
      check(
        sql.run('DELETE FROM invites WHERE hash=? AND memberId IS NULL', digest(code)).changes,
        '邀请码无效或已使用',
      )
    }
    id = randomUUID()
    insertMember(sql, {
      id,
      name,
      avatar: 1,
      role,
      active: true,
      tags: [],
      bio: '',
      offer: '',
      seek: '',
    })
    notify(sql, id, '欢迎加入 DN营里见 · 杭州创营 OPC 社区，先完善你的个人名片吧。')
  }
  return startSession(sql, id, now, { identityOnly, deviceKey: input.deviceKey })
}

export function startSession(
  sql,
  id,
  now,
  { token = randomBytes(32).toString('hex'), deviceKey, identityOnly = false } = {},
) {
  const me = sql.get('SELECT * FROM members WHERE id=?', id)
  check(me && !isClosed(sql, id), '成员不存在', 404)
  if (typeof deviceKey === 'string' && /^[0-9a-f]{64}$/.test(deviceKey)) {
    // A submit may still be waiting on WeChat and have no device row yet.
    // Close that batch until every form opened before sign-in has expired.
    const batch = digest(deviceKey)
    sql.run(
      'INSERT OR REPLACE INTO admission_closed_batches(deviceHash,expiresAt) VALUES(?,?)',
      batch,
      now + admissionFormLifetime,
    )
    sql.run(
      `DELETE FROM admission_claims WHERE status IN ('pending','approved') AND claimHash IN
       (SELECT claimHash FROM admission_devices WHERE deviceHash=?)`,
      batch,
    )
  }
  const hash = digest(token)
  sql.run('DELETE FROM sessions WHERE expires<=?', now)
  sql.run('INSERT INTO sessions VALUES(?,?,?,randomblob(32))', hash, id, now + sessionLifetime)
  sql.run('INSERT INTO session_scopes(hash,identityOnly) VALUES(?,?)', hash, identityOnly ? 1 : 0)
  return { token, state: snapshot(sql, me, hash) }
}

export function logout(sql, authorization) {
  const result = sql.run(
    'DELETE FROM sessions WHERE hash=? AND expires>?',
    sessionHash(authorization),
    Date.now(),
  )
  check(result.changes, '登录已过期，请重新登录', 401)
  return { ok: true }
}

export function authenticated(
  sql,
  authorization,
  input,
  { shared = false, classicAvatars = false, weixin = false, webIdentityVersion } = {},
) {
  const { hash, me, identityOnly } = currentSession(sql, authorization, { allowIdentity: true })
  if (!input) return { state: resumeSnapshot(sql, me, hash, { weixin, webIdentityVersion }) }
  check(me.active, '成员资格已停用，请联系管理员', 403)
  if (identityOnly) {
    check(['deviceCode', 'closeAccount'].includes(input.type), identityRestriction, 403)
    // Negotiate before mutating the account or invalidating a code already in use.
    const state = resumeSnapshot(sql, me, hash, { weixin, webIdentityVersion })
    if (input.type === 'deviceCode') return { ...act(sql, me, input, true), state }
  }
  if (input.type === 'closeAccount') {
    closeAccount(sql, me, input, Date.now(), notify)
    return { closed: true }
  }
  // Only the old WeChat app sees ID 1 instead of the real selection. A
  // different legacy value could be a stale draft, so don't silently overwrite.
  if (classicAvatars && input.type === 'profile' && me.avatar > 10) {
    check(input.avatar === 1, '头像已在其他设备更新，请使用新版小程序或网页更换头像', 409)
    input = { ...input, keepAvatar: true }
  }
  const result = act(sql, me, input, shared)
  return { ...result, state: snapshot(sql, sql.get('SELECT * FROM members WHERE id=?', me.id), hash) }
}

function notify(sql, userId, message, entryId, listing = false, actorId, id = randomUUID()) {
  insertNotice(sql, {
    id,
    userId,
    text: message,
    entryId: listing ? undefined : entryId,
    createdAt: Date.now(),
    read: false,
  })
  if (listing) sql.run('INSERT INTO listing_notices VALUES(?,?)', id, entryId)
  // Record the person whose content is quoted, never the caller who happened to trigger a reminder.
  if (actorId) sql.run('INSERT INTO notice_actors(noticeId,actorId) VALUES(?,?)', id, actorId)
}

function findEntry(sql, id) {
  const entry = sql.get(
    `SELECT e.*,c.version AS eventVersion,c.hidden,c.feeLocked FROM entries e
     LEFT JOIN event_controls c ON c.entryId=e.id WHERE e.id=?`,
    text(id, '内容编号', 80),
  )
  check(entry, '内容不存在或已删除', 404)
  return entry
}

function findComment(sql, id, entryId) {
  const comment = sql.get('SELECT * FROM comments WHERE id=?', text(id, '评论编号', 80))
  check(comment && (!entryId || comment.entryId === entryId), '评论不存在或已删除', 404)
  return comment
}

function requireAuthor(me, target) {
  check(me.role === 'admin' || target.authorId === me.id, '无权修改他人的内容', 403)
}

function cancelEvent(sql, event, actor) {
  // Closing an unpaid reservation may revoke access to a hidden event in this transaction.
  const recipients = new Map(
    sql
      .all(
        `SELECT a.userId,c.hidden=1 AND p.id IS NOT NULL AND m.role!='admin' AS detach
       FROM attendees a JOIN community_members m ON m.id=a.userId
       LEFT JOIN event_controls c ON c.entryId=a.entryId
       LEFT JOIN event_payments p ON p.entryId=a.entryId AND p.memberId=a.userId AND p.status='pending'
       WHERE a.entryId=?`,
        event.id,
      )
      .map(({ userId, detach }) => [userId, detach]),
  )
  recipients.set(event.authorId, false)
  recipients.delete(actor.id)
  sql.run('UPDATE entries SET cancelled=1 WHERE id=?', event.id)
  closeFees(sql, event.id, Date.now())
  reconcileEvent(sql, event.id, Date.now())
  const fee = sql.get('SELECT 1 FROM event_fees WHERE entryId=?', event.id)
  const message = `活动「${event.title}」已取消` + (fee ? '，已转账请与发起人核对线下退款' : '')
  for (const [id, detach] of recipients) {
    const hint = detach ? '。如已付款但未标记，可在「我的报名」补报' : ''
    notify(sql, id, message + hint, detach ? undefined : event.id, false, event.authorId)
  }
}

function registration(sql, me, input, event, now) {
  const action = input.type
  check(event.kind === 'event', '请选择活动')
  if (action === 'cancel') requireAuthor(me, event)
  check(!event.cancelled, '活动已取消', 409)
  check(now < event.startsAt, '活动已开始', 409)
  if (action !== 'leave') checkEventVersion(event, input.version === undefined ? 0 : input.version)
  if (action === 'cancel') return cancelEvent(sql, event, me)
  if (action === 'join') {
    check(!event.hidden, '活动已下架，暂停新报名', 409)
    checkDirectJoin(sql, event.id)
    check(now < event.deadline, '报名已截止', 409)
    const joined = sql.get('SELECT 1 FROM attendees WHERE entryId=? AND userId=?', event.id, me.id)
    check(!joined, '你已报名，请勿重复报名', 409)
    const { count } = sql.get('SELECT COUNT(*) AS count FROM attendees WHERE entryId=?', event.id)
    check(count < event.capacity, '活动名额已满', 409)
    takeSeat(sql, event, me, input, now)
  } else {
    releaseUnpaid(sql, event, me, input)
    const result = sql.run('DELETE FROM attendees WHERE entryId=? AND userId=?', event.id, me.id)
    check(result.changes, '你尚未报名', 409)
    lockEventFee(sql, event.id)
  }
  reconcileEvent(sql, event.id, now)
  if (me.id !== event.authorId) {
    const verb = action === 'join' ? '报名了' : '退出了'
    notify(sql, event.authorId, `${me.name} ${verb}活动「${event.title}」`, event.id, false, me.id)
  }
}

function setMembership(sql, me, input, now, shared) {
  const id = text(input.memberId, '成员编号', 80)
  const target = sql.get('SELECT * FROM community_members WHERE id=?', id)
  check(target && !isClosed(sql, id), '未找到成员', 404)
  check(target.role !== 'admin', '不能修改管理员的成员资格', 403)
  check(typeof input.active === 'boolean', '请选择成员状态')
  if (Boolean(target.active) === input.active) return
  sql.run('UPDATE members SET active=? WHERE id=?', Number(input.active), id)
  membershipChanged(sql, id, input.active)
  if (input.active) {
    notify(sql, id, '你的成员资格已恢复')
    if (
      sql.get(
        `SELECT 1 FROM event_payments p JOIN event_payment_exits x ON x.paymentId=p.id
       WHERE p.memberId=? AND p.status='pending' AND x.closedAt IS NOT NULL LIMIT 1`,
        id,
      )
    )
      notify(sql, id, '有已释放名额的报名待核款。如已转账，可到「我的报名」补报，请勿重复付款。')
    for (const event of sql.all(
      `SELECT DISTINCT e.id,e.title FROM entries e JOIN event_payments p ON p.entryId=e.id
       WHERE e.authorId=? AND p.status IN ('reported','reported_exit','refund_requested')`,
      id,
    )) {
      notify(sql, id, '「' + event.title + '」仍有报名款项需要你核对，请查看收退款管理', event.id)
    }
    return
  }
  clearStaff(sql, id, me.id, now)
  clearTopicRelations(sql, id)
  clearBadge(sql, id)
  revokePairs(sql, id)
  sql.run('DELETE FROM access_codes WHERE memberId=?', id)
  if (!shared) sql.run('DELETE FROM invites WHERE memberId=?', id)
  sql.run('DELETE FROM agent_keys WHERE userId=?', id)
  hideMemberListings(sql, id, now)
  removeApplications(sql, id, now)
  sql.run('UPDATE sessions SET imageKey=randomblob(32) WHERE userId=?', id)
  for (const event of sql.all(
    'SELECT * FROM entries WHERE startsAt>? AND cancelled=0 AND authorId=?',
    now,
    id,
  )) {
    cancelEvent(sql, event, me)
  }
  const joined = sql.all(
    `SELECT e.* FROM entries e JOIN attendees a ON a.entryId=e.id
    WHERE a.userId=? AND (e.startsAt>? OR EXISTS(
      SELECT 1 FROM event_payments p WHERE p.entryId=a.entryId AND p.memberId=a.userId AND p.status='pending'
    ))`,
    id,
    now,
  )
  for (const event of joined) {
    lockEventFee(sql, event.id)
    const pending = sql.get(
      "SELECT 1 FROM event_payments WHERE entryId=? AND memberId=? AND status='pending'",
      event.id,
      id,
    )
    closeFees(sql, event.id, now, id)
    const held = sql.get(
      "SELECT 1 FROM event_payments WHERE entryId=? AND memberId=? AND status IN ('refund_requested','reported_exit')",
      event.id,
      id,
    )
    if (!held) sql.run('DELETE FROM attendees WHERE entryId=? AND userId=?', event.id, id)
    reconcileEvent(sql, event.id, now)
    if (!event.cancelled)
      notify(
        sql,
        event.authorId,
        held
          ? `${target.name} 正在退出「${event.title}」，请核实收退款后释放名额`
          : pending
            ? `${target.name} 的「${event.title}」名额已释放，请核对是否已收到转账`
            : `${target.name} 已退出活动「${event.title}」`,
        event.id,
        false,
        target.id,
      )
  }
}

// Capture all report owners before the delete cascades to reports, once per recipient.
function notifyReporters(sql, entryId, commentId = null, listing = false) {
  const reporters = sql.all(
    `SELECT DISTINCT reporterId FROM ${listing ? 'listing_reports' : 'reports'}
    WHERE entryId=? AND (? IS NULL OR commentId=?)`,
    entryId,
    commentId,
    commentId,
  )
  for (const { reporterId } of reporters)
    notify(sql, reporterId, '举报已处理，相关内容已移除', entryId, listing)
}

function removeComment(sql, me, commentId) {
  const comment = findComment(sql, commentId)
  requireAuthor(me, comment)
  removeAccepted(sql, me.id, notify, Date.now(), comment.id)
  notifyReporters(sql, comment.entryId, comment.id)
  sql.run('UPDATE comments SET parentRemoved=1 WHERE replyTo=?', comment.id)
  sql.run('DELETE FROM comments WHERE id=?', comment.id)
  if (comment.authorId !== me.id) notify(sql, comment.authorId, '管理员已移除你的评论', comment.entryId)
}

function findListing(sql, id) {
  return sql.get(
    'SELECT entryId AS id,title,authorId,status,updatedAt FROM listings WHERE entryId=?',
    text(id, '内容编号', 80),
  )
}

function removeEntry(sql, me, entryId, { updatedAt, version, postVersion = 0 }) {
  const listing = findListing(sql, entryId)
  if (listing) {
    requireAuthor(me, listing)
    check(listing.updatedAt === updatedAt, '橱窗内容已更新，请刷新后再操作', 409)
    if (listing.authorId !== me.id)
      notify(sql, listing.authorId, '管理员已移除你的橱窗内容', listing.id, true)
    notifyReporters(sql, listing.id, null, true)
    sql.run(
      'UPDATE notices SET removed=1 WHERE id IN (SELECT noticeId FROM listing_notices WHERE entryId=?)',
      listing.id,
    )
    sql.run('DELETE FROM listings WHERE entryId=?', listing.id)
    return
  }
  const entry = findEntry(sql, entryId)
  requireAuthor(me, entry)
  check(!isClosed(sql, entry.authorId), '已注销成员的结算记录不可删除', 409)
  if (entry.kind === 'topic' || entry.kind === 'note') checkPostVersion(sql, entry.id, postVersion)
  if (entry.kind === 'topic') {
    const current = sql.get('SELECT version FROM topics WHERE entryId=?', entry.id)
    check(!current || current.version === version, '话题有新变化，请核对最新进度后再删除', 409)
  }
  if (entry.kind === 'event') {
    checkEventVersion(entry, version === undefined ? 0 : version)
    check(
      !sql.get(
        'SELECT 1 FROM event_payments p JOIN closed_accounts c ON p.memberId=c.memberId WHERE p.entryId=? LIMIT 1',
        entry.id,
      ),
      '活动涉及已注销成员的结算记录，请保留凭证，可联系管理员下架',
      409,
    )
    checkRemoval(sql, entry, Date.now())
  }
  if (entry.kind === 'event' && !entry.cancelled && entry.startsAt > Date.now()) {
    cancelEvent(sql, entry, me)
  } else if (entry.authorId !== me.id) {
    notify(sql, entry.authorId, '管理员已移除你的内容', entry.id)
  }
  notifyReporters(sql, entry.id)
  sql.run('UPDATE notices SET removed=1 WHERE entryId=?', entry.id)
  sql.run('DELETE FROM entries WHERE id=?', entry.id)
}

function report(sql, me, input, now) {
  const listing = findListing(sql, input.entryId)
  const entry = listing || findEntry(sql, input.entryId)
  check(!entry.hidden, '活动已下架', 409)
  if (listing) check(listing.status === 'active', '橱窗内容已下架', 404)
  const table = listing ? 'listing_reports' : 'reports'
  const reason = text(input.reason, '举报原因', 200)
  const reply = input.commentId === undefined ? undefined : findComment(sql, input.commentId, entry.id)
  const commentId = reply?.id ?? null
  const duplicate = sql.get(
    `SELECT 1 FROM ${table} WHERE entryId=? AND commentId IS ? AND reporterId=?`,
    entry.id,
    commentId,
    me.id,
  )
  check(!duplicate, '你已举报过，管理员会尽快处理', 409)
  const excerpt = [...(reply?.body || entry.title || entry.body)].slice(0, 100).join('')
  sql.run(
    `INSERT INTO ${table} VALUES(?,?,?,?,?,?,?)`,
    randomUUID(),
    entry.id,
    commentId,
    me.id,
    reason,
    now,
    excerpt,
  )
  for (const admin of sql.all("SELECT id FROM community_members WHERE role='admin' AND active=1")) {
    notify(sql, admin.id, '收到新的举报，请在社区管理中查看', entry.id, !!listing)
  }
}

// Both clients share the same business rules, but an Agent never inherits administrative privileges.
export function applyAgentAction(sql, me, input) {
  check(me.active && ['create', 'comment', 'join', 'leave'].includes(input.type), '未授权此操作', 403)
  if (input.type === 'join' || input.type === 'leave') {
    const event = findEntry(sql, input.entryId)
    if (event.hidden) {
      check(
        input.type === 'leave' &&
          sql.get('SELECT 1 FROM attendees WHERE entryId=? AND userId=?', event.id, me.id),
        '活动已下架',
        409,
      )
    }
    check(
      !sql.get('SELECT 1 FROM event_fees WHERE entryId=?', event.id),
      '付费活动请由成员本人打开活动详情确认报名或退出',
      403,
    )
  }
  return act(sql, { ...me, role: 'member' }, input, true)
}

function act(sql, me, input, shared) {
  const now = Date.now()
  const { type, entryId } = input
  check(
    !Object.hasOwn(input, 'videos') &&
      (type === 'createVideoPost' || type === 'editPost' || !Object.hasOwn(input, 'video')),
    '请使用视频发布入口上传一个 MP4 视频',
  )
  if (['announcement', 'membership', 'setBadge', 'setEventHidden', 'invite', 'resolve'].includes(type)) {
    check(me.role === 'admin', '仅管理员可操作', 403)
  }
  switch (type) {
    case 'blockMember':
    case 'reportMessage':
    case 'resolveChatReport':
      return safetyAction(sql, me, input, notify, now)
    case 'createListing':
    case 'editListing':
    case 'listingStatus':
    case 'listingContact':
      return listingAction(sql, me, input, now)
    case 'createEvent':
    case 'createTopic':
    case 'createVideoPost':
    case 'create': {
      if (type === 'createVideoPost') {
        check(['topic', 'note'].includes(input.kind), '仅话题和动态支持视频')
        check(input.clientPostId !== undefined, '缺少发布编号')
      }
      const { entry, uploads } = publication(input, me.id, now)
      if (type === 'createEvent') check(entry.kind === 'event', '请选择活动')
      if (type === 'createTopic') check(entry.topic?.status, '请选择需要跟进的话题类型')
      const video = type === 'createVideoPost' ? videoUpload(input.video, uploads) : undefined
      const receipt = postReceipt(sql, entry, uploads, input.clientPostId, video)
      if (receipt?.entryId) return { entryId: receipt.entryId }
      insertEntry(sql, entry)
      if (receipt)
        sql.run(
          'INSERT INTO post_receipts VALUES(?,?,?,?)',
          me.id,
          input.clientPostId,
          entry.id,
          receipt.fingerprint,
        )
      saveFee(sql, entry, input)
      if (type === 'createEvent' || input.program !== undefined) {
        saveProgram(sql, entry, input, now)
        announceInvitations(sql, entry.id, null, now)
        reconcileEvent(sql, entry.id, now)
      }
      if (entry.topic?.type === 'feedback') notifyFeedback(sql, entry, notify)
      for (const file of uploads) {
        sql.run('INSERT INTO images VALUES(?,?,?,?)', file.id, entry.id, file.mime, file.data)
      }
      if (video) insertVideo(sql, entry.id, video)
      return { entryId: entry.id }
    }
    case 'editPost':
      return editPost(sql, me, findEntry(sql, entryId), input, now)
    case 'topicSummary':
    case 'topicClaim':
    case 'topicFollow':
    case 'topicRespond':
    case 'topicAccept':
      return handleEngagement(sql, me, findEntry(sql, entryId), input, now, notify)
    case 'topicPin':
    case 'topicProgress':
      return handleTopic(sql, me, findEntry(sql, entryId), input, now, notify)
    case 'editEventProgram':
    case 'editEvent': {
      const event = findEntry(sql, entryId)
      const old = readProgram(sql, event.id)
      // An edit can beat the deadline alarm. Expire requests under the old
      // deadline before reopening registration in the same transaction.
      if (old && event.deadline <= now) reconcileEvent(sql, event.id, now)
      editEvent(sql, me, event, input, now, notify)
      announceInvitations(sql, event.id, old, now)
      reconcileEvent(sql, event.id, now)
      return
    }
    case 'setEventHidden': {
      const event = findEntry(sql, entryId)
      check(!isClosed(sql, event.authorId), '已注销成员的结算记录不能重新展示', 409)
      setEventHidden(sql, me, event, input, notify, now)
      reconcileEvent(sql, event.id, now)
      return
    }
    case 'applyEvent':
    case 'reconfirmEvent':
    case 'reviewEvent':
    case 'withdrawEvent':
    case 'confirmSeat':
      return handleEnrollment(sql, me, findEntry(sql, entryId), input, now)
    case 'join':
    case 'leave':
    case 'cancel':
      return registration(sql, me, input, findEntry(sql, entryId), now)
    case 'reportPayment':
    case 'closeUnpaid':
    case 'confirmPayment':
    case 'resetPayment':
    case 'requestRefund':
    case 'confirmRefund': {
      let target = entryId
      if (type === 'reportPayment' && entryId === undefined) {
        // Detached receipts identify the payment, never the hidden event.
        const receipt = sql.get(
          `SELECT p.entryId FROM event_payments p JOIN event_payment_exits x ON x.paymentId=p.id
           WHERE p.id=? AND p.memberId=? AND x.closedAt IS NOT NULL`,
          text(input.paymentId, '报名记录', 80),
          me.id,
        )
        check(receipt, '报名记录不存在，请刷新', 404)
        target = receipt.entryId
      }
      const event = findEntry(sql, target)
      handlePayment(sql, me, event, input, now, notify)
      if (
        ['reportPayment', 'requestRefund'].includes(type) &&
        !sql.get('SELECT 1 FROM members WHERE id=? AND active=1', event.authorId)
      ) {
        // Operators can coordinate offline, but never settle another host's bill.
        for (const admin of sql.all("SELECT id FROM community_members WHERE role='admin' AND active=1")) {
          notify(sql, admin.id, '「' + event.title + '」发起人已停用，请协助联系本人核对待处理款项', event.id)
        }
      }
      reconcileEvent(sql, event.id, now)
      return
    }
    case 'like': {
      const entry = findEntry(sql, entryId)
      check(!entry.hidden, '活动已下架', 409)
      if (!sql.run('DELETE FROM likes WHERE entryId=? AND userId=?', entry.id, me.id).changes) {
        sql.run('INSERT INTO likes VALUES(?,?)', entry.id, me.id)
        if (entry.authorId !== me.id && (entry.kind === 'event' || canContact(sql, me.id, entry.authorId)))
          notify(sql, entry.authorId, `${me.name} 赞了你的内容`, entry.id, false, me.id)
      }
      return
    }
    case 'comment': {
      const entry = findEntry(sql, entryId)
      check(!entry.hidden, '活动已下架，暂停公开讨论', 409)
      const body = text(input.body, '评论', 500)
      const parent = input.replyTo === undefined ? undefined : findComment(sql, input.replyTo, entry.id)
      const commentId = randomUUID()
      insertComment(sql, {
        id: commentId,
        entryId: entry.id,
        authorId: me.id,
        body,
        createdAt: now,
        replyTo: parent?.id,
      })
      const target = parent?.authorId ?? entry.authorId
      if (target !== me.id && (entry.kind === 'event' || canContact(sql, me.id, target)))
        notify(
          sql,
          target,
          `${me.name} ${parent ? '回复了你的评论' : '评论了你的内容'}：${body}`,
          entry.id,
          false,
          me.id,
        )
      return { commentId }
    }
    case 'remove':
      return removeEntry(sql, me, entryId, input)
    case 'removeComment':
      return removeComment(sql, me, input.commentId)
    case 'report':
      return report(sql, me, input, now)
    case 'profile': {
      const user = profile(input)
      // A different device may have changed the portrait while this form was open.
      if (input.keepAvatar === true && isAvatar(me.avatar)) user.avatar = me.avatar
      sql.run(
        'UPDATE members SET name=?, avatar=?, tags=?, bio=?, offer=?, seek=? WHERE id=?',
        user.name,
        user.avatar,
        JSON.stringify(user.tags),
        user.bio,
        user.offer,
        user.seek,
        me.id,
      )
      return
    }
    case 'readNotice': {
      // Keep this separate from "read": an old server must never interpret
      // a single notification click as a request to mark everything read.
      const id = text(input.noticeId, '通知编号', 200)
      sql.run('UPDATE notices SET read=1 WHERE userId=? AND id=?', me.id, id)
      return
    }
    case 'read':
      sql.run('UPDATE notices SET read=1 WHERE userId=?', me.id)
      return
    case 'announcement':
      sql.run('UPDATE settings SET announcement=?', text(input.text, '公告', 300, false))
      return
    case 'membership':
      return setMembership(sql, me, input, now, shared)
    case 'setStaff':
      return setStaff(sql, me, input, notify, now)
    case 'setBadge':
      return setBadge(sql, input)
    case 'invite':
      if (input.memberId !== undefined) requireOwner(sql, me)
      return issueInvite(sql, input.memberId, shared)
    case 'deviceCode':
      check(shared, '仅共享社区支持设备码')
      check(input.memberId === undefined || input.memberId === me.id, '只能为自己生成设备码', 403)
      return issueCode(sql, 'device', me.id)
    case 'resolve': {
      const reportId = text(input.reportId, '举报编号', 80)
      const listing = sql.get('SELECT * FROM listing_reports WHERE id=?', reportId)
      const item = listing || sql.get('SELECT * FROM reports WHERE id=?', reportId)
      check(item, '举报已处理或不存在', 404)
      check(typeof input.remove === 'boolean', '请选择处理方式')
      if (!input.remove) {
        sql.run(
          listing ? 'DELETE FROM listing_reports WHERE id=?' : 'DELETE FROM reports WHERE id=?',
          item.id,
        )
        notify(sql, item.reporterId, '管理员已核查举报，保留了相关内容', item.entryId, !!listing)
      } else if (item.commentId) removeComment(sql, me, item.commentId)
      else removeEntry(sql, me, item.entryId, input)
      return
    }
    default:
      check(false, '不支持的操作')
  }
}
