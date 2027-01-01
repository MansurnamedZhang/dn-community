import { digest } from './access.mjs'
import { currentAgent, recordAgentAction } from './agent-keys.mjs'
import { runAgentAction } from './agent-actions.mjs'
import { operations, validateAgentArgs } from './agent-protocol.mjs'
import { canUseOperation } from './agent-spec.mjs'
import { check } from './input.mjs'

const day = 86400000
const twoMinutes = 120000

class Preview extends Error {
  constructor(result) {
    super('Agent preview')
    this.result = result
  }
}

// A key never denotes a member session. Read the grant again inside the transaction
// even if the transport authenticated it before it awaited the request body.
export function executeAgent(sql, transaction, auth, name, input) {
  const op = operations.find((x) => x.name === name)
  check(op, '不支持的操作', 404)
  try {
    return transaction(() => {
      const grant = currentAgent(sql, auth)
      check(canUseOperation(grant.scopes, op), '该 Agent 没有此权限', 403)
      validateAgentArgs(op, input, grant.scopes)
      const { idempotencyKey, ...args } = input
      if (op.method !== 'GET' && grant.previewOnly) {
        check(args.dryRun === true, '此令牌仅允许预览，请明确传入 dryRun: true', 403)
      }
      const now = Date.now()
      // Use the exact same identifiers for the signature, lookup and actual mutation.
      if (args.entryId !== undefined) args.entryId = args.entryId.trim()
      if (args.replyTo !== undefined) args.replyTo = args.replyTo.trim()
      if (grant.lastUsedAt === null || now - grant.lastUsedAt >= 60000) {
        sql.run('UPDATE agent_keys SET lastUsedAt=? WHERE id=?', now, grant.id)
      }
      if (name === 'agent_info') {
        return {
          data: {
            name: grant.me.name,
            agent: grant.name,
            scopes: grant.scopes,
            expiresAt: grant.expiresAt,
            ...(grant.previewOnly && { previewOnly: true }),
          },
        }
      }
      const run = () => runAgentAction(sql, grant.me, name, args)
      if (op.method === 'GET') return { data: run() }
      if (args.dryRun) throw new Preview(run())
      delete args.dryRun

      // Hash each image in display order. Keep the scalar-only signature stable for old retries.
      const signature = digest(
        JSON.stringify([
          name,
          Object.keys(args)
            .sort()
            .map((k) => [k, k === 'images' ? args.images.map(digest) : args[k]]),
        ]),
      )
      const requestHash = digest(idempotencyKey ? 'key/' + idempotencyKey : 'auto/' + signature)
      sql.run('DELETE FROM agent_receipts WHERE expiresAt<=?', now)
      const previous = sql.get(
        'SELECT signature,result FROM agent_receipts WHERE keyId=? AND requestHash=?',
        grant.id,
        requestHash,
      )
      if (previous) {
        check(signature === previous.signature, '该幂等键已用于另一组参数，请更换后再提交', 409)
        // An earlier retry must never undo a member's more recent change on another device.
        if (name === 'join_event' || name === 'leave_event') {
          const joined = !!sql.get(
            'SELECT 1 FROM attendees WHERE entryId=? AND userId=?',
            args.entryId,
            grant.me.id,
          )
          check(
            joined === (name === 'join_event'),
            '报名状态已改变，未重复操作。请先核对，确认要更改后使用新的 idempotencyKey。',
            409,
          )
        }
        return { data: { ...JSON.parse(previous.result), replayed: true } }
      }

      const data = { ...run(), dryRun: false, replayed: false }
      sql.run(
        'INSERT INTO agent_receipts(keyId,requestHash,signature,result,expiresAt) VALUES(?,?,?,?,?)',
        grant.id,
        requestHash,
        signature,
        JSON.stringify(data),
        Math.min(grant.expiresAt, now + (idempotencyKey ? day : twoMinutes)),
      )
      // A normalized edit can leave the post unchanged. Keep its retry receipt only.
      if (name === 'edit_post' && data.version === args.version) return { data }
      recordAgentAction(sql, grant.me.id, grant.id, grant.name, name, now)
      return {
        data,
        changed: true,
        remind: name === 'create_event' || name === 'join_event' || name === 'leave_event',
        imagesChanged: data.imageCount > 0,
      }
    })
  } catch (error) {
    // Throwing inside transactionSync rolls back entries, notices, signups and receipts together.
    if (error instanceof Preview) return { data: { ...error.result, dryRun: true, replayed: false } }
    throw error
  }
}
