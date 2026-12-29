import { randomUUID } from 'node:crypto'
import { requiresApplication } from '../src/lib/model.ts'
import { check, text } from './input.mjs'
import { readProgram } from './event-content.mjs'
import { checkEventVersion, lockEventFee } from './event-management.mjs'
import { checkFeeConsent, reserveFee } from './event-fees.mjs'
import { beginAttendance } from './chat.mjs'

const holdTime = 15 * 60 * 1000
const pending = ['pending', 'waiting', 'offered']

function notice(sql, memberId, event, message, now, actorId) {
  const id = randomUUID()
  sql.run(
    'INSERT INTO notices(id,userId,text,createdAt,entryId,read) VALUES(?,?,?,?,?,0)',
    id,
    memberId,
    (event.hidden ? '你申请的一场活动' : '「' + event.title + '」') + message,
    now,
    event.hidden ? null : event.id,
  )
  if (actorId) sql.run('INSERT OR IGNORE INTO notice_actors(noticeId,actorId) VALUES(?,?)', id, actorId)
}

export function announceInvitations(sql, id, previous, now) {
  const program = readProgram(sql, id)
  if (!program?.rules.invitees?.length) return
  const event = sql.get(
    'SELECT e.id,e.title,c.hidden FROM entries e LEFT JOIN event_controls c ON c.entryId=e.id WHERE e.id=?',
    id,
  )
  if (event.hidden) return
  const before = new Set(previous?.rules.invitees)
  for (const memberId of program.rules.invitees)
    if (!before.has(memberId)) notice(sql, memberId, event, '邀请你参加，查看活动详情后可报名', now)
}

// Return the count even for a private roster. Never ship another member's form
// answers, invite list or application status to spectators, including admins.
export function attachPrograms(sql, me, byId) {
  const programs = sql.all('SELECT entryId,data FROM event_programs')
  if (!programs.length) return
  const positions = new Map()
  for (const { entryId, data } of programs) {
    const event = byId.get(entryId)
    if (!event) continue
    const host = event.authorId === me.id
    const program = JSON.parse(data)
    const rules = program.rules
    const count = event.attendees.length
    event.attendeeCount = count
    const invited = host || !!rules.invitees?.includes(me.id)
    if (!host) delete rules.invitees
    if (!host && rules.roster === 'participants' && !event.attendees.includes(me.id)) event.attendees = []
    event.program = program
    event.admission = {
      invited,
      locked: count > 0,
      formed: count >= rules.minimum,
      waiting: 0,
      offered: 0,
      roleCounts: rules.roles.map(() => ({ joined: 0, offered: 0, waiting: 0 })),
      ...(host ? { requests: [] } : {}),
    }
    positions.set(entryId, new Map())
  }
  const rows = sql.all(
    `SELECT r.entryId,r.id,r.memberId,r.status,r.role,r.createdAt,r.expiresAt,r.waitIntent,c.requestId AS required,
    CASE WHEN r.memberId=? OR e.authorId=? THEN r.answers END AS answers
    FROM event_requests r JOIN entries e ON e.id=r.entryId
    LEFT JOIN event_reconfirmations c ON c.requestId=r.id ORDER BY r.createdAt,r.rowid`,
    me.id,
    me.id,
  )
  for (const { entryId, role, expiresAt, answers, required, ...row } of rows) {
    const event = byId.get(entryId)
    if (!event?.admission) continue
    const a = event.admission
    if (pending.includes(row.status)) a.locked = true
    if (row.status === 'waiting' || row.status === 'offered') a[row.status]++
    const index = event.program.rules.roles.findIndex((x) => x.name === role)
    if (index >= 0 && ['joined', 'waiting', 'offered'].includes(row.status)) a.roleCounts[index][row.status]++
    if (row.status === 'waiting') {
      const queue = positions.get(entryId)
      row.position = (queue.get(role) || 0) + 1
      queue.set(role, row.position)
    }
    if (answers === null) continue
    if (required) row.needsReconfirm = true
    row.waitIntent = !!row.waitIntent
    if (role) row.role = role
    if (expiresAt !== null) row.expiresAt = expiresAt
    row.answers = JSON.parse(answers)
    if (row.memberId === me.id) a.mine = row
    if (a.requests) a.requests.push(row)
  }
}

function formAnswers(questions, answers) {
  check(Array.isArray(answers) && answers.length === questions.length, '请按当前报名表填写')
  return questions.map((q, i) => {
    const values = answers[i]
    check(
      Array.isArray(values) && values.length <= (q.type === 'multiple' ? q.options.length : 1),
      '请检查第 ' + (i + 1) + ' 题',
    )
    check(!q.required || values.length, '请回答第 ' + (i + 1) + ' 题')
    const result = values.map((value) => text(value, '回答', q.type === 'text' ? 300 : 40))
    check(
      new Set(result).size === result.length &&
        (q.type === 'text' || result.every((v) => q.options.includes(v))),
      '请核对报名选项',
    )
    return result
  })
}

// The same seat transaction is used by classic registration, approvals and waitlist confirmations.
export function takeSeat(sql, event, member, input, now) {
  reserveFee(sql, event, member, input, now)
  sql.run('INSERT INTO attendees VALUES(?,?)', event.id, member.id)
  lockEventFee(sql, event.id)
  beginAttendance(sql, event.id, member.id)
}

function availability(sql, event, rules) {
  let remaining = event.capacity - sql.get('SELECT COUNT(*) AS n FROM attendees WHERE entryId=?', event.id).n
  const roles = new Map(rules.roles.map((x) => [x.name, x.capacity]))
  for (const row of sql.all(
    "SELECT role,status,COUNT(*) AS n FROM event_requests WHERE entryId=? AND status IN ('offered','joined') GROUP BY role,status",
    event.id,
  )) {
    if (row.status === 'offered') remaining -= row.n
    if (row.role) roles.set(row.role, roles.get(row.role) - row.n)
  }
  return (role) => {
    if (remaining <= 0 || (roles.size && !(roles.get(role) > 0))) return false
    remaining--
    if (role) roles.set(role, roles.get(role) - 1)
    return true
  }
}

function reserve(sql, event, request, now) {
  const member = sql.get('SELECT id,name FROM members WHERE id=? AND active=1', request.memberId)
  check(member, '申请人已离开社区', 409)
  takeSeat(sql, event, member, { agreeFeeFen: request.agreed }, now)
  sql.run("UPDATE event_requests SET status='joined',expiresAt=NULL WHERE id=?", request.id)
  if (member.id !== event.authorId) {
    notice(
      sql,
      event.authorId,
      event,
      member.name + ' 已报名' + (request.role ? ' · ' + request.role : ''),
      now,
      member.id,
    )
    notice(
      sql,
      member.id,
      event,
      '报名成功，已加入活动群' + (request.agreed ? '，请在详情核对收款说明' : ''),
      now,
    )
  }
}

function apply(sql, actor, event, rules, input, now) {
  const host = actor.id === event.authorId
  check(host || rules.mode !== 'invite' || rules.invitees.includes(actor.id), '本场仅向受邀成员开放报名', 403)
  check(
    !sql.get('SELECT 1 FROM attendees WHERE entryId=? AND userId=?', event.id, actor.id),
    '已报名，请勿重复报名',
    409,
  )
  const old = sql.get(
    'SELECT id,status FROM event_requests WHERE entryId=? AND memberId=?',
    event.id,
    actor.id,
  )
  check(!old || ['expired', 'rejected'].includes(old.status), '已有报名申请，请勿重复提交', 409)
  const role = input.role || null
  check(rules.roles.length ? rules.roles.some((x) => x.name === role) : role === null, '请选择有效的参与身份')
  check(typeof input.waitlist === 'boolean', '请确认报名或候补意向')
  const answers = formAnswers(rules.questions, input.answers)
  const available = availability(sql, event, rules)(role)
  check(!input.waitlist || !available, '已有空位，请刷新并确认是否直接报名', 409)
  check(available || (rules.waitlist && input.waitlist), '该名额已满，请刷新后选择候补或其他身份', 409)
  const fee = checkFeeConsent(sql, event, actor, input)
  const request = { id: randomUUID(), memberId: actor.id, role, agreed: fee?.feeFen || 0 }
  const status = rules.mode === 'review' && !host ? 'pending' : available ? 'joined' : 'waiting'
  if (old) sql.run('DELETE FROM event_requests WHERE id=?', old.id)
  sql.run(
    'INSERT INTO event_requests(id,entryId,memberId,role,answers,status,createdAt,agreed,waitIntent) VALUES(?,?,?,?,?,?,?,?,?)',
    request.id,
    event.id,
    actor.id,
    role,
    JSON.stringify(answers),
    status,
    now,
    request.agreed,
    Number(input.waitlist),
  )
  if (status === 'joined') reserve(sql, event, request, now)
  else if (status === 'pending')
    notice(sql, event.authorId, event, actor.name + ' 提交了报名申请，请审核', now, actor.id)
}

export function handleEnrollment(sql, actor, event, input, now) {
  check(event.kind === 'event', '请选择活动')
  checkEventVersion(event, input.version)
  const program = readProgram(sql, event.id)
  check(program, '此活动使用普通报名')
  const { rules } = program
  const { type } = input
  if (type === 'withdrawEvent') {
    const request = sql.get(
      'SELECT * FROM event_requests WHERE entryId=? AND id=? AND memberId=?',
      event.id,
      text(input.requestId, '申请编号', 80),
      actor.id,
    )
    check(request && pending.includes(request.status), '无法撤回此申请', 409)
    sql.run('DELETE FROM event_requests WHERE id=?', request.id)
    return reconcileEvent(sql, event.id, now)
  }
  check(!event.cancelled && !event.hidden, '活动已取消或下架', 409)
  check(now >= (rules.opensAt || 0) && now < event.deadline && now < event.startsAt, '当前不在报名时段', 409)
  // Sweep first. A request racing the alarm cannot jump ahead of the queue.
  reconcileEvent(sql, event.id, now)
  if (type === 'applyEvent') apply(sql, actor, event, rules, input, now)
  else {
    const request = sql.get(
      `SELECT r.*,c.requestId AS required FROM event_requests r
       LEFT JOIN event_reconfirmations c ON c.requestId=r.id WHERE r.entryId=? AND r.id=?`,
      event.id,
      text(input.requestId, '申请编号', 80),
    )
    check(request, '申请不存在', 404)
    if (type === 'reconfirmEvent') {
      check(request.memberId === actor.id, '只能确认自己的报名安排', 403)
      check(request.required && pending.includes(request.status), '申请状态已更新，请刷新', 409)
      sql.run('DELETE FROM event_reconfirmations WHERE requestId=?', request.id)
      if (request.status === 'pending')
        notice(sql, event.authorId, event, actor.name + ' 已确认新安排，请审核报名申请', now, actor.id)
    } else if (type === 'reviewEvent') {
      check(actor.id === event.authorId, '仅发起人可以审核', 403)
      check(typeof input.approve === 'boolean', '请选择审核结果')
      check(rules.mode === 'review' && request.status === 'pending', '该申请已处理', 409)
      check(!request.required, '请等待申请人重新确认活动安排', 409)
      if (!input.approve) {
        sql.run("UPDATE event_requests SET status='rejected',answers='[]' WHERE id=?", request.id)
        notice(sql, request.memberId, event, '本次报名申请未通过', now)
      } else if (!request.waitIntent && availability(sql, event, rules)(request.role))
        reserve(sql, event, request, now)
      else {
        check(rules.waitlist, '名额已满，请增加名额后再审核', 409)
        sql.run("UPDATE event_requests SET status='waiting' WHERE id=?", request.id)
        notice(sql, request.memberId, event, '审核通过，已加入候补队列', now)
      }
    } else {
      check(type === 'confirmSeat', '无效的报名操作')
      check(request.memberId === actor.id, '只能确认自己的候补席位', 403)
      check(!request.required, '请先重新确认活动安排', 409)
      check(request.status === 'offered' && request.expiresAt > now, '候补席位已失效', 409)
      checkFeeConsent(sql, event, actor, input)
      reserve(sql, event, request, now)
    }
  }
  reconcileEvent(sql, event.id, now)
}

export function checkDirectJoin(sql, id) {
  const program = readProgram(sql, id)
  check(!program || !requiresApplication(program.rules), '活动设有报名条件，请在新版活动详情中报名', 409)
}

// Run inside the same write transaction as a release, resize or change of visibility.
// Offers use a strict FIFO per role and never create a payment or chat membership.
export function reconcileEvent(sql, id, now) {
  const event = sql.get(
    `SELECT e.id,e.title,e.authorId,e.capacity,e.deadline,e.cancelled,c.hidden,p.data,p.formed,p.notifiedDeadline
    FROM entries e JOIN event_programs p ON p.entryId=e.id LEFT JOIN event_controls c ON c.entryId=e.id WHERE e.id=?`,
    id,
  )
  if (!event) return
  const { rules } = JSON.parse(event.data)
  sql.run(
    `DELETE FROM event_requests WHERE entryId=? AND status='joined' AND NOT EXISTS
    (SELECT 1 FROM attendees a WHERE a.entryId=event_requests.entryId AND a.userId=event_requests.memberId)`,
    id,
  )
  const closed = !!event.cancelled || event.deadline <= now
  const expiry = sql.all(
    `SELECT id,memberId,status FROM event_requests WHERE entryId=?
    AND status IN ('pending','waiting','offered') AND (?=1 OR expiresAt<=?)`,
    id,
    Number(closed),
    now,
  )
  for (const row of expiry) {
    sql.run('DELETE FROM event_reconfirmations WHERE requestId=?', row.id)
    sql.run("UPDATE event_requests SET status='expired',expiresAt=NULL,answers='[]' WHERE id=?", row.id)
    const reason = event.cancelled
      ? '活动取消，申请已结束'
      : closed
        ? '报名已截止，申请已结束'
        : '候补确认已超时，名额已释放'
    notice(sql, row.memberId, event, reason, now)
  }
  if (event.hidden && !closed) {
    sql.run(
      "UPDATE event_requests SET status='waiting',expiresAt=NULL WHERE entryId=? AND status='offered'",
      id,
    )
    sql.run('UPDATE event_programs SET nextAt=? WHERE entryId=?', event.deadline, id)
    return
  }
  let nextAt = null
  if (!closed) {
    const available = availability(sql, event, rules)
    const until = Math.min(event.deadline, now + holdTime)
    const waiting = sql.all(
      `SELECT id,memberId,role FROM event_requests r WHERE entryId=? AND status='waiting'
       AND NOT EXISTS (SELECT 1 FROM event_reconfirmations WHERE requestId=r.id) ORDER BY createdAt,rowid`,
      id,
    )
    for (const request of waiting) {
      if (!available(request.role)) continue
      sql.run("UPDATE event_requests SET status='offered',expiresAt=? WHERE id=?", until, request.id)
      notice(
        sql,
        request.memberId,
        event,
        '空出了名额，请在 ' + Math.ceil((until - now) / 60000) + ' 分钟内回到活动页确认',
        now,
      )
    }
    sql.run(
      "UPDATE event_requests SET expiresAt=? WHERE entryId=? AND status='offered' AND expiresAt>?",
      event.deadline,
      id,
      event.deadline,
    )
    const offer = sql.get(
      "SELECT min(expiresAt) AS time FROM event_requests WHERE entryId=? AND status='offered'",
      id,
    )
    nextAt = offer.time ?? event.deadline
  }
  const members = sql.all('SELECT userId FROM attendees WHERE entryId=?', id)
  const formed = members.length >= rules.minimum
  let notified = event.notifiedDeadline
  if (!event.cancelled && !event.hidden && rules.minimum > 1) {
    if (formed && !event.formed) {
      const targets = new Set([event.authorId, ...members.map((x) => x.userId)])
      for (const target of targets)
        notice(sql, target, event, '已达到 ' + rules.minimum + ' 人，活动成团', now)
    } else if (!formed && closed && notified !== event.deadline) {
      notice(sql, event.authorId, event, '报名截止，未达成团人数，请确认是否继续举办', now)
      notified = event.deadline
    } else if (!formed && event.formed)
      notice(sql, event.authorId, event, '人数低于成团门槛，请关注报名情况', now)
  }
  sql.run(
    'UPDATE event_programs SET nextAt=?,formed=?,notifiedDeadline=? WHERE entryId=?',
    nextAt,
    Number(formed),
    notified,
    id,
  )
}

export function removeApplications(sql, memberId, now) {
  const requests = sql.all(
    "SELECT entryId FROM event_requests WHERE memberId=? AND status IN ('pending','waiting','offered')",
    memberId,
  )
  sql.run("DELETE FROM event_requests WHERE memberId=? AND status<>'joined'", memberId)
  for (const { entryId } of requests) reconcileEvent(sql, entryId, now)
}

export function sweepAdmissions(sql, now = Date.now()) {
  const due = sql.all('SELECT entryId FROM event_programs WHERE nextAt<=?', now)
  for (const row of due) reconcileEvent(sql, row.entryId, now)
  return { changes: due.length, nextAt: sql.get('SELECT min(nextAt) AS n FROM event_programs').n }
}
