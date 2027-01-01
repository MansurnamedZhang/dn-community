export type Kind = 'event' | 'topic' | 'note'
export type TopicType = 'discussion' | 'feedback' | 'help' | 'recruit'
export type TopicStatus = 'pending' | 'processing' | 'resolved' | 'seeking' | 'recruiting' | 'closed'
export interface TopicUpdate {
  id: number
  actorId: string
  status: TopicStatus
  note: string
  createdAt: number
}
export interface Topic {
  type: TopicType
  status?: TopicStatus
  version: number
  pinnedAt?: number
  updates: TopicUpdate[]
}
export const listingCategories = ['产品', '服务', '闲置'] as const
export interface Listing {
  id: string
  authorId: string
  category: (typeof listingCategories)[number]
  title: string
  body: string
  images: string[]
  priceFen: number | null
  status: 'active' | 'hidden' | 'sold'
  createdAt: number
  updatedAt: number
  contact?: string
}
export interface EventPayment {
  id: string
  memberId: string
  status:
    | 'pending'
    | 'cancelled_pending'
    | 'reported'
    | 'reported_exit'
    | 'paid'
    | 'refund_requested'
    | 'refunded'
  refundUntil?: number
  exitRequestedAt?: number
  closedAt?: number
  createdAt: number
  updatedAt: number
}
export const categories = ['运动户外', '兴趣生活', '技术分享', '项目合作', '邻里互助', '日常闲聊'] as const
export type BadgeTone = 'blue' | 'amber' | 'violet' | 'rose'
export interface MemberBadge {
  label: string
  tone: BadgeTone
}
export interface Member {
  webLoginSet?: boolean
  webLoginCount?: number
  id: string
  name: string
  avatar: number
  role: 'admin' | 'member'
  management?: 'owner' | 'admin'
  staffVersion?: number
  badge?: MemberBadge
  badgeVersion?: number
  active: boolean
  bio: string
  tags: string[]
  offer: string
  seek: string
}
export interface EventBlock {
  type:
    | 'heading'
    | 'text'
    | 'quote'
    | 'list'
    | 'image'
    | 'agenda'
    | 'guest'
    | 'tips'
    | 'cost'
    | 'place'
    | 'link'
    | 'faq'
    | 'checklist'
  title?: string
  text?: string
  url?: string
  point?: string
  memberId?: string
  image?: number
  items?: { label: string; text: string }[]
}
export interface EventRole {
  name: string
  capacity: number
}
export interface EventQuestion {
  type: 'single' | 'multiple' | 'text'
  label: string
  required: boolean
  options?: string[]
}
export interface EventRules {
  mode: 'direct' | 'review' | 'invite'
  opensAt?: number
  minimum: number
  waitlist: boolean
  roster: 'members' | 'participants'
  roles: EventRole[]
  questions: EventQuestion[]
  invitees?: string[]
}
export interface EventProgram {
  template: string
  endsAt: number
  blocks: EventBlock[]
  rules: EventRules
}
export function requiresApplication(rules: EventRules) {
  return (
    rules.mode !== 'direct' ||
    rules.waitlist ||
    rules.opensAt !== undefined ||
    rules.roles.length > 0 ||
    rules.questions.length > 0
  )
}
// One optional GCJ-02 marker, in longitude,latitude order. No device location needed.
export function meetingPoint(raw?: string) {
  const parts = raw?.trim().split(/[,，]/)
  if (!parts || parts.length !== 2 || parts.some((p) => !/^[-+]?\d{1,3}(?:\.\d{1,10})?$/.test(p.trim())))
    return
  const [longitude, latitude] = parts.map(Number)
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return
  return { longitude, latitude }
}
export interface EventRequest {
  needsReconfirm?: boolean
  waitIntent?: boolean
  id: string
  memberId: string
  status: 'pending' | 'waiting' | 'offered' | 'joined' | 'rejected' | 'expired'
  role?: string
  answers: string[][]
  createdAt: number
  expiresAt?: number
  position?: number
}
export interface EventAdmission {
  invited: boolean
  locked: boolean
  formed: boolean
  waiting: number
  offered: number
  roleCounts: { joined: number; offered: number; waiting: number }[]
  mine?: EventRequest
  requests?: EventRequest[]
}
export interface TopicEngagement {
  follow?: 'result' | 'progress'
  summary?: string
  updatedAt?: number
  handlerId?: string
  acceptedId?: string
  responded?: boolean
  responseCount?: number
  interestIds?: string[]
}
export interface Entry {
  id: string
  authorId: string
  kind: Kind
  category: string
  topic?: Topic
  engagement?: TopicEngagement
  clientPostId?: string
  video?: string
  title: string
  body: string
  createdAt: number
  images: string[]
  likes: string[]
  startsAt?: number
  deadline?: number
  location?: string
  capacity?: number
  attendees: string[]
  attendeeCount?: number
  program?: EventProgram
  admission?: EventAdmission
  cancelled?: boolean
  eventVersion?: number
  postVersion?: number
  postImageBytes?: number[]
  postVideoBytes?: number
  editedAt?: number
  hidden?: boolean
  hiddenReason?: string
  feeLocked?: boolean
  feeFen?: number
  payNote?: string
  payments?: EventPayment[]
}
export interface Reply {
  id: string
  entryId: string
  authorId: string
  body: string
  createdAt: number
  replyTo?: string
}
export interface Notice {
  id: string
  text: string
  createdAt: number
  entryId?: string
  read: boolean
  removed?: boolean
}
export interface Report {
  id: string
  entryId: string
  commentId?: string
  reporterId: string
  reason: string
  createdAt: number
  excerpt: string
}
export interface PhotoMeta {
  width: number
  height: number
  art?: 'lake' | 'coffee' | 'studio'
  thumb?: string
  preview?: string
  placeholder?: string
}
export type ChatKind = 'event' | 'direct'
export interface ChatReport {
  id: string
  reporterId: string
  senderId: string
  body: string
  reason: string
  createdAt: number
  kind: ChatKind
  messageId: number
}
export interface ChatSummary {
  pinned?: boolean
  muted?: boolean
  mentions?: number
  firstUnreadId?: number
  removedIds?: number[]
  kind: ChatKind
  targetId: string
  updatedAt: number
  lastId: number
  exchangeVersion: number
  joinVersion: number
  since: number
  unread: number
  preview: string
  senderId?: string | null
  memberCount: number
}
export interface ChatMessage {
  reply?: { id: number; senderId: string; body: string }
  mentionId?: string
  removed?: boolean
  // Explicit opt-in, returned to the sender only for outbox reconciliation.
  clientId?: string
  id: number
  senderId: string
  body: string
  type: 'text' | 'system'
  createdAt: number
}
export interface ChatExchange {
  requestId: string
  status: 'incoming' | 'outgoing' | 'accepted'
}
export interface ChatPage {
  firstUnreadId?: number
  matchedIds?: string[]
  messages: ChatMessage[]
  joinVersion: number
  exchange?: ChatExchange
  lastId: number
  memberIds: string[]
  since: number
  hasMore: boolean
}
export interface ChatCommand {
  kind: ChatKind
  echo?: boolean
  pendingIds?: string[]
  targetId: string
  context?: boolean
  op:
    | 'list'
    | 'send'
    | 'sendContext'
    | 'read'
    | 'prefs'
    | 'request'
    | 'accept'
    | 'decline'
    | 'withdraw'
    | 'reveal'
  pinned?: boolean
  muted?: boolean
  replyTo?: number
  mentionId?: string
  before?: number
  after?: number
  through?: number
  joinVersion?: number
  clientId?: string
  body?: string
  requestId?: string
  wechat?: string
}
// Only a member's own payment receipt survives loss of access to a hidden event.
export interface ClosedPayment {
  hostInactive?: boolean
  id: string
  title: string
  feeFen: number
  status: 'cancelled_pending' | 'reported_exit' | 'refund_requested'
  updatedAt: number
  closedAt: number
}
export interface Snapshot {
  topicTools?: boolean
  videoPosts?: boolean
  postEditing?: boolean
  agentAccess?: boolean
  blockedIds: string[]
  unavailableDirectIds: string[]
  chatReports: ChatReport[]
  closedPayments?: ClosedPayment[]
  eventRefunds?: { id: string; title: string; feeFen: number; updatedAt: number }[]
  chats: ChatSummary[]
  imageMeta?: Record<string, PhotoMeta>
  cdnImages?: Record<string, string>
  me: Member
  members: Member[]
  entries: Entry[]
  listings: Listing[]
  comments: Reply[]
  notices: Notice[]
  announcement: string
  reports: Report[]
}
export interface Result {
  state: Snapshot
  entryId?: string
  commentId?: string
  invite?: string
  contact?: string
  token?: string
}
