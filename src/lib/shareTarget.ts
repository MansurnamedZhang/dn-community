import type { Kind } from './model'

export type ShareTarget = { kind: Kind | 'listing'; id: string }
export const shareLabels = { event: '活动', topic: '话题', note: '动态', listing: '小橱窗' } as const
const notices = {
  event: '邀你查看社区活动',
  topic: '邀你参与社区话题',
  note: '与你分享一条社区动态',
  listing: '邀你逛逛成员的小橱窗',
} as const

// Incoming values are identifiers, never a destination URL or an action.
export function parseTarget(kind: unknown, id: unknown): ShareTarget | undefined {
  if (kind !== 'event' && kind !== 'topic' && kind !== 'note' && kind !== 'listing') return
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return
  return { kind, id }
}
export function sharePath(target: ShareTarget) {
  const valid = parseTarget(target.kind, target.id)
  if (!valid) throw new Error('分享内容无效')
  return '/pages/share?kind=' + valid.kind + '&id=' + valid.id
}
export function shareTitle(target: ShareTarget) {
  return 'DN营里见｜' + notices[target.kind]
}
export function externalCard(target?: ShareTarget) {
  // A platform screenshot can contain private text, photos and contact details.
  const valid = target && parseTarget(target.kind, target.id)
  return {
    title: valid ? shareTitle(valid) : 'DN营里见｜杭州创营 OPC 社区',
    path: valid ? sharePath(valid) : '/pages/index',
    imageUrl:
      '/static/art/' +
      (valid?.kind === 'topic' ? 'studio' : valid?.kind === 'event' || !valid ? 'lake' : 'coffee') +
      '-thumb.png',
  }
}
// An internal card keeps the chat on the back stack. Both entry points can
// restore the content through the invitation gate if the session expires.
export function sharedDetailPath(target: ShareTarget, from: 'share' | 'card' = 'share') {
  const page = target.kind === 'listing' ? '/pages/listing' : '/pages/detail'
  return page + '?id=' + encodeURIComponent(target.id) + '&from=' + from + '&kind=' + target.kind
}
export function resumeShare(route: string | undefined, query?: Record<string, unknown>) {
  if (query?.from !== 'share' && query?.from !== 'card') return
  const target = parseTarget(query.kind, query.id)
  if (!target || route !== (target.kind === 'listing' ? 'pages/listing' : 'pages/detail')) return
  return sharePath(target)
}
export function webShareUrl(target: ShareTarget, origin: string) {
  return origin ? origin + '/#' + sharePath(target) : ''
}

// Keep references readable for older clients. Only an exact, same-site link can
// become a card. The recipient resolves it from their own authenticated snapshot.
export function cardText(target: ShareTarget, origin: string) {
  return '【' + shareLabels[target.kind] + '分享】\n' + (webShareUrl(target, origin) || sharePath(target))
}
export function readShareText(body: string, origin: string): ShareTarget | undefined {
  const pos = body.lastIndexOf('/pages/share?kind=')
  if (pos < 0) return
  const match = /^\/pages\/share\?kind=([a-z]+)&id=([a-zA-Z0-9_-]+)$/.exec(body.slice(pos))
  if (!match) return
  const ref = parseTarget(match[1], match[2])
  if (!ref) return
  if (body === cardText(ref, origin) || body === cardText(ref, '') || body === webShareUrl(ref, origin))
    return ref
}
export function compactPreview(body: string, origin: string) {
  const target = readShareText(body, origin)
  if (target) return '[' + shareLabels[target.kind] + '卡片]'
  // The server cuts inbox previews at 72 characters. A long site name can
  // leave no ID at all. Match the entire visible prefix for display only.
  if (body.length === 72 && body.startsWith('【')) {
    for (const kind of Object.keys(shareLabels) as ShareTarget['kind'][]) {
      if (cardText({ kind, id: 'x' }, origin).startsWith(body)) return '[' + shareLabels[kind] + '卡片]'
    }
  }
  return body
}
