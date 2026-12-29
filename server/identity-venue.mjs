import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { digest } from './access.mjs'
import { check, profile, text } from './input.mjs'
import { insertMember, insertNotice } from './repository.mjs'

import { admissionFormLifetime } from './identity-schema.mjs'

const tick = 90_000
const hour = 3600_000
const secret = () => randomBytes(32).toString('hex')
const pass = (seed, epoch) =>
  createHmac('sha256', seed)
    .update('venue/' + epoch)
    .digest('hex')
    .slice(0, 32)
const kinds = ['常驻', '日常办公', '短期体验', '特邀嘉宾']
const columns = `SELECT s.*,
  COALESCE((SELECT joinedCount FROM admission_closed_counts WHERE siteId=s.id),0) +
  (SELECT COUNT(*) FROM admission_claims a WHERE a.siteId=s.id AND
    (a.status='joined' OR (a.status='approved' AND a.expiresAt>?))) AS used FROM admission_sites s`

function info(site) {
  return {
    id: site.id,
    label: site.label,
    mode: site.mode,
    limit: site.capacity,
    used: site.used,
    expiresAt: site.expiresAt,
    active: site.stoppedAt == null,
  }
}
function checkSite(site, now, checkLimit = true) {
  check(site && site.stoppedAt == null && site.expiresAt > now, '入驻码已过期或停用，请向前台重新扫码', 410)
  if (checkLimit) check(site.used < site.capacity, '本次入驻人数已满，请联系前台', 409)
}
function byId(sql, id, now) {
  return sql.get(columns + ' WHERE s.id=?', now, text(id, '入驻入口', 48))
}
function display(site, now) {
  checkSite(site, now)
  const fixed = site.mode === 'review'
  const bucket = fixed ? 0 : Math.floor(now / tick)
  const expiresAt = fixed ? site.expiresAt : Math.min(site.expiresAt, (bucket + 2) * tick)
  // The last ticket can outlive the next scheduled change. Keep the two
  // times separate even when the site closes during the overlap window.
  const next = (bucket + 1) * tick
  const rotateAt = !fixed && next < site.expiresAt ? next : 0
  return { venue: info(site), ticket: pass(site.seed, bucket), expiresAt, rotateAt }
}
function inspect(sql, ticket, now) {
  check(typeof ticket === 'string' && /^[a-f0-9]{32}$/.test(ticket), '入驻码格式不正确')
  const bucket = Math.floor(now / tick)
  const site = sql
    .all(columns + ' WHERE s.stoppedAt IS NULL AND s.expiresAt>?', now, now)
    .find((s) =>
      s.mode === 'review'
        ? pass(s.seed, 0) === ticket
        : pass(s.seed, bucket) === ticket || pass(s.seed, bucket - 1) === ticket,
    )
  checkSite(site, now)
  // Only a short-lived claim can finish a form. A previously scanned code
  // survives a scheduled rotation, but manual rotation cancels unfinished forms.
  const n = sql.get(
    "SELECT count(*) AS n FROM admission_claims WHERE siteId=? AND status='draft' AND expiresAt>?",
    site.id,
    now,
  ).n
  check(n < 1000, '扫码人数较多，请稍后再试', 429)
  const claim = secret()
  const expiresAt = Math.min(now + admissionFormLifetime, site.expiresAt)
  sql.run(
    `INSERT INTO admission_claims(id,claimHash,siteId,status,createdAt,expiresAt)
    VALUES(?,?,?,'draft',?,?)`,
    randomUUID(),
    digest(claim),
    site.id,
    now,
    expiresAt,
  )
  return { label: site.label, mode: site.mode, expiresAt, claim }
}

function admin(sql, me, input, now) {
  check(me?.role === 'admin' && me.active, '仅在册管理员可管理现场入驻', 403)
  const { op } = input
  if (op === 'venueList') {
    const venues = sql
      .all(
        columns +
          ' ORDER BY (s.stoppedAt IS NULL AND s.expiresAt>?) DESC, s.createdAt DESC,s.rowid DESC LIMIT 60',
        now,
        now,
      )
      .map(info)
    const common = `SELECT a.id,a.siteId AS venueId,s.label,a.kind,a.createdAt,
      a.memberId, a.profile, m.name FROM admission_claims a JOIN admission_sites s ON a.siteId=s.id
      LEFT JOIN members m ON m.id=a.memberId`
    const applications = sql
      .all(
        common +
          ` WHERE a.status='pending' AND a.expiresAt>?
      AND s.stoppedAt IS NULL AND s.expiresAt>? ORDER BY a.createdAt LIMIT 100`,
        now,
        now,
      )
      .map(({ profile, ...a }) => ({ ...a, name: JSON.parse(profile).name }))
    const recent = sql
      .all(common + " WHERE a.status='joined' ORDER BY a.createdAt DESC,a.rowid DESC LIMIT 25")
      .map(({ profile, ...a }) => a)
    return { venues, applications, recent }
  }
  if (op === 'venueCreate') {
    const { limit, hours, mode } = input
    const label = text(input.label, '入口名称', 24)
    check(['dynamic', 'review'].includes(mode), '请选择入驻方式')
    check(Number.isInteger(limit) && limit >= 1 && limit <= 500, '人数应为 1 至 500')
    check(Number.isInteger(hours) && hours >= 1 && hours <= 720, '有效时长应为 1 至 720 小时')
    check(
      sql.get('SELECT count(*) AS n FROM admission_sites WHERE stoppedAt IS NULL AND expiresAt>?', now).n <
        16,
      '使用中的入口已达 16 个，请先停用旧入口',
      409,
    )
    const id = randomUUID()
    sql.run(
      'INSERT INTO admission_sites(id,creator,label,mode,capacity,createdAt,expiresAt,seed) VALUES(?,?,?,?,?,?,?,?)',
      id,
      me.id,
      label,
      mode,
      limit,
      now,
      now + hours * hour,
      secret(),
    )
    return display(byId(sql, id, now), now)
  }
  if (op === 'venueReview') {
    check(typeof input.approve === 'boolean', '请选择审核结果')
    const claim = sql.get(
      "SELECT * FROM admission_claims WHERE id=? AND status='pending' AND expiresAt>?",
      text(input.id, '申请编号', 48),
      now,
    )
    check(claim, '申请已处理或已过期', 409)
    const site = byId(sql, claim.siteId, now)
    checkSite(site, now, input.approve)
    check(site.mode === 'review', '该入口无需审核', 409)
    if (input.approve && claim.identityHash)
      check(
        !sql.get('SELECT 1 FROM wechat_links WHERE identityHash=?', claim.identityHash),
        '该微信已有账号，请拒绝重复申请',
        409,
      )
    if (input.approve) sql.run("UPDATE admission_claims SET status='approved' WHERE id=?", claim.id)
    else
      sql.run(
        "UPDATE admission_claims SET status='denied',profile=NULL,identityHash=NULL WHERE id=?",
        claim.id,
      )
    return { status: input.approve ? 'approved' : 'denied' }
  }
  check(['venueShow', 'venueStop', 'venueRotate'].includes(op), '不支持的管理操作')
  const site = byId(sql, input.id, now)
  checkSite(site, now, op !== 'venueStop')
  if (op === 'venueStop') {
    sql.run("UPDATE admission_sites SET stoppedAt=?,seed='' WHERE id=?", now, site.id)
    sql.run("DELETE FROM admission_claims WHERE siteId=? AND status<>'joined'", site.id)
    return { status: 'stopped' }
  }
  if (op === 'venueRotate') {
    sql.run("DELETE FROM admission_claims WHERE siteId=? AND status='draft'", site.id)
    site.seed = secret()
    sql.run('UPDATE admission_sites SET seed=? WHERE id=?', site.seed, site.id)
  }
  return display(site, now)
}

function redeem(sql, input, identityHash, now) {
  check(typeof input.claim === 'string' && /^[a-f0-9]{64}$/.test(input.claim), '请重新扫描入驻码')
  const row = sql.get(
    "SELECT * FROM admission_claims WHERE claimHash=? AND expiresAt>? AND status<>'joined'",
    digest(input.claim),
    now,
  )
  if (!row && input.op === 'venuePoll') return { status: 'expired' }
  check(row, '该入驻凭证已使用或失效，请重新扫码', 410)
  const site = byId(sql, row.siteId, now)
  if (input.op === 'venueJoin') {
    check(row.status === 'draft', '已提交过申请，请查看入驻进度', 409)
    checkSite(site, now)
    check(kinds.includes(input.kind), '请选择你与创营的关系')
    const details = profile({
      avatar: 1,
      name: input.name,
      tags: input.tags ?? [],
      bio: input.bio ?? '',
      offer: '',
      seek: '',
    })
    if (identityHash) {
      check(
        !sql.get('SELECT 1 FROM wechat_links WHERE identityHash=?', identityHash),
        '该微信已有账号，请用微信登录',
        409,
      )
      check(
        !sql.get(
          "SELECT 1 FROM admission_claims WHERE identityHash=? AND status IN ('pending','approved') AND expiresAt>?",
          identityHash,
          now,
        ),
        '此微信已有申请，请回到原设备查看',
        409,
      )
    }
    row.kind = input.kind
    row.profile = JSON.stringify(details)
    row.identityHash = identityHash
    if (site.mode === 'review') {
      const waiting = sql.get(
        "SELECT COUNT(*) AS n FROM admission_claims WHERE siteId=? AND status='pending' AND expiresAt>?",
        site.id,
        now,
      ).n
      check(waiting < 500, '申请人数较多，请稍后再试', 429)
      const expiresAt = Math.min(site.expiresAt, now + 48 * hour)
      sql.run(
        `UPDATE admission_claims SET status='pending',profile=?,kind=?,createdAt=?,expiresAt=?,identityHash=? WHERE id=?`,
        row.profile,
        row.kind,
        now,
        expiresAt,
        identityHash,
        row.id,
      )
      return { status: 'pending', expiresAt }
    }
  } else {
    if (row.status === 'denied') return { status: 'denied' }
    if (row.status === 'pending') return { status: 'pending', expiresAt: row.expiresAt }
    check(row.status === 'approved' && site.mode === 'review', '申请尚未提交', 409)
    checkSite(site, now, false) // Approval already reserved this slot.
  }
  if (row.identityHash)
    check(
      !sql.get('SELECT 1 FROM wechat_links WHERE identityHash=?', row.identityHash),
      '该微信已有账号，请用微信登录',
      409,
    )
  const memberId = randomUUID()
  const details = JSON.parse(row.profile)
  insertMember(sql, { ...details, id: memberId, role: 'member', active: true })
  if (row.identityHash)
    sql.run(
      'INSERT INTO wechat_links(identityHash,memberId,linkedAt) VALUES(?,?,?)',
      row.identityHash,
      memberId,
      now,
    )
  sql.run(
    `UPDATE admission_claims SET status='joined',memberId=?,kind=?,createdAt=?,profile=NULL,identityHash=NULL WHERE id=?`,
    memberId,
    row.kind,
    now,
    row.id,
  )
  insertNotice(sql, {
    id: randomUUID(),
    userId: memberId,
    text: '欢迎加入杭州创营 OPC 社区！在 DN营里见查看近期活动吧。',
    createdAt: now,
    read: false,
  })
  return { status: 'joined', memberId }
}

export function handleVenue(sql, input, me, identityHash, now) {
  if (input.op === 'venuePoll' || input.op === 'venueJoin') return redeem(sql, input, identityHash, now)
  sql.run("DELETE FROM admission_claims WHERE expiresAt<=? AND status<>'joined'", now)
  sql.run('DELETE FROM admission_devices WHERE expiresAt<=?', now)
  sql.run('DELETE FROM admission_closed_batches WHERE expiresAt<=?', now)
  if (input.op === 'venueInspect') return inspect(sql, input.ticket, now)
  return admin(sql, me, input, now)
}
