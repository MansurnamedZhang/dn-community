import { createHash, randomBytes } from 'node:crypto'
import { check, text } from './input.mjs'

const week = 7 * 86400000
const tenMinutes = 10 * 60000
export const digest = (value) => createHash('sha256').update(value).digest('hex')

// The caller wraps each write (including redemption and session creation) in one transaction.
export function bootstrap(sql, plainCode, now = Date.now()) {
  if (!plainCode) return
  check(typeof plainCode === 'string' && /^[a-f0-9]{24}$/i.test(plainCode), '管理员激活码格式不正确')
  const hash = digest(plainCode.toUpperCase())
  // After an unused code expires the operator must supply a new secret. Never extend it on restart.
  sql.run(
    `UPDATE access_codes SET hash=?, expires=?
    WHERE purpose='bootstrap' AND expires>0 AND expires<=? AND hash<>?
      AND NOT EXISTS (SELECT 1 FROM members WHERE role='admin')`,
    hash,
    now + week,
    now,
    hash,
  )
  sql.run(
    `INSERT INTO access_codes(hash,purpose,expires)
    SELECT ?, 'bootstrap', ?
    WHERE NOT EXISTS (SELECT 1 FROM members WHERE role='admin')
      AND NOT EXISTS (SELECT 1 FROM access_codes WHERE purpose='bootstrap')`,
    hash,
    now + week,
  )
}

export function issueCode(sql, purpose, memberId = null) {
  const invite = randomBytes(6).toString('hex').toUpperCase()
  const now = Date.now()
  sql.run("DELETE FROM access_codes WHERE purpose!='bootstrap' AND expires<=?", now)
  sql.run(
    `INSERT INTO access_codes(hash,purpose,memberId,expires) VALUES(?,?,?,?)
    ON CONFLICT(memberId,purpose) DO UPDATE SET hash=excluded.hash, expires=excluded.expires`,
    digest(invite),
    purpose,
    memberId,
    now + (purpose === 'invite' ? week : tenMinutes),
  )
  return { invite }
}

// Called only during database startup. A rollback or cold start must never revive an old code.
export function issueAdminRecovery(sql, request, now = Date.now()) {
  if (!request || request.expires <= now) return false
  const { hash, expires } = request
  check(
    /^[a-f0-9]{64}$/.test(hash) && Number.isSafeInteger(expires) && expires <= now + tenMinutes,
    '恢复参数无效',
  )
  const admin = sql.get("SELECT id FROM members WHERE role='admin' AND active=1")
  if (!admin) return false
  sql.run('CREATE TABLE IF NOT EXISTS recovery_requests (hash TEXT PRIMARY KEY)')
  if (!sql.run('INSERT OR IGNORE INTO recovery_requests VALUES(?)', hash).changes) return false
  sql.run(
    `INSERT INTO access_codes(hash,purpose,memberId,expires) VALUES(?,'recovery',?,?)
    ON CONFLICT(memberId,purpose) DO UPDATE SET hash=excluded.hash, expires=excluded.expires`,
    hash,
    admin.id,
    expires,
  )
  return true
}

export function redeemRegistration(sql, invite, now) {
  const code = text(invite, '邀请码', 24).toUpperCase()
  const hash = digest(code)
  // Keep a consumed bootstrap marker across restarts, even if the admin is later removed.
  const used =
    code.length === 24
      ? sql.get(
          `UPDATE access_codes SET expires=0
          WHERE hash=? AND purpose='bootstrap' AND expires>?
            AND NOT EXISTS (SELECT 1 FROM members WHERE role='admin')
          RETURNING purpose`,
          hash,
          now,
        )
      : sql.get(
          "DELETE FROM access_codes WHERE hash=? AND purpose='invite' AND expires>? RETURNING purpose",
          hash,
          now,
        )
  check(used, '邀请码无效、已使用或已过期')
  return used.purpose === 'bootstrap' ? 'admin' : 'member'
}

export function redeemLogin(sql, invite, now) {
  const code = text(invite, '登录码', 12).toUpperCase()
  const used = sql.get(
    `DELETE FROM access_codes
    WHERE hash=? AND purpose IN ('device','recovery') AND expires>?
      AND memberId IN (SELECT id FROM members WHERE active=1)
    RETURNING memberId, purpose`,
    digest(code),
    now,
  )
  check(used, '登录码无效、已使用或已过期')
  if (used.purpose === 'recovery') {
    // Recovery must also cut off later automatic logins from the former device.
    sql.run('DELETE FROM wechat_links WHERE memberId=?', used.memberId)
    sql.run('DELETE FROM identity_pairs WHERE memberId=?', used.memberId)
    sql.run('DELETE FROM sessions WHERE userId=?', used.memberId)
    sql.run('DELETE FROM agent_keys WHERE userId=?', used.memberId)
    sql.run('DELETE FROM access_codes WHERE memberId=?', used.memberId)
  }
  return used.memberId
}

export function sessionHash(authorization) {
  const token = /^Bearer ([a-f0-9]{64})$/i.exec(authorization)?.[1]
  check(token, '登录已过期，请重新登录', 401)
  return digest(token)
}

export function currentSession(sql, authorization) {
  const hash = sessionHash(authorization)
  const session = sql.get(
    `SELECT members.*, sessions.expires FROM members JOIN sessions ON members.id=sessions.userId
    WHERE sessions.hash=? AND sessions.expires>?`,
    hash,
    Date.now(),
  )
  check(session, '登录已过期，请重新登录', 401)
  const { expires, ...me } = session
  return { hash, me, expires }
}

export function authorizeSession(sql, authorization) {
  const { me, expires } = currentSession(sql, authorization)
  return { id: me.id, active: Boolean(me.active), role: me.role, expires }
}
