import type { BadgeTone, Member, MemberBadge } from './model'

export const badgeLimit = 6
export const badgeTones = ['blue', 'amber', 'violet', 'rose'] as const satisfies readonly BadgeTone[]
export const badgePresets = [
  { label: '主理人', tone: 'amber' },
  { label: '社区运营', tone: 'blue' },
  { label: '志愿者', tone: 'violet' },
  { label: '分享嘉宾', tone: 'rose' },
] as const satisfies readonly MemberBadge[]

// The green administrator badge comes exclusively from the account role.
type Identity = Pick<Member, 'role' | 'active' | 'badge'>
export function badgeLabel(user: Identity): string {
  if (!user.active) return ''
  return user.role === 'admin' ? '管理员' : user.badge?.label || ''
}

export function identityText(user: Identity & Pick<Member, 'name'>): string {
  const label = badgeLabel(user)
  return label ? user.name + ' · ' + label : user.name
}

export function badgeProblem(value: string): string {
  const label = value.trim()
  if (!label) return '请填写马甲名称'
  if ([...label].length > badgeLimit) return '马甲名称最多 6 个字'
  if (/[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))
    return '马甲名称不能含有换行或隐藏字符'
  const normalized = label.normalize('NFKC').replace(/[^a-z0-9\u3400-\u9fff]/gi, '')
  if (!normalized) return '请使用含有汉字、字母或数字的名称'
  if (/管理[员員]|超管|admin/i.test(normalized)) return '管理员标识由系统自动显示'
  return ''
}
