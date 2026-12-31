import { randomBytes } from 'node:crypto'
import { currentSession, digest } from './access.mjs'
import { check, text } from './input.mjs'
import { canUploadImages, imageScope, operations } from './agent-spec.mjs'

const scopes = new Set(operations.map((op) => op.scope).filter(Boolean))
scopes.add(imageScope)
const day = 86400000

// Only the member session can issue or revoke grants. Never include grants in snapshots.
export function manageAgentKeys(sql, authorization, input) {
  const { me } = currentSession(sql, authorization)
  check(me.active, '成员资格已停用', 403)
  const now = Date.now()
  const { action } = input
  const allowed =
    action === 'create'
      ? ['name', 'scopes', 'days', 'requestId']
      : action === 'revoke'
        ? ['id']
        : ['requestId']
  check(
    Object.keys(input).every((k) => k === 'action' || allowed.includes(k)),
    '授权参数无效',
  )
  let token
  let requestHash
  if (action === 'create' || input.requestId !== undefined) {
    const requestId = text(input.requestId, '授权请求编号', 36)
    check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId), '授权请求编号无效')
    requestHash = digest(me.id + '/' + requestId)
  }
  if (action === 'create') {
    const name = text(input.name, 'Agent 名称', 32)
    check(!/[\x00-\x1f\x7f]/.test(name), 'Agent 名称格式不正确')
    check([7, 30, 90].includes(input.days), '请选择 7、30 或 90 天')
    check(
      Array.isArray(input.scopes) &&
        input.scopes.length > 0 &&
        input.scopes.length <= scopes.size &&
        input.scopes.every((s) => scopes.has(s)) &&
        new Set(input.scopes).size === input.scopes.length,
      '请选择允许的操作',
    )
    check(
      !input.scopes.includes(imageScope) || canUploadImages(input.scopes),
      '上传图片需要同时允许发布活动或发布话题、动态',
    )
    // Never reissue the secret on retry, including after a grant has just been revoked.
    sql.run('DELETE FROM agent_issue_requests WHERE expiresAt<=?', now)
    check(
      !sql.get('SELECT 1 FROM agent_issue_requests WHERE requestHash=?', requestHash),
      '此授权请求已经处理。',
      409,
    )
    sql.run('DELETE FROM agent_keys WHERE expiresAt<=?', now)
    const keys = sql.get('SELECT count(*) AS n FROM agent_keys WHERE userId=?', me.id)
    check(keys.n < 10, '最多可同时授权 10 个 Agent，请先撤销旧授权', 409)
    sql.run('INSERT INTO agent_issue_requests VALUES(?,?)', requestHash, now + input.days * day)
    token = 'dn_agent_' + randomBytes(32).toString('base64url')
    sql.run(
      'INSERT INTO agent_keys(id,userId,hash,name,scopes,createdAt,expiresAt) VALUES(?,?,?,?,?,?,?)',
      requestHash,
      me.id,
      digest(token),
      name,
      JSON.stringify(input.scopes),
      now,
      now + input.days * day,
    )
  } else if (action === 'revoke') {
    const id = text(input.id, '授权编号', 80)
    check(sql.run('DELETE FROM agent_keys WHERE userId=? AND id=?', me.id, id).changes, '该授权不存在', 404)
  } else {
    check(action === 'list', '不支持的授权操作')
  }
  const keys = sql
    .all(
      'SELECT id,name,scopes,createdAt,expiresAt,lastUsedAt FROM agent_keys WHERE userId=? AND expiresAt>? ORDER BY createdAt DESC,rowid DESC',
      me.id,
      now,
    )
    .map((row) => ({ ...row, scopes: JSON.parse(row.scopes) }))
  if (token) return { keys, token }
  if (requestHash && sql.get('SELECT 1 FROM agent_issue_requests WHERE requestHash=?', requestHash)) {
    return { keys, issuedId: requestHash }
  }
  return { keys }
}

export function currentAgent(sql, authorization) {
  const token = /^Bearer (dn_agent_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')?.[1]
  check(token, '请使用成员授予的 Agent 令牌', 401)
  const row = sql.get(
    'SELECT k.id,k.name,k.scopes,k.expiresAt,k.lastUsedAt,k.userId,m.name AS memberName ' +
      'FROM agent_keys k JOIN members m ON m.id=k.userId WHERE k.hash=? AND k.expiresAt>? AND m.active=1',
    digest(token),
    Date.now(),
  )
  check(row, 'Agent 授权已失效，请重新授权', 401)
  return {
    id: row.id,
    name: row.name,
    scopes: JSON.parse(row.scopes),
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    me: { id: row.userId, name: row.memberName, role: 'member', active: true },
  }
}
