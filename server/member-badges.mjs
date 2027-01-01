import { badgeLimit, badgeProblem, badgeTones } from '../src/lib/memberBadges.ts'
import { check, text } from './input.mjs'

// Keep a version after removal so a stale open editor cannot reinstate a revoked badge.
export const badgeSchema = `
  CREATE TABLE IF NOT EXISTS member_badges (
    memberId TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    label TEXT, tone TEXT, version INTEGER NOT NULL CHECK(version>0),
    CHECK ((label IS NULL AND tone IS NULL) OR
      (label IS NOT NULL AND tone IS NOT NULL AND tone IN ('blue','amber','violet','rose')))
  );
`

export function attachBadges(sql, me, members) {
  const rows = new Map(sql.all('SELECT * FROM member_badges').map((row) => [row.memberId, row]))
  for (const user of [me, ...members]) {
    if (!user.active || user.role !== 'member') continue
    const row = rows.get(user.id)
    if (!row) continue
    if (row.label !== null) user.badge = { label: row.label, tone: row.tone }
    if (me.role === 'admin') user.badgeVersion = row.version
  }
}

export function setBadge(sql, input) {
  const id = text(input.memberId, '成员编号', 80)
  const target = sql.get('SELECT active, role FROM community_members WHERE id=?', id)
  check(target, '未找到成员', 404)
  check(target.active, '仅可给在册成员设置马甲', 409)
  check(target.role === 'member', '管理员标识由系统自动显示', 403)
  const current = sql.get('SELECT * FROM member_badges WHERE memberId=?', id)
  check(input.version === (current?.version ?? 0), '马甲已在其他设备更新，请重新打开设置', 409)
  const { badge } = input
  if (badge === null) {
    if (current?.label) clearBadge(sql, id)
    return
  }
  check(badge && typeof badge === 'object' && !Array.isArray(badge), '请选择马甲')
  const label = text(badge.label, '马甲名称', badgeLimit)
  const problem = badgeProblem(badge.label)
  check(!problem, problem)
  check(badgeTones.includes(badge.tone), '请选择马甲颜色')
  if (current?.label === label && current.tone === badge.tone) return
  sql.run(
    `INSERT INTO member_badges(memberId,label,tone,version) VALUES(?,?,?,1)
     ON CONFLICT(memberId) DO UPDATE SET label=excluded.label, tone=excluded.tone, version=version+1`,
    id,
    label,
    badge.tone,
  )
}

export function clearBadge(sql, id) {
  // Even a member without a badge can have an open editor on another device.
  // Suspending the member must invalidate that draft through reactivation.
  sql.run(
    `INSERT INTO member_badges(memberId,version) VALUES(?,1)
     ON CONFLICT(memberId) DO UPDATE SET label=NULL,tone=NULL,version=version+1`,
    id,
  )
}
