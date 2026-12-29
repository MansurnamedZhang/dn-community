import type { Entry, Listing } from './model'
import { priceLabel } from './money'
import { dateBadge } from './presentation'
import { topicTypeLabels, topicTypeOf } from './topics'
import { shareLabels, sharePath, type ShareTarget } from './shareTarget'

export type PosterTheme = 'lake' | 'sunset' | 'night'
export interface PosterContent {
  theme: PosterTheme
  url: string
  summary?: {
    kind: ShareTarget['kind']
    title: string
    detail: string
  }
}

type Item = Entry | Listing
function cleanTitle(title: string) {
  return title.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim()
}

export function canAddSummary(item: Item, viewer: string) {
  return !!viewer && viewer === item.authorId && !!cleanTitle(item.title)
}

function detail(item: Item) {
  if (!('kind' in item)) return item.category + '  ·  ' + priceLabel(item.priceFen)
  if (item.kind === 'event') {
    const time = item.startsAt
    const price = item.feeFen ? priceLabel(item.feeFen) + '/人' : '免费'
    if (!time) return price
    const { month, day, weekday } = dateBadge(new Date(time).toISOString())
    const local = new Date(time + 8 * 3600000)
    return (
      local.getUTCFullYear() +
      '.' +
      month +
      '.' +
      day +
      '  ' +
      weekday +
      ' ' +
      local.toISOString().slice(11, 16) +
      '  ·  ' +
      price
    )
  }
  const purpose = item.kind === 'topic' ? topicTypeLabels[topicTypeOf(item)] : '社区动态'
  return purpose + '  ·  ' + item.category
}

// This is the only data handed to the renderer. A generic invitation has no post metadata.
export function makePoster(
  target: ShareTarget,
  item: Item | undefined,
  viewer: string,
  url: string,
  theme: PosterTheme,
  includeSummary: boolean,
): PosterContent | undefined {
  if (!viewer || !item || item.id !== target.id || ('kind' in item ? item.kind : 'listing') !== target.kind)
    return
  if ('kind' in item ? item.cancelled || item.hidden : item.status !== 'active') return
  // The URL always comes from shareUrl. Refuse to render a mismatched link or added credentials.
  if (
    !/^(?:https:\/\/[a-z0-9.-]+(?::\d+)?|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)\/#\//i.test(url) ||
    url.slice(url.indexOf('/#')) !== '/#' + sharePath(target)
  )
    return
  const result: PosterContent = { theme, url }
  if (includeSummary && canAddSummary(item, viewer)) {
    result.summary = { kind: target.kind, title: cleanTitle(item.title), detail: detail(item) }
  }
  return result
}

export function summaryHint(kind: ShareTarget['kind']) {
  if (kind === 'event') return '显示活动标题、时间和费用'
  if (kind === 'listing') return '显示橱窗标题、分类和价格'
  return '显示' + shareLabels[kind] + '标题和分类'
}
