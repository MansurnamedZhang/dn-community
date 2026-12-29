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
  status: 'pending' | 'reported' | 'reported_exit' | 'paid' | 'refund_requested' | 'refunded'
  refundUntil?: number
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
  id: string
  name: string
  avatar: number
  role: 'admin' | 'member'
  badge?: MemberBadge
  badgeVersion?: number
  active: boolean
  bio: string
  tags: string[]
  offer: string
  seek: string
}
export interface Entry {
  id: string
  authorId: string
  kind: Kind
  category: string
  topic?: Topic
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
  cancelled?: boolean
  eventVersion?: number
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
export interface ChatSummary {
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
  targetId: string
  op: 'list' | 'send' | 'read' | 'request' | 'accept' | 'decline' | 'withdraw' | 'reveal'
  before?: number
  after?: number
  through?: number
  joinVersion?: number
  clientId?: string
  body?: string
  requestId?: string
  wechat?: string
}
export interface Snapshot {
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
