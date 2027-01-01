import { randomBytes } from 'node:crypto'
import { digest } from './access.mjs'
import { check } from './input.mjs'

const lifetime = 120000
const maxPairs = 1024

export const pairSchema = `
  CREATE TABLE IF NOT EXISTS identity_pairs (
    ticketHash TEXT PRIMARY KEY, secretHash TEXT NOT NULL, device TEXT NOT NULL,
    expiresAt INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending','approved','denied')),
    memberId TEXT REFERENCES members(id) ON DELETE CASCADE,
    sessionHash TEXT REFERENCES sessions(hash) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS pair_expiry ON identity_pairs(expiresAt);
  CREATE INDEX IF NOT EXISTS pair_session ON identity_pairs(sessionHash);
  CREATE TABLE IF NOT EXISTS pair_scans (
    ticketHash TEXT NOT NULL REFERENCES identity_pairs(ticketHash) ON DELETE CASCADE,
    memberId TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    PRIMARY KEY (ticketHash,memberId)
  );
  CREATE INDEX IF NOT EXISTS scan_member ON pair_scans(memberId);
`

export function revokePairs(sql, memberId) {
  sql.run(
    `DELETE FROM identity_pairs WHERE memberId=? OR (status='pending' AND
       ticketHash IN (SELECT ticketHash FROM pair_scans WHERE memberId=?))`,
    memberId,
    memberId,
  )
}

// The four digits are only for visual comparison. Neither side can redeem them.
function pinFor(secretHash) {
  const value = Number.parseInt(digest('pair-pin/' + secretHash).slice(0, 12), 16)
  return String(value % 10000).padStart(4, '0')
}

function start(sql, device, now) {
  sql.run('DELETE FROM identity_pairs WHERE expiresAt<=?', now)
  const { n } = sql.get('SELECT count(*) AS n FROM identity_pairs')
  check(n < maxPairs, '扫码登录请求过多，请稍后再试', 429)
  const ticket = randomBytes(16).toString('hex')
  const secret = randomBytes(32).toString('hex')
  const secretHash = digest(secret)
  const expiresAt = now + lifetime
  sql.run(
    'INSERT INTO identity_pairs(ticketHash,secretHash,device,expiresAt) VALUES(?,?,?,?)',
    digest(ticket),
    secretHash,
    ['电脑浏览器', '手机浏览器'].includes(device) ? device : '网页浏览器',
    expiresAt,
  )
  return { ticket, secret, pin: pinFor(secretHash), expiresAt }
}

function activeSession(sql, hash, memberId, now) {
  return sql.get(
    `SELECT 1 FROM sessions s JOIN members m ON s.userId=m.id
    WHERE s.hash=? AND s.userId=? AND s.expires>? AND m.active=1`,
    hash,
    memberId,
    now,
  )
}

function poll(sql, ticketHash, secret, now) {
  check(typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret), '扫码登录凭据无效')
  const secretHash = digest(secret)
  const row = sql.get(
    'SELECT status FROM identity_pairs WHERE ticketHash=? AND secretHash=? AND expiresAt>?',
    ticketHash,
    secretHash,
    now,
  )
  if (row?.status !== 'approved') return { status: row?.status ?? 'expired' }
  const used = sql.get(
    `DELETE FROM identity_pairs WHERE ticketHash=? AND secretHash=? AND expiresAt>? AND status='approved'
    RETURNING memberId, sessionHash`,
    ticketHash,
    secretHash,
    now,
  )
  if (!used || !activeSession(sql, used.sessionHash, used.memberId, now)) return { status: 'expired' }
  return { status: 'approved', memberId: used.memberId }
}

// The caller holds a write transaction through issuance of the new browser session.
export function handlePair(sql, input, session, now) {
  const { op, ticket, approve } = input
  if (op === 'pairStart') return start(sql, input.device, now)
  check(typeof ticket === 'string' && /^[a-f0-9]{32}$/.test(ticket), '扫码登录二维码无效')
  const ticketHash = digest(ticket)
  if (op === 'pairPoll') return poll(sql, ticketHash, input.secret, now)
  check(op === 'pairInspect' || op === 'pairDecision', '不支持的扫码登录操作')
  check(session?.me && session.expires > now, '登录已过期，请重新登录', 401)
  check(session.me.active, '成员资格已停用', 403)
  check(activeSession(sql, session.hash, session.me.id, now), '登录已过期，请重新登录', 401)
  const row = sql.get('SELECT * FROM identity_pairs WHERE ticketHash=? AND expiresAt>?', ticketHash, now)
  check(row, '二维码已失效，请刷新后重新扫码', 410)
  if (op === 'pairInspect') {
    const { secretHash, device, expiresAt, status } = row
    if (status === 'pending')
      sql.run('INSERT OR IGNORE INTO pair_scans(ticketHash,memberId) VALUES(?,?)', ticketHash, session.me.id)
    return { pin: pinFor(secretHash), device, expiresAt, status }
  }
  check(typeof approve === 'boolean', '请选择是否允许登录')
  const status = approve ? 'approved' : 'denied'
  if (row.status === 'pending') {
    sql.run(
      `UPDATE identity_pairs SET status=?,memberId=?,sessionHash=? WHERE ticketHash=? AND status='pending'`,
      status,
      session.me.id,
      session.hash,
      ticketHash,
    )
  } else {
    check(row.sessionHash === session.hash && row.status === status, '该二维码已处理', 409)
  }
  return { status }
}
