import type { Entry, Member, TopicStatus, TopicType } from './model'

// Both the Vue clients and the server use the same stage order, labels and transition rules.
export const topicTypes = ['discussion', 'feedback', 'help', 'recruit'] as const
export const topicTypeLabels: Record<TopicType, string> = {
  discussion: '日常讨论',
  feedback: '问题反馈',
  help: '互助问答',
  recruit: '招募搭子',
}
export const topicStatuses: Record<TopicType, readonly TopicStatus[]> = {
  discussion: [],
  feedback: ['pending', 'processing', 'resolved'],
  help: ['seeking', 'resolved'],
  recruit: ['recruiting', 'closed'],
}
export const topicStatusLabels: Record<TopicStatus, string> = {
  pending: '待处理',
  processing: '处理中',
  resolved: '已解决',
  seeking: '待解答',
  recruiting: '招募中',
  closed: '已结束',
}

export function topicTypeOf(entry: Entry): TopicType {
  return entry.topic?.type ?? 'discussion'
}

export function isTopicOpen(entry: Entry) {
  const status = entry.topic?.status
  return entry.kind === 'topic' && !!status && status !== 'resolved' && status !== 'closed'
}

export function canUpdateTopic(entry: Entry, me: Member) {
  const type = topicTypeOf(entry)
  return (
    entry.kind === 'topic' &&
    type !== 'discussion' &&
    !!me.active &&
    (me.role === 'admin' || (type !== 'feedback' && me.id === entry.authorId))
  )
}

export function nextTopicStatuses(type: TopicType, current: TopicStatus): TopicStatus[] {
  const stages = topicStatuses[type]
  if (!stages.includes(current)) return []
  // Handled feedback reopens in progress. It never loses its processing history.
  return stages.filter((status) => status !== current && status !== 'pending')
}

export function compareTopicPins(a: Entry, b: Entry) {
  return (b.topic?.pinnedAt ?? 0) - (a.topic?.pinnedAt ?? 0)
}
