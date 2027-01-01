import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { check } from './input.mjs'
import { currentSession, digest, identitySession, recoverMember } from './access.mjs'
import { startSession } from './community.mjs'
import { revokePairs } from './identity-pair.mjs'

// Keep each version's parameters fixed so existing credentials remain verifiable.
const format = 'scrypt-v1:'
const invalid = '登录名或密码不正确，或成员资格不可用'
const lost = '备用恢复码无效、已使用或账号不可用'
const expired = '账号状态已更新，请重新操作'
const nonce = () => randomBytes(16).toString('hex')
const backupDigest = (value) => digest('dn-web-backup/' + value)
const sessionId = (hash) => digest('dn-web-device/' + hash)

function loginName(value) {
  check(
    typeof value === 'string' && value.length <= 64 && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{3,31}$/.test(value.trim()),
    '登录名需 4–32 位，字母或数字开头，可包含点、短横线和下划线',
  )
  return value.trim().toLowerCase()
}

function password(value) {
  check(
    typeof value === 'string' &&
      value.length <= 256 &&
      !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value) &&
      value.trim() &&
      [...value].length >= 12 &&
      [...value].length <= 128,
    '密码需 12–128 个字符，不能全为空格',
  )
  return value
}

function derive(value, salt) {
  // Both node:crypto implementations support these scrypt parameters. Never
  // hold a SQLite transaction across the asynchronous key derivation.
  return new Promise((resolve, reject) => {
    scrypt(
      value,
      Buffer.from(salt, 'hex'),
      32,
      { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
      (error, bytes) => (error ? reject(error) : resolve(format + bytes.toString('hex'))),
    )
  })
}

function newBackup() {
  const raw = nonce().toUpperCase()
  return { backup: raw.match(/.{4}/g).join('-'), hash: backupDigest(raw) }
}

function browserLabel(ua) {
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh/.test(ua)
          ? 'Mac'
          : ''
  const app = /MicroMessenger/i.test(ua)
    ? '微信内网页'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : '浏览器'
  return [os, app].filter(Boolean).join(' · ')
}

// Only the coarse app/platform label is stored. Existing sessions need no migration.
export function noteBrowser(sql, result, userAgent) {
  if (!result?.token || !result.state?.me || result.state.identityOnly) return result
  sql.run(
    'INSERT OR IGNORE INTO web_devices(hash,label) VALUES(?,?)',
    digest(result.token),
    browserLabel(userAgent || ''),
  )
  return result
}

function devices(sql, session, now) {
  return sql
    .all(
      `SELECT s.hash,s.expires,p.identityOnly,d.label FROM sessions s
    LEFT JOIN session_scopes p ON s.hash=p.hash LEFT JOIN web_devices d ON s.hash=d.hash
    WHERE s.userId=? AND s.expires>? ORDER BY s.expires DESC`,
      session.me.id,
      now,
    )
    .map((row) => ({
      id: sessionId(row.hash),
      current: row.hash === session.hash,
      identityOnly: !!row.identityOnly,
      expires: row.expires,
      label: row.identityOnly ? '旧版身份登录' : row.label || '网页浏览器',
    }))
}

function removeDevice(sql, session, id, now) {
  const member = session.me.id
  let unlink = id === 'others'
  if (id === 'others') {
    sql.run('DELETE FROM sessions WHERE userId=? AND hash<>?', member, session.hash)
  } else {
    check(
      typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) && id !== sessionId(session.hash),
      '不能在这里退出本机',
    )
    const target = sql
      .all('SELECT hash FROM sessions WHERE userId=? AND expires>?', member, now)
      .find((row) => sessionId(row.hash) === id)
    check(target, '该设备已退出或不存在', 404)
    unlink = identitySession(sql, target.hash)
    sql.run('DELETE FROM sessions WHERE userId=? AND hash=?', member, target.hash)
  }
  // The legacy client can silently renew an expired session using this link.
  // Retain it on an ordinary browser revocation, never on explicit sign-out of the phone.
  if (unlink) sql.run('DELETE FROM wechat_links WHERE memberId=?', member)
  // Device codes are scoped to a member, not the issuing browser.
  sql.run("DELETE FROM access_codes WHERE memberId=? AND purpose='device'", member)
  revokePairs(sql, member)
  return { ok: true }
}

function limits() {
  const buckets = new Map()
  return (key, max) => {
    const now = Date.now()
    if (buckets.size >= 2048) {
      for (const [id, b] of buckets) if (b.until <= now) buckets.delete(id)
      if (buckets.size >= 2048) buckets.delete(buckets.keys().next().value)
    }
    let bucket = buckets.get(key)
    if (!bucket || now >= bucket.until) {
      bucket = { count: 0, until: now + 60000 }
      buckets.set(key, bucket)
    }
    check(++bucket.count <= max, '尝试次数较多，请一分钟后重试', 429)
    return () => {
      if (buckets.get(key) === bucket) buckets.delete(key)
    }
  }
}

const byId = (sql, id) => sql.get('SELECT * FROM web_accounts WHERE memberId=?', id)
const active = (sql, id) => sql.get('SELECT active FROM members WHERE id=?', id)?.active === 1
const sessionFor = (sql, auth) => {
  const session = currentSession(sql, auth)
  check(session.me.active, '成员资格已停用', 403)
  return session
}

// One closure per hub (or local database), never per process or per request.
export function webAccounts(sql, write) {
  const take = limits()
  const dummy = { salt: nonce(), passwordHash: format + nonce() + nonce() }
  let pending = 0
  return async (input, { memberRoute, auth, mp, ip, ua }) => {
    const { op } = input
    check(!mp, '请在社区网页管理登录账号', 403)
    check(
      ['info', 'revoke', 'setup', 'rotate', 'change', 'signIn', 'recover'].includes(op),
      '不支持的账号操作',
    )
    const guest = op === 'signIn' || op === 'recover'
    check(guest !== memberRoute && !(guest && auth), '账号操作入口无效', 403)
    const session = guest ? null : sessionFor(sql, auth)
    const member = session?.me.id
    const row = member ? byId(sql, member) : null
    const salt = nonce()
    if (op === 'info')
      return {
        username: row?.username ?? '',
        hasBackup: !!row?.backupHash,
        devices: devices(sql, session, Date.now()),
      }
    if (op === 'revoke') return write(() => removeDevice(sql, session, input.id, Date.now()))

    take('ip:' + digest(ip || 'local'), 75)
    const name = op === 'setup' || op === 'signIn' ? loginName(input.username) : undefined
    const next = op === 'rotate' ? undefined : password(input.password)
    const current = op === 'change' || op === 'rotate' ? password(input.currentPassword) : undefined
    const clear = take(
      op === 'signIn' ? 'login:' + digest(name) : guest ? 'recover:' + digest(ip || 'local') : 'me:' + member,
      guest && op === 'recover' ? 15 : 8,
    )
    let old = row
    if (op === 'signIn') old = sql.get('SELECT * FROM web_accounts WHERE username=?', name)
    if (op === 'recover') {
      check(typeof input.recoveryCode === 'string' && input.recoveryCode.length <= 96, lost)
      const normalized = input.recoveryCode.replace(/[\s-]/g, '').toUpperCase()
      check(/^[0-9A-F]{32}$/.test(normalized), lost)
      old = sql.get('SELECT * FROM web_accounts WHERE backupHash=?', backupDigest(normalized))
      check(old && active(sql, old.memberId), lost)
    }
    if (op === 'setup') check(!row, '此成员已设置登录账号，请刷新后重试', 409)
    if (current) check(old, '请先设置登录账号', 409)
    check(pending < 2, '正在处理其他登录，请稍后重试', 429)
    pending++
    try {
      if (op === 'signIn' || current || op === 'recover') {
        const candidate = old || dummy
        const calculated = await derive(current ?? next, candidate.salt)
        const valid = timingSafeEqual(Buffer.from(calculated), Buffer.from(candidate.passwordHash))
        if (op === 'recover') check(!valid, '新密码不能与当前密码相同')
        else check(valid && old, guest ? invalid : '当前密码不正确', guest ? 401 : 403)
      }
      const replacing = op === 'setup' || op === 'change' || op === 'recover'
      if (op === 'change') check(current !== next, '新密码不能与当前密码相同')
      const hash = replacing ? await derive(next, salt) : null
      const result = write(() => {
        const now = Date.now()
        const id = member ?? old.memberId
        if (member) check(sessionFor(sql, auth).me.id === id, expired, 409)
        check(active(sql, id), guest ? (op === 'signIn' ? invalid : lost) : '成员资格已停用', 403)
        const latest = byId(sql, id)
        if (op === 'setup') {
          check(!latest, '此成员已设置登录账号，请刷新后重试', 409)
          check(
            !sql.get('SELECT 1 FROM web_accounts WHERE username=?', name),
            '登录名已被使用，请换一个',
            409,
          )
          const backup = newBackup()
          sql.run(
            'INSERT INTO web_accounts(memberId,username,salt,passwordHash,backupHash,revision) VALUES(?,?,?,?,?,?)',
            id,
            name,
            salt,
            hash,
            backup.hash,
            nonce(),
          )
          return { backup: backup.backup }
        }
        check(latest && latest.revision === old.revision, expired, 409)
        if (op === 'rotate') {
          const backup = newBackup()
          sql.run(
            'UPDATE web_accounts SET backupHash=?, revision=? WHERE memberId=?',
            backup.hash,
            nonce(),
            id,
          )
          return { backup: backup.backup }
        }
        if (op === 'change' || op === 'recover') {
          const backup = op === 'change' ? newBackup() : null
          sql.run(
            'UPDATE web_accounts SET salt=?,passwordHash=?,backupHash=?,revision=? WHERE memberId=?',
            salt,
            hash,
            backup?.hash ?? null,
            nonce(),
            id,
          )
          recoverMember(sql, id, { keepSession: session?.hash, keepWebAccount: true })
          if (backup) return { backup: backup.backup }
        }
        return noteBrowser(sql, startSession(sql, id, now, { deviceKey: input.deviceKey }), ua)
      })
      clear()
      return result
    } finally {
      pending--
    }
  }
}
