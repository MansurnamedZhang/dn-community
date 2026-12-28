export type Kind = 'event' | 'topic' | 'note'
export const categories = ['运动户外', '兴趣生活', '技术分享', '项目合作', '邻里互助', '日常闲聊'] as const
export interface Member {
  id: string
  name: string
  avatar: number
  role: 'admin' | 'member'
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
export interface Snapshot {
  me: Member
  members: Member[]
  entries: Entry[]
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
  token?: string
}
