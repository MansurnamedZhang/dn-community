import { clearTopicRelations, removeAccepted } from './topic-engagement.mjs'
import { check } from './input.mjs'
import { reconcileEvent } from './event-program.mjs'

export const closureSchema = `
  CREATE TABLE IF NOT EXISTS closed_accounts (
    memberId TEXT PRIMARY KEY REFERENCES members, closedAt INTEGER NOT NULL
  );
`

export function isClosed(sql, memberId) {
  return !!sql.get('SELECT 1 FROM closed_accounts WHERE memberId=?', memberId)
}

function checkObligations(sql, id, now) {
  const hosting = sql.get(
    `SELECT 1 FROM entries e LEFT JOIN event_programs p ON p.entryId=e.id
     WHERE e.authorId=? AND e.kind='event' AND e.cancelled=0
       AND COALESCE(json_extract(p.data,'$.endsAt'),e.startsAt)>? LIMIT 1`,
    id,
    now,
  )
  check(!hosting, '你主办的活动尚未结束，请先取消活动或等活动结束后再注销', 409)

  // A cancelled, unreported reservation may still represent an offline transfer.
  // A rescheduled event can have a refund deadline later than its new start.
  const bill = sql.get(
    `SELECT p.status,e.authorId FROM event_payments p JOIN entries e ON e.id=p.entryId
     LEFT JOIN event_payment_terms t ON t.paymentId=p.id
     WHERE (p.memberId=? OR e.authorId=?) AND p.status!='refunded'
       AND (p.status!='paid' OR e.startsAt>? OR t.refundUntil>?) LIMIT 1`,
    id,
    id,
    now,
    now,
  )
  if (!bill) return
  if (bill.status === 'paid') check(false, '报名款仍在退款申请期，请等退款期结束或完成退款后再注销', 409)
  check(
    false,
    bill.authorId === id
      ? '仍有报名款待核实或退款，请在收退款管理中逐笔处理，遇到困难请联系社区前台或站内管理员'
      : '仍有报名款待核实或退款，请查看我的报名并联系发起人核对，无法处理时请联系社区前台或站内管理员',
    409,
  )
}

function revokeAccess(sql, id) {
  // Completed admissions consume capacity permanently. Keep only the site total.
  sql.run(
    `INSERT INTO admission_closed_counts(siteId,joinedCount)
     SELECT siteId,1 FROM admission_claims WHERE memberId=? AND status='joined'
     ON CONFLICT(siteId) DO UPDATE SET joinedCount=joinedCount+1`,
    id,
  )
  // Remove the linked applications before unlinking WeChat. Device delivery
  // nonces cascade with the claims. Keep the expiring replay barriers.
  sql.run(
    `DELETE FROM admission_claims WHERE memberId=? OR
       (memberId IS NULL AND identityHash IN (SELECT identityHash FROM wechat_links WHERE memberId=?))`,
    id,
    id,
  )
  sql.run('DELETE FROM wechat_links WHERE memberId=?', id)
  sql.run('DELETE FROM web_accounts WHERE memberId=?', id)
  sql.run('DELETE FROM identity_pairs WHERE memberId=?', id)
  sql.run('DELETE FROM sessions WHERE userId=?', id)
  sql.run('DELETE FROM invites WHERE memberId=?', id)
  sql.run('DELETE FROM access_codes WHERE memberId=?', id)
  sql.run('DELETE FROM agent_keys WHERE userId=?', id)
  sql.run('DELETE FROM agent_history WHERE userId=?', id)
  sql.run('DELETE FROM member_badges WHERE memberId=?', id)
}

function clearChats(sql, id) {
  sql.run('DELETE FROM chat_rooms WHERE firstUser=? OR secondUser=?', id, id)
  sql.run('DELETE FROM chat_blocks WHERE blockerId=? OR blockedId=?', id, id)
  sql.run('DELETE FROM chat_readers WHERE userId=?', id)
  sql.run('UPDATE chat_message_context SET mentionId=NULL WHERE mentionId=?', id)
  sql.run(
    `DELETE FROM chat_message_context WHERE
     (roomId,messageId) IN (SELECT roomId,id FROM chat_messages WHERE senderId=?)`,
    id,
  )
  sql.run(
    `DELETE FROM chat_reports WHERE reporterId=? OR
     (roomId,messageId) IN (SELECT roomId,id FROM chat_messages WHERE senderId=?)`,
    id,
    id,
  )
  // Keep group sequence numbers and signal removal to clients that already
  // loaded the message. Private exchanges disappeared with their rooms.
  sql.run(
    `INSERT OR IGNORE INTO chat_removed(roomId,messageId)
     SELECT roomId,id FROM chat_messages WHERE senderId=?`,
    id,
  )
  sql.run("UPDATE chat_messages SET body='该消息已移除',clientId=NULL WHERE senderId=?", id)
}

function clearNotices(sql, id, name) {
  sql.run(
    `DELETE FROM notices WHERE userId=? OR id IN (SELECT noticeId FROM notice_actors WHERE actorId=?)
       OR entryId IN (SELECT id FROM entries WHERE authorId=?)
       OR id IN (SELECT n.noticeId FROM listing_notices n JOIN listings l ON l.entryId=n.entryId
         WHERE l.authorId=?)`,
    id,
    id,
    id,
    id,
  )
  // Legacy notices have no actor ID. Match a copied comment even after its
  // author changed names, but skip ambiguous copies made around the same time.
  sql.run(
    `DELETE FROM notices WHERE NOT EXISTS (SELECT 1 FROM notice_actors a WHERE a.noticeId=notices.id)
       AND EXISTS (SELECT 1 FROM comments c WHERE c.authorId=? AND c.entryId=notices.entryId
         AND notices.createdAt BETWEEN c.createdAt AND c.createdAt+1000
         AND NOT EXISTS (SELECT 1 FROM comments other WHERE other.entryId=c.entryId
           AND other.authorId<>c.authorId AND other.body=c.body
           AND notices.createdAt BETWEEN other.createdAt AND other.createdAt+1000)
         AND (substr(notices.text,-length(' 评论了你的内容：'||c.body))=' 评论了你的内容：'||c.body
           OR substr(notices.text,-length(' 回复了你的评论：'||c.body))=' 回复了你的评论：'||c.body))`,
    id,
  )
  if (sql.get('SELECT 1 FROM members WHERE name=? AND id<>?', name, id)) return
  const legacy = sql.all(
    `SELECT n.id,n.text,e.title FROM notices n LEFT JOIN entries e ON e.id=n.entryId
     WHERE NOT EXISTS (SELECT 1 FROM notice_actors a WHERE a.noticeId=n.id)
       AND (instr(n.text,?||' ')=1 OR instr(n.text,'「'||e.title||'」'||?||' ')=1)`,
    name,
    name,
  )
  for (const row of legacy) {
    const prefix = row.text.startsWith(name + ' ') ? name : '「' + row.title + '」' + name
    const message = row.text.slice(prefix.length + 1)
    if (
      /^(赞了你的内容$|评论了你的内容：|回复了你的评论：|报名了活动「|退出了活动「|已退出活动「|正在退出「|已补报转账，|已标记转账，|申请退出 |已报名(?:$| · )|提交了报名申请，|已确认新安排，)/.test(
        message,
      )
    )
      sql.run('DELETE FROM notices WHERE id=?', row.id)
  }
}

function clearPublications(sql, id) {
  sql.run('DELETE FROM reports WHERE reporterId=?', id)
  sql.run('DELETE FROM listing_reports WHERE reporterId=?', id)
  sql.run('DELETE FROM listings WHERE authorId=?', id)
  sql.run('DELETE FROM likes WHERE userId=?', id)
  sql.run('DELETE FROM topic_updates WHERE actorId=?', id)
  sql.run(
    'UPDATE comments SET parentRemoved=1 WHERE replyTo IN (SELECT id FROM comments WHERE authorId=?)',
    id,
  )
  sql.run('DELETE FROM comments WHERE authorId=?', id)
  sql.run(
    `DELETE FROM entries WHERE authorId=?
       AND NOT EXISTS (SELECT 1 FROM event_payments p WHERE p.entryId=entries.id)`,
    id,
  )

  // Deleting a fee-bearing event would also cascade to other members' receipts.
  // Leave only a hidden event shell with the fee and original order references.
  for (const { id: eventId } of sql.all('SELECT id FROM entries WHERE authorId=?', id)) {
    sql.run('DELETE FROM images WHERE entryId=?', eventId)
    sql.run('DELETE FROM comments WHERE entryId=?', eventId)
    sql.run('DELETE FROM reports WHERE entryId=?', eventId)
    sql.run('DELETE FROM likes WHERE entryId=?', eventId)
    sql.run('DELETE FROM attendees WHERE entryId=?', eventId)
    sql.run('DELETE FROM chat_rooms WHERE entryId=?', eventId)
    sql.run('DELETE FROM event_programs WHERE entryId=?', eventId)
    sql.run(
      `UPDATE entries SET title='已结束活动',body='',location='',images='[]',category='',cancelled=1
       WHERE id=?`,
      eventId,
    )
    sql.run("UPDATE event_fees SET payNote='' WHERE entryId=?", eventId)
    sql.run(
      'DELETE FROM event_payment_release_titles WHERE paymentId IN (SELECT id FROM event_payments WHERE entryId=?)',
      eventId,
    )
    sql.run(
      `UPDATE event_payment_terms SET refundTitle=NULL
       WHERE paymentId IN (SELECT id FROM event_payments WHERE entryId=?)`,
      eventId,
    )
    sql.run(
      `INSERT INTO event_controls(entryId,version,hidden,feeLocked) VALUES(?,1,1,1)
       ON CONFLICT(entryId) DO UPDATE SET version=version+1,hidden=1,reason='',feeLocked=1`,
      eventId,
    )
  }
}

function leaveEvents(sql, id, now) {
  const released = sql.all(
    `SELECT entryId FROM attendees WHERE userId=?
     UNION SELECT entryId FROM event_requests WHERE memberId=? AND status='offered'`,
    id,
    id,
  )
  sql.run('DELETE FROM event_requests WHERE memberId=?', id)
  sql.run('DELETE FROM attendees WHERE userId=?', id)
  for (const { entryId, data } of sql.all(
    'SELECT entryId,data FROM event_programs WHERE instr(data,?)>0',
    id,
  )) {
    const program = JSON.parse(data)
    const guest = (block) => block.type === 'guest' && block.memberId === id
    if (!program.blocks.some(guest) && !program.rules.invitees?.includes(id)) continue
    program.blocks = program.blocks.filter((block) => !guest(block))
    if (program.rules.invitees) program.rules.invitees = program.rules.invitees.filter((user) => user !== id)
    sql.run('UPDATE event_programs SET data=? WHERE entryId=?', JSON.stringify(program), entryId)
    sql.run(
      `INSERT INTO event_controls(entryId,version) VALUES(?,1)
       ON CONFLICT(entryId) DO UPDATE SET version=version+1`,
      entryId,
    )
  }
  for (const { entryId } of released) reconcileEvent(sql, entryId, now)
}

// Called inside the same write transaction that authenticated this session.
export function closeAccount(sql, me, input, now, notify) {
  check(me?.id && input?.memberId === me.id, '只能注销本人账号', 403)
  check(input.confirmation === '确认注销', '请输入“确认注销”')
  const id = me.id
  const member = sql.get('SELECT name,active,role FROM community_members WHERE id=?', id)
  check(member && !isClosed(sql, id), '账号已注销或不存在', 403)
  check(member.active, '成员资格已停用，请联系社区前台或站内管理员申请注销', 403)
  check(member.role !== 'admin', '管理员请先联系社区前台办理管理权限交接，再申请注销', 403)
  checkObligations(sql, id, now)
  revokeAccess(sql, id)
  clearNotices(sql, id, member.name)
  clearTopicRelations(sql, id, undefined, true)
  removeAccepted(sql, id, notify, now)
  sql.run('DELETE FROM post_receipts WHERE authorId=?', id)
  clearPublications(sql, id)
  clearChats(sql, id)
  leaveEvents(sql, id, now)
  sql.run(
    "UPDATE members SET name='已注销成员',avatar=1,active=0,bio='',tags='[]',offer='',seek='' WHERE id=?",
    id,
  )
  sql.run('INSERT INTO closed_accounts(memberId,closedAt) VALUES(?,?)', id, now)
}
