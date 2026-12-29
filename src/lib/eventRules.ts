import type { EventRules } from './model'

export function eventRulesError(rules: EventRules, capacity: number, deadline: number): string {
  if (rules.mode === 'invite' && !rules.invitees?.length) return '请至少选择一名受邀成员'
  if (rules.mode === 'invite' && (rules.invitees?.length || 0) > 500) return '最多邀请 500 名成员'
  if (rules.opensAt !== undefined && !(rules.opensAt > 0 && rules.opensAt < deadline))
    return '报名开放时间须早于报名截止'
  if (!Number.isInteger(rules.minimum) || rules.minimum < 1 || rules.minimum > capacity)
    return '最低成团人数须在 1 人和总名额之间'
  if (rules.roles.length > 8 || rules.questions.length > 8) return '角色和问题分别最多 8 项'
  const names = new Set<string>()
  let total = 0
  for (const role of rules.roles) {
    const name = role.name.trim()
    if (!name || name.length > 20 || names.has(name)) return '请填写不重复的角色名，最多 20 字'
    if (!Number.isInteger(role.capacity) || role.capacity < 1) return '每种角色至少需要 1 个名额'
    names.add(name)
    total += role.capacity
  }
  if (total > 500) return '角色名额合计不能超过 500 人'
  if (total && total !== capacity) return '请核对角色名额与报名总人数'
  for (const [index, question] of rules.questions.entries()) {
    const prefix = '报名问卷第 ' + (index + 1) + ' 题'
    if (!question.label.trim() || question.label.trim().length > 80) return prefix + '请填写题目，最多 80 字'
    if (question.type === 'text') continue
    const options = (question.options || []).map((value) => value.trim())
    if (options.length < 2 || options.length > 8 || options.some((value) => !value || value.length > 40))
      return prefix + '需 2–8 个选项，每项 1–40 字'
    if (new Set(options).size !== options.length) return prefix + '选项重复'
  }
  return ''
}
