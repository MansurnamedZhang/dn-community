import { check, text } from './input.mjs'
import { clearBadge } from './member-badges.mjs'
import { revokePairs } from './identity-pair.mjs'

// members.role remains the original, bootstrap-only ownership record. Recovery
// and bootstrap continue to use that table, never a delegated administrator.
export const staffSchema = `
  CREATE TABLE IF NOT EXISTS staff_grants (
    memberId TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    version INTEGER NOT NULL CHECK(version>0),
    changedBy TEXT NOT NULL REFERENCES members(id), updatedAt INTEGER NOT NULL
  );
  CREATE VIEW IF NOT EXISTS community_members AS
    SELECT m.id,m.name,m.avatar,
      CASE WHEN m.active=1 AND g.enabled=1 THEN 'admin' ELSE m.role END AS role,
      m.active,m.bio,m.tags,m.offer,m.seek,
      CASE WHEN m.role='admin' THEN 'owner'
           WHEN m.active=1 AND g.enabled=1 THEN 'admin' END AS management,
      COALESCE(g.version,0) AS staffVersion
    FROM members m LEFT JOIN staff_grants g ON g.memberId=m.id;
`

// Membership suspension must also invalidate a role dialog opened before the
// suspension. A reactivation never restores any former delegation.
function saveGrant(sql, id, actorId, now, enabled) {
  sql.run(
    `INSERT INTO staff_grants(memberId,enabled,version,changedBy,updatedAt) VALUES(?,?,1,?,?)
     ON CONFLICT(memberId) DO UPDATE SET enabled=excluded.enabled,version=version+1,
       changedBy=excluded.changedBy,updatedAt=excluded.updatedAt`,
    id,
    Number(enabled),
    actorId,
    now,
  )
}

export function clearStaff(sql, id, actorId, now) {
  saveGrant(sql, id, actorId, now, false)
}

export function requireOwner(sql, actor) {
  check(
    sql.get("SELECT 1 FROM members WHERE id=? AND active=1 AND role='admin'", actor.id),
    '仅社区负责人可操作',
    403,
  )
}

// Called within the same transaction as currentSession and the resulting snapshot.
export function setStaff(sql, actor, input, notify, now) {
  requireOwner(sql, actor)
  const memberId = text(input.memberId, '成员编号', 80)
  const { level, version } = input
  check(level === 'admin' || level === 'member', '请选择有效的管理权限')
  check(Number.isSafeInteger(version) && version >= 0, '缺少有效的权限版本')
  const target = sql.get(
    `SELECT active,role,management,staffVersion FROM community_members
       WHERE id=? AND NOT EXISTS (SELECT 1 FROM closed_accounts WHERE memberId=?)`,
    memberId,
    memberId,
  )
  check(target, '未找到成员', 404)
  check(memberId !== actor.id && target.management !== 'owner', '不能修改负责人的权限', 403)
  check(target.active, '仅可设置在册成员的管理权限', 409)
  check(target.staffVersion === version && target.role !== level, '权限已变更，请刷新后重新确认', 409)

  const grant = level === 'admin'
  saveGrant(sql, memberId, actor.id, now, grant)
  if (!grant) {
    // The previous handler can no longer release a claim after demotion.
    sql.run(
      'UPDATE topics SET version=version+1 WHERE entryId IN (SELECT entryId FROM topic_details WHERE handlerId=?)',
      memberId,
    )
    sql.run('UPDATE topic_details SET handlerId=NULL,updatedAt=? WHERE handlerId=?', now, memberId)
  }
  // Existing sessions re-check access on every request. Invalidate unused
  // handoffs and previously signed URLs at both privilege boundaries.
  sql.run('DELETE FROM access_codes WHERE memberId=?', memberId)
  sql.run('DELETE FROM invites WHERE memberId=?', memberId)
  sql.run(
    'DELETE FROM admission_devices WHERE claimHash IN (SELECT claimHash FROM admission_claims WHERE memberId=?)',
    memberId,
  )
  revokePairs(sql, memberId)
  sql.run('UPDATE sessions SET imageKey=randomblob(32) WHERE userId=?', memberId)
  clearBadge(sql, memberId)
  notify(
    sql,
    memberId,
    grant
      ? '你已被任命为社区管理员，可在「我的」进入社区管理。'
      : '你的社区管理权限已撤销，仍可作为普通成员使用社区。',
  )
}
