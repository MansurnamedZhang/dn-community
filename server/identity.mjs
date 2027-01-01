import { createHmac, randomBytes } from 'node:crypto'
import { currentSession, digest, identityRestriction, identitySession } from './access.mjs'
import { resumeSnapshot } from './repository.mjs'
import { startSession } from './community.mjs'
import { check } from './input.mjs'
import { handlePair } from './identity-pair.mjs'
import { handleVenue } from './identity-venue.mjs'

const guestOps = new Set([
  'capabilities',
  'wxLogin',
  'venueInspect',
  'venueJoin',
  'venuePoll',
  'pairStart',
  'pairPoll',
  'pairCancel',
])

const miniProgramOps = new Set([
  'capabilities',
  'wxLogin',
  'venueInspect',
  'venueJoin',
  'venuePoll',
  'profile',
  'wxBind',
  'wxUnbind',
  'pairInspect',
  'pairDecision',
])

// The client never supplies an OpenID. Resolve it before the transaction, then
// check the current session again inside the transaction before writing.
export function identityAction(
  sql,
  authorization,
  input,
  {
    memberRoute,
    wechatEnabled = false,
    identityHash = null,
    identityOnly = false,
    webIdentityVersion,
    now = Date.now(),
  },
) {
  const { op } = input
  check(typeof op === 'string' && memberRoute === !guestOps.has(op), '身份操作入口无效', 403)
  const session = memberRoute ? currentSession(sql, authorization, { allowIdentity: true }) : null
  if (identityOnly || session?.identityOnly) check(miniProgramOps.has(op), identityRestriction, 403)
  const me = session?.me
  if (session) check(me.active, '成员资格已停用', 403)
  else check(!authorization, '已登录，请使用原账号', 409)
  if (op === 'capabilities') return { wechatEnabled }
  if (op === 'profile')
    return { wechatEnabled, bound: !!sql.get('SELECT 1 FROM wechat_links WHERE memberId=?', me.id) }
  if (['wxLogin', 'wxBind', 'wxUnbind'].includes(op)) {
    check(wechatEnabled && identityHash, '暂未开通微信登录，请使用成员登录码', 503)
    const linked = sql.get('SELECT memberId FROM wechat_links WHERE identityHash=?', identityHash)
    if (op === 'wxLogin') {
      if (!linked) return { status: 'unbound' }
      check(
        sql.get('SELECT active FROM members WHERE id=?', linked.memberId)?.active,
        '成员资格已停用，请联系管理员',
        403,
      )
      return {
        status: 'joined',
        ...startSession(sql, linked.memberId, now, { deviceKey: input.deviceKey, identityOnly: true }),
      }
    }
    if (op === 'wxUnbind') {
      check(linked?.memberId === me.id, '只能由已绑定的微信解绑', 403)
      sql.run('DELETE FROM wechat_links WHERE memberId=?', me.id)
      return { status: 'unbound', bound: false }
    }
    if (linked) check(linked.memberId === me.id, '此微信已关联其他社区账号', 409)
    else {
      check(
        !sql.get('SELECT 1 FROM wechat_links WHERE memberId=?', me.id),
        '此账号已绑定其他微信，请先解绑',
        409,
      )
      sql.run(
        'INSERT INTO wechat_links(identityHash,memberId,linkedAt) VALUES(?,?,?)',
        identityHash,
        me.id,
        now,
      )
    }
    // An existing account takes precedence over any unclaimed applications.
    sql.run("DELETE FROM admission_claims WHERE identityHash=? AND status<>'joined'", identityHash)
    return { status: 'bound', bound: true }
  }
  if (op.startsWith('pair')) {
    const { memberId, ...result } = handlePair(sql, input, session, now)
    if (!memberId) return result
    check(op === 'pairPoll', '登录请求无效', 403)
    return { ...result, ...startSession(sql, memberId, now, { deviceKey: input.deviceKey }) }
  }
  check(op.startsWith('venue'), '不支持的身份操作')
  if (op === 'venueJoin' || op === 'venuePoll')
    return claimAdmission(sql, input, identityHash, now, { weixin: identityOnly, webIdentityVersion })
  const { memberId, ...result } = handleVenue(sql, input, me, identityHash, now)
  if (op === 'venueInspect') {
    if (identityOnly) sql.run('INSERT INTO identity_claims VALUES(?)', digest(result.claim))
    result.wechatEnabled = wechatEnabled
    result.deviceKey = randomBytes(32).toString('hex')
  }
  return result
}

// A device can start several applications, but only the first successful
// admission in this batch creates a member. A network retry may obtain the same
// live session for two minutes; it cannot create a session after logout.
function claimAdmission(sql, input, identityHash, now, client) {
  let identityOnly = client.weixin || !!identityHash
  const valid = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
  check(valid(input.claim) && valid(input.deviceKey), '请在扫码设备完成入驻')
  const claimHash = digest(input.claim)
  const deviceHash = digest(input.deviceKey)
  const device = sql.get('SELECT * FROM admission_devices WHERE claimHash=? AND expiresAt>?', claimHash, now)
  const sessionToken = (nonce) =>
    createHmac('sha256', nonce)
      .update('admission/' + input.claim + '/' + input.deviceKey)
      .digest('hex')
  if (device && device.deviceHash !== deviceHash) return { status: 'expired' }
  // Neither a delayed approval nor a retry without a client header can
  // turn a mini-program admission into a community bearer.
  if (identityOnly)
    sql.run(
      'INSERT OR IGNORE INTO identity_claims SELECT claimHash FROM admission_claims WHERE claimHash=?',
      claimHash,
    )
  else {
    // Pre-migration applications that asked to bind WeChat are also
    // identifiable, even if they were still awaiting approval at upgrade.
    identityOnly = !!sql.get(
      `SELECT 1 FROM admission_claims c LEFT JOIN identity_claims i ON c.claimHash=i.claimHash
       WHERE c.claimHash=? AND (c.identityHash IS NOT NULL OR i.claimHash IS NOT NULL)`,
      claimHash,
    )
  }
  // A retry can race a delayed submit. It may only read the earlier result.
  if (device && input.op === 'venueJoin') input = { ...input, op: 'venuePoll' }
  if (device?.deliveryNonce) {
    const token = sessionToken(device.deliveryNonce)
    const hash = digest(token)
    const me = sql.get(
      'SELECT m.* FROM sessions s JOIN members m ON m.id=s.userId WHERE s.hash=? AND s.expires>? AND m.active=1',
      hash,
      now,
    )
    if (!me) return { status: 'expired' }
    if (identityOnly && !identitySession(sql, hash)) {
      sql.run('INSERT OR IGNORE INTO session_scopes VALUES(?,1)', hash)
      check(identitySession(sql, hash), identityRestriction, 403)
    }
    return { status: 'joined', token, state: resumeSnapshot(sql, me, hash, client) }
  }
  if (
    !device &&
    sql.get('SELECT 1 FROM admission_closed_batches WHERE deviceHash=? AND expiresAt>?', deviceHash, now)
  ) {
    if (input.op === 'venuePoll') return { status: 'expired' }
    check(false, '本机已完成登录，请重新扫码', 409)
  }
  if (input.op === 'venuePoll' && !device) {
    // A submission may still be awaiting the WeChat exchange.
    const draft = sql.get(
      "SELECT 1 FROM admission_claims WHERE claimHash=? AND status='draft' AND expiresAt>?",
      claimHash,
      now,
    )
    return { status: draft ? 'processing' : 'expired' }
  }
  if (input.op === 'venueJoin' && !device) {
    const same = sql.get(
      `SELECT 1 FROM admission_devices d JOIN admission_claims c ON d.claimHash=c.claimHash
      WHERE d.deviceHash=? AND d.expiresAt>? AND (c.status='joined' OR
        (c.status IN ('pending','approved') AND c.siteId=(SELECT siteId FROM admission_claims WHERE claimHash=?)))`,
      deviceHash,
      now,
      claimHash,
    )
    check(!same, '此设备已提交，请返回原页面查看入驻进度', 409)
  }
  const { memberId, ...result } = handleVenue(sql, input, null, identityHash, now)
  if (result.status === 'pending' && !device)
    sql.run(
      'INSERT INTO admission_devices(claimHash,deviceHash,expiresAt) VALUES(?,?,?)',
      claimHash,
      deviceHash,
      result.expiresAt,
    )
  if (!memberId) return result
  const nonce = randomBytes(32).toString('hex')
  sql.run(
    'INSERT OR REPLACE INTO admission_devices(claimHash,deviceHash,expiresAt,deliveryNonce) VALUES(?,?,?,?)',
    claimHash,
    deviceHash,
    now + 120000,
    nonce,
  )
  return {
    ...result,
    ...startSession(sql, memberId, now, {
      token: sessionToken(nonce),
      deviceKey: input.deviceKey,
      identityOnly,
    }),
  }
}
