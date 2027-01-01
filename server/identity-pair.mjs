import { createHmac, randomBytes, randomInt } from 'node:crypto'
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
  CREATE TABLE IF NOT EXISTS pair_codes (
    codeHash TEXT PRIMARY KEY, grantHash TEXT NOT NULL UNIQUE,
    memberId TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    sessionHash TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,
    expiresAt INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('waiting','pending','approved','denied','used','cancelled')),
    ticketHash TEXT UNIQUE, secretHash TEXT, device TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS active_pair_code ON pair_codes(memberId)
    WHERE status IN ('waiting','pending','approved');
  CREATE INDEX IF NOT EXISTS pair_code_expiry ON pair_codes(expiresAt);
  CREATE INDEX IF NOT EXISTS pair_code_session ON pair_codes(sessionHash);
`

export function revokePairs(sql, memberId) {
  sql.run('DELETE FROM pair_codes WHERE memberId=?', memberId)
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

function deviceLabel(device) {
  return ['电脑浏览器', '手机浏览器'].includes(device) ? device : '网页浏览器'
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
    deviceLabel(device),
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

// A numeric code can only attach a single waiting browser. The phone keeps its
// grant in memory. Neither the code nor the browser ticket can approve a login.
function createCode(sql, session, now) {
  sql.run('DELETE FROM pair_codes WHERE expiresAt<=?', now)
  // Keep consumed/cancelled hashes until expiry so a replacement cannot reuse the old digits.
  sql.run(
    `UPDATE pair_codes SET status='cancelled'
     WHERE memberId=? AND status IN ('waiting','pending','approved')`,
    session.me.id,
  )
  const grant = randomBytes(32).toString('hex')
  const expiresAt = Math.min(now + lifetime, session.expires)
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    const inserted = sql.get(
      `INSERT INTO pair_codes(codeHash,grantHash,memberId,sessionHash,expiresAt,status)
       VALUES(?,?,?,?,?,'waiting') ON CONFLICT(codeHash) DO NOTHING RETURNING expiresAt`,
      digest('pair-code/' + code),
      digest(grant),
      session.me.id,
      session.hash,
      expiresAt,
    )
    if (inserted) return { status: 'waiting', code, grant, expiresAt }
  }
  check(false, '暂时无法生成临时码，请重试', 503)
}

function claimCode(sql, { code, device }, now) {
  check(typeof code === 'string' && /^\d{6}$/.test(code), '请输入 6 位数字')
  const ticket = randomBytes(16).toString('hex')
  const secret = randomBytes(32).toString('hex')
  const secretHash = digest(secret)
  const row = sql.get(
    `UPDATE pair_codes SET status='pending',ticketHash=?,secretHash=?,device=?
     WHERE codeHash=? AND status='waiting' AND expiresAt>?
     RETURNING expiresAt,memberId,sessionHash`,
    digest(ticket),
    secretHash,
    deviceLabel(device),
    digest('pair-code/' + code),
    now,
  )
  check(row && activeSession(sql, row.sessionHash, row.memberId, now), '临时码无效或已使用，请重新生成', 410)
  return { ticket, secret, pin: pinFor(secretHash), expiresAt: row.expiresAt }
}

function manageCode(sql, input, session, now) {
  const { op, grant, approve, proof } = input
  if (op === 'pairCodeCreate') return createCode(sql, session, now)
  check(typeof grant === 'string' && /^[a-f0-9]{64}$/.test(grant), '临时码已失效', 410)
  const row = sql.get(
    `SELECT * FROM pair_codes WHERE grantHash=? AND sessionHash=? AND memberId=? AND expiresAt>?`,
    digest(grant),
    session.hash,
    session.me.id,
    now,
  )
  if (op === 'pairCodeCancel') {
    if (row)
      sql.run(
        "UPDATE pair_codes SET status='cancelled' WHERE grantHash=? AND status IN ('waiting','pending')",
        row.grantHash,
      )
    return { status: 'expired' }
  }
  if (!row || row.status === 'cancelled' || row.status === 'used') {
    check(op === 'pairCodeStatus', '临时码已失效，请重新生成', 410)
    return { status: 'expired' }
  }
  const { status, expiresAt, device } = row
  // Bind the confirmation to the exact browser the owner saw, never to six digits.
  const expected = row.ticketHash && createHmac('sha256', row.grantHash).update(row.ticketHash).digest('hex')
  if (op === 'pairCodeStatus') {
    if (status !== 'pending') return { status, expiresAt }
    return { status, expiresAt, device, pin: pinFor(row.secretHash), proof: expected }
  }
  check(op === 'pairCodeDecision' && typeof approve === 'boolean', '请选择是否允许登录')
  check(expected && proof === expected, '登录请求已变更，请重新核对', 409)
  const decision = approve ? 'approved' : 'denied'
  if (status !== 'pending') check(status === decision, '登录请求已处理', 409)
  else
    sql.run("UPDATE pair_codes SET status=? WHERE grantHash=? AND status='pending'", decision, row.grantHash)
  return { status: decision }
}

function poll(sql, ticketHash, secret, now, cancel = false) {
  check(typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret), '扫码登录凭据无效')
  const secretHash = digest(secret)
  const code = sql.get(
    'SELECT status FROM pair_codes WHERE ticketHash=? AND secretHash=? AND expiresAt>?',
    ticketHash,
    secretHash,
    now,
  )
  if (cancel) {
    if (code)
      sql.run(
        "UPDATE pair_codes SET status='cancelled' WHERE ticketHash=? AND status IN ('pending','approved')",
        ticketHash,
      )
    return { status: 'expired' }
  }
  if (code) {
    if (code.status === 'pending' || code.status === 'denied') return { status: code.status }
    if (code.status !== 'approved') return { status: 'expired' }
    const used = sql.get(
      `UPDATE pair_codes SET status='used' WHERE ticketHash=? AND secretHash=? AND expiresAt>? AND status='approved'
       RETURNING memberId,sessionHash`,
      ticketHash,
      secretHash,
      now,
    )
    if (!used || !activeSession(sql, used.sessionHash, used.memberId, now)) return { status: 'expired' }
    return { status: 'approved', memberId: used.memberId }
  }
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
  if (op === 'pairStart') {
    if (input.mode === 'digits') return claimCode(sql, input, now)
    check(input.mode === undefined && input.code === undefined, '登录方式无效')
    return start(sql, input.device, now)
  }
  const validTicket = typeof ticket === 'string' && /^[a-f0-9]{32}$/.test(ticket)
  if (op === 'pairPoll' || op === 'pairCancel') {
    check(validTicket, '登录请求无效')
    return poll(sql, digest(ticket), input.secret, now, op === 'pairCancel')
  }
  const digits = ['pairCodeCreate', 'pairCodeStatus', 'pairCodeCancel', 'pairCodeDecision'].includes(op)
  check(digits || op === 'pairInspect' || op === 'pairDecision', '不支持的登录操作')
  if (!digits) check(validTicket, '扫码登录二维码无效')
  check(session?.me && session.expires > now, '登录已过期，请重新登录', 401)
  check(session.me.active, '成员资格已停用', 403)
  check(activeSession(sql, session.hash, session.me.id, now), '登录已过期，请重新登录', 401)
  if (digits) return manageCode(sql, input, session, now)
  const ticketHash = digest(ticket)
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
