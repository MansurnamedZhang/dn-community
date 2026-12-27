import type { Member } from './model'

export function memberMatches(user: Member, query: string) {
  return [user.name, user.bio, user.offer, user.seek, ...user.tags]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase())
}
