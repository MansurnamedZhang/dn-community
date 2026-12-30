import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { digest } from '../server/access.mjs'
import { startSession, authenticated } from '../server/community.mjs'
import { check } from '../server/input.mjs'
import { isClosed } from '../server/account-closure.mjs'
import { insertMember } from '../server/repository.mjs'
import { seedTrial } from '../server/trial-fixtures.mjs'

const maxLifetime = 30 * 86400000
const trialName = 'trial-v1-'
// The existing gateway accepts only 64 lowercase hex digits. This public tag
// selects a database, never a user. Authentication still requires a valid session.
const trialTag = digest('dn-community:isolated-trial-session:v1').slice(0, 16)
const unavailable = '测试身份已过期或已停用，请联系管理员'

// This binding contains only a verifier, an independent tenant id and absolute times.
// An invalid or missing setting must never change a normal member's login.
export function trialConfig(raw) {
  if (!raw) return null
  try {
    const { id, codeHash, issuedAt, expiresAt } = JSON.parse(raw)
    if (
      typeof id === 'string' &&
      /^[a-f0-9]{32}$/.test(id) &&
      typeof codeHash === 'string' &&
      /^[a-f0-9]{64}$/.test(codeHash) &&
      Number.isSafeInteger(issuedAt) &&
      Number.isSafeInteger(expiresAt) &&
      issuedAt > 0 &&
      expiresAt > issuedAt &&
      expiresAt - issuedAt <= maxLifetime
    )
      return {
        name: trialName + digest([id, codeHash, issuedAt, expiresAt].join(':')),
        codeHash,
        issuedAt,
        expiresAt,
      }
  } catch {
    // No configuration or submitted credentials in logs.
  }
  return null
}

export function requireTrial(config, now = Date.now()) {
  check(config && config.issuedAt <= now && now < config.expiresAt, unavailable, 401)
}

function matches(config, data) {
  if (!config || typeof data.invite !== 'string' || !/^[a-f0-9]{12}$/i.test(data.invite)) return false
  if (!Object.keys(data).every((k) => k === 'invite' || k === 'deviceKey')) return false
  return timingSafeEqual(
    Buffer.from(digest(data.invite.toUpperCase()), 'hex'),
    Buffer.from(config.codeHash, 'hex'),
  )
}

// The shipped mini program uses HTTPS for live changes. Its native image requests
// carry a signed numeric session row id, not an Authorization header.
export async function trialRoute(request, url, raw, inputBody) {
  const auth = request.headers.get('Authorization')
  const mp = request.headers.get('X-DN-Client') === 'weixin'
  const path = url.pathname
  const image = path.startsWith('/api/images/')
  const signedTrialImage = image && /^8\d{14}\./.test(url.searchParams.get('access') || '')
  const tagged = auth?.startsWith('Bearer ' + trialTag)
  const login = !auth && raw && mp && path === '/api/login' && request.method === 'POST'
  if (!tagged && !signedTrialImage && !login) return null
  const config = trialConfig(raw)
  if (login) {
    if (!config || !matches(config, await inputBody(request.clone(), 4096))) return null
  } else if (tagged) {
    check(
      mp && ['/api/state', '/api/action', '/api/changes', '/api/logout'].includes(path),
      '该入口不支持测试身份',
      403,
    )
    check(/^Bearer [a-f0-9]{64}$/.test(auth), unavailable, 401)
  } else {
    check(!auth && signedTrialImage, '图片访问凭证无效', 403)
  }
  requireTrial(config)
  return { name: config.name, request }
}

export function trialLogin(sql, config, input) {
  const now = Date.now()
  requireTrial(config, now)
  check(matches(config, input), '登录码无效或已过期', 401)
  // The existing client removes pending admissions after any successful login.
  check(input.deviceKey === undefined, '请使用没有待处理入驻申请的设备体验，以保留原申请', 409)
  sql.run(
    'CREATE TABLE IF NOT EXISTS trial_identity (slot INTEGER PRIMARY KEY CHECK(slot=1), memberId TEXT NOT NULL REFERENCES members)',
  )
  let id = sql.get('SELECT memberId FROM trial_identity WHERE slot=1')?.memberId
  if (!id) {
    id = seedTrial(sql, now, config.expiresAt)
    sql.run('INSERT INTO trial_identity VALUES(1,?)', id)
  } else if (isClosed(sql, id)) {
    // Only an explicit new sign-in can create another test identity. Never
    // reopen a closed member, reuse its ID, or restore its deleted data.
    id = randomUUID()
    insertMember(sql, {
      id,
      name: '阿禾 · 体验成员',
      avatar: 16,
      role: 'member',
      active: true,
      tags: [],
      bio: '',
      offer: '',
      seek: '',
    })
    sql.run('UPDATE trial_identity SET memberId=? WHERE slot=1', id)
  }
  const member = sql.get('SELECT role, active FROM members WHERE id=?', id)
  check(member?.role === 'member' && member.active, unavailable, 403)
  const { token } = startSession(sql, id, now, { token: trialTag + randomBytes(24).toString('hex') })
  // Reserve a numeric range only inside this empty-by-construction SQLite database.
  // Re-read the snapshot after moving the row so signed image paths use its final id.
  sql.run(
    'UPDATE sessions SET expires=MIN(expires,?), rowid=CASE WHEN rowid<800000000000000 THEN rowid+800000000000000 ELSE rowid END WHERE hash=?',
    config.expiresAt,
    digest(token),
  )
  return { token, ...authenticated(sql, 'Bearer ' + token, undefined, { shared: true }) }
}
