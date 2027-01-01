import { randomBytes } from 'node:crypto'
import { currentSession, digest } from './access.mjs'
import { check, text } from './input.mjs'
import { canUploadImages, operations, imageScope } from './agent-spec.mjs'

const scopes = new Set(operations.map((op) => op.scope).filter(Boolean))
scopes.add(imageScope)
const day = 86400000
const fields = {
  list: ['requestId'],
  create: ['name', 'scopes', 'previewOnly', 'days', 'requestId'],
  update: ['id', 'revision', 'name', 'scopes', 'previewOnly'],
  rotate: ['id', 'revision', 'name', 'scopes', 'previewOnly', 'days', 'requestId'],
  pause: ['id', 'revision'],
  resume: ['id', 'revision'],
  revoke: ['id', 'revision'],
}

// Keys issued before controls were introduced keep their exact scopes and start at revision 0.
const keyQuery = `SELECT k.id,k.name,k.scopes,k.createdAt,k.expiresAt,k.lastUsedAt,
  COALESCE(c.revision,0) AS revision, COALESCE(c.paused,substr(k.hash,1,1)='!') AS paused,
  COALESCE(c.previewOnly,0) AS previewOnly
  FROM agent_keys k LEFT JOIN agent_key_controls c ON c.keyId=k.id
  WHERE k.userId=? AND k.expiresAt>?`

function keyInfo(row) {
  return { ...row, scopes: JSON.parse(row.scopes), paused: !!row.paused, previewOnly: !!row.previewOnly }
}

function proposedGrant(input) {
  const name = text(input.name, 'Agent 名称', 32)
  check(!/[\x00-\x1f\x7f]/.test(name), 'Agent 名称格式不正确')
  const { previewOnly, scopes: requested } = input
  check(
    typeof previewOnly === 'boolean' || (input.action === 'create' && previewOnly === undefined),
    '请选择是否仅预览',
  )
  check(
    Array.isArray(requested) &&
      requested.length > 0 &&
      requested.length <= scopes.size &&
      requested.every((s) => scopes.has(s)) &&
      new Set(requested).size === requested.length,
    '请选择允许的操作',
  )
  check(
    !requested.includes(imageScope) || canUploadImages(requested),
    '上传图片需要同时允许发起活动或发布话题、动态',
  )
  check(!requested.includes('posts:edit') || requested.includes('posts:read'), '编辑帖子需要同时允许查看帖子')
  return { name, scopes: requested, previewOnly: previewOnly ?? false }
}

function ownedKey(sql, userId, input, now) {
  const id = text(input.id, '授权编号', 80)
  if (input.action !== 'revoke' || input.revision !== undefined) {
    check(Number.isSafeInteger(input.revision) && input.revision >= 0, '授权版本无效')
  }
  // A managed key with missing controls must not be restored as an ordinary key.
  const guard = input.action === 'revoke' ? '' : " AND (c.keyId IS NOT NULL OR substr(k.hash,1,1)<>'!')"
  const row = sql.get(keyQuery + ' AND k.id=?' + guard, userId, now, id)
  check(row, '该授权不存在或已过期', 404)
  check(input.revision === undefined || row.revision === input.revision, '授权已改变，请刷新后重试', 409)
  return keyInfo(row)
}

function saveControls(sql, id, revision, paused, previewOnly) {
  // A legacy Worker only recognizes bare digests. Once issued or adjusted by this
  // version a key needs its controls and issue-id mapping, even after a resume.
  // Never let a downgrade silently discard those semantics.
  sql.run("UPDATE agent_keys SET hash='!'||hash WHERE id=? AND substr(hash,1,1)<>'!'", id)
  sql.run(
    `INSERT INTO agent_key_controls(keyId,revision,paused,previewOnly) VALUES(?,?,?,?)
     ON CONFLICT(keyId) DO UPDATE SET revision=excluded.revision,paused=excluded.paused,previewOnly=excluded.previewOnly`,
    id,
    revision,
    Number(paused),
    Number(previewOnly),
  )
}

// Keep a minimal per-member log independent of the lifetime of individual grants.
// Never pass an input object, a receipt or any credentials to the history table.
export function recordAgentAction(sql, userId, keyId, name, action, now) {
  sql.run(
    'INSERT INTO agent_history(userId,keyId,name,action,at) VALUES(?,?,?,?,?)',
    userId,
    keyId,
    name,
    action,
    now,
  )
  sql.run('DELETE FROM agent_history WHERE at<=?', now - 30 * day)
  sql.run(
    `DELETE FROM agent_history WHERE rowid IN
     (SELECT rowid FROM agent_history WHERE userId=? ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 50)`,
    userId,
  )
}

function issue(sql, userId, input, requestHash, now) {
  const { name, scopes, previewOnly } = proposedGrant(input)
  check([7, 30, 90].includes(input.days), '请选择 7、30 或 90 天')
  // Check before looking up the old key so a retried rotation is recognized after replacement.
  sql.run('DELETE FROM agent_issue_requests WHERE expiresAt<=?', now)
  check(
    !sql.get('SELECT 1 FROM agent_issue_requests WHERE requestHash=?', requestHash),
    '此授权请求已经处理。',
    409,
  )
  sql.run('DELETE FROM agent_keys WHERE expiresAt<=?', now)
  const old = input.action === 'rotate' ? ownedKey(sql, userId, input, now) : null
  if (!old) {
    const keys = sql.get('SELECT count(*) AS n FROM agent_keys WHERE userId=?', userId)
    check(keys.n < 10, '最多可同时授权 10 个 Agent，请先撤销旧授权', 409)
  }
  const expiresAt = now + input.days * day
  // An expired requestId may be reused, but a stale operation must never target its successor.
  const issuedId = randomBytes(32).toString('hex')
  const token = 'dn_agent_' + randomBytes(32).toString('base64url')
  sql.run('INSERT INTO agent_issue_requests VALUES(?,?)', requestHash, expiresAt)
  sql.run('INSERT INTO agent_issue_ids(requestHash,keyId) VALUES(?,?)', requestHash, issuedId)
  sql.run(
    'INSERT INTO agent_keys(id,userId,hash,name,scopes,createdAt,expiresAt) VALUES(?,?,?,?,?,?,?)',
    issuedId,
    userId,
    digest(token),
    name,
    JSON.stringify(scopes),
    now,
    expiresAt,
  )
  saveControls(sql, issuedId, 0, old?.paused ?? false, previewOnly)
  if (old) sql.run('DELETE FROM agent_keys WHERE userId=? AND id=?', userId, old.id)
  recordAgentAction(sql, userId, issuedId, name, input.action, now)
  return { token, issuedId }
}

function change(sql, userId, input, now) {
  const { action } = input
  const key = ownedKey(sql, userId, input, now)
  if (action === 'revoke') {
    sql.run('DELETE FROM agent_keys WHERE userId=? AND id=?', userId, key.id)
  } else {
    if (action === 'update') {
      const next = proposedGrant(input)
      check(
        next.scopes.every((scope) => key.scopes.includes(scope)) && (!key.previewOnly || next.previewOnly),
        '增加权限或解除仅预览限制需要换发令牌',
        403,
      )
      sql.run(
        'UPDATE agent_keys SET name=?,scopes=? WHERE id=?',
        next.name,
        JSON.stringify(next.scopes),
        key.id,
      )
      key.name = next.name
      key.previewOnly = next.previewOnly
    } else {
      const paused = action === 'pause'
      check(key.paused !== paused, '授权状态已改变，请刷新后重试', 409)
      key.paused = paused
    }
    saveControls(sql, key.id, key.revision + 1, key.paused, key.previewOnly)
  }
  recordAgentAction(sql, userId, key.id, key.name, action, now)
}

// The caller owns one write transaction, including the session check and any rotation.
export function manageAgentKeys(sql, authorization, input) {
  const { me, hash } = currentSession(sql, authorization)
  check(me.active, '成员资格已停用', 403)
  // Local demo identities and the isolated trial's reserved session rows cannot grant access.
  check(
    !['admin', 'member', 'other'].includes(me.id) &&
      !sql.get('SELECT 1 FROM sessions WHERE hash=? AND rowid>=800000000000000', hash),
    '测试身份不支持此入口',
    403,
  )
  check(
    input && typeof input === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(input)),
    '授权参数无效',
  )
  const { action } = input
  check(typeof action === 'string' && Object.hasOwn(fields, action), '不支持的授权操作')
  check(
    Object.keys(input).every((k) => k === 'action' || fields[action].includes(k)),
    '授权参数无效',
  )
  const now = Date.now()
  const issuing = action === 'create' || action === 'rotate'
  let requestHash
  if (issuing || input.requestId !== undefined) {
    const requestId = text(input.requestId, '授权请求编号', 36)
    check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId), '授权请求编号无效')
    requestHash = digest(me.id + '/' + requestId)
  }
  let issued
  if (issuing) issued = issue(sql, me.id, input, requestHash, now)
  else if (action !== 'list') change(sql, me.id, input, now)
  else {
    sql.run('DELETE FROM agent_history WHERE at<=?', now - 30 * day)
    // Before random key IDs, the request hash doubled as the key ID.
    if (requestHash)
      issued = sql.get(
        `SELECT COALESCE(i.keyId,r.requestHash) AS issuedId FROM agent_issue_requests r
       LEFT JOIN agent_issue_ids i ON i.requestHash=r.requestHash
       WHERE r.requestHash=? AND r.expiresAt>?`,
        requestHash,
        now,
      )
  }

  const keys = sql.all(keyQuery + ' ORDER BY k.createdAt DESC,k.rowid DESC', me.id, now).map(keyInfo)
  const history = sql.all(
    'SELECT keyId,name,action,at FROM agent_history WHERE userId=? ORDER BY at DESC,rowid DESC LIMIT 50',
    me.id,
  )
  return { keys, history, ...issued }
}

export function currentAgent(sql, authorization) {
  const token = /^Bearer (dn_agent_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1]
  check(token, '请使用成员授予的 Agent 令牌', 401)
  const hash = digest(token)
  const row = sql.get(
    `SELECT k.id,k.name,k.scopes,k.expiresAt,k.lastUsedAt,k.userId,m.name AS memberName,c.previewOnly
     FROM agent_keys k JOIN members m ON m.id=k.userId LEFT JOIN agent_key_controls c ON c.keyId=k.id
     WHERE k.hash IN (?,?) AND (k.hash=? OR c.keyId IS NOT NULL)
       AND k.expiresAt>? AND m.active=1 AND COALESCE(c.paused,0)=0`,
    hash,
    '!' + hash,
    hash,
    Date.now(),
  )
  check(row, 'Agent 授权已失效，请重新授权', 401)
  return {
    id: row.id,
    name: row.name,
    scopes: JSON.parse(row.scopes),
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    previewOnly: !!row.previewOnly,
    me: { id: row.userId, name: row.memberName, role: 'member', active: true },
  }
}
