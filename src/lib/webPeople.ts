import type { Member } from './model'
import { badgeLabel } from './memberBadges'

export function memberMatches(user: Member, query: string) {
  return [user.name, badgeLabel(user), user.bio, user.offer, user.seek, ...user.tags]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase())
}
