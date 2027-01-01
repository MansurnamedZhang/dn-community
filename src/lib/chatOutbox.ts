import { ref, watch } from 'vue'
import type { ChatKind, ChatMessage } from './model'
import { chatRequest, chatSession, phase, refresh, state, toast, trackPendingDirect } from './store'

type Delivery = 'queued' | 'sending' | 'failed' | 'accepted'
export type ChatRow = ChatMessage & {
  delivery?: Delivery
  failure?: string
  verifying?: boolean
  invalidContext?: boolean
}
type Outgoing = ChatRow & {
  clientId: string
  delivery: Delivery
  // Keep the original intent even if the preview is redacted while offline.
  replyTo?: number
  serverId?: number
  failedAfter?: number
  sentAfter?: number
  uncertain?: boolean
  legacyCandidate?: number
}
type Observer = {
  tail?: () => number | undefined
  accepted: (message: ChatMessage | undefined, id: number) => void
  uncertain: () => void
  denied: (reason: unknown) => void
}

// Jobs survive page navigation, but never leave memory or cross account,
// blocking or membership boundaries. The room's history only holds server IDs.
let localId = 0
const boxes = new Map<string, ReturnType<typeof makeBox>>()

export function hasPendingChatJobs() {
  for (const box of boxes.values()) {
    if (box.rows.value.some((row) => row.delivery !== 'accepted')) return true
  }
  return false
}

function makeBox(kind: ChatKind, targetId: string, joinVersion?: number) {
  const senderId = state.me.id
  const session = chatSession()
  const rows = ref<Outgoing[]>([])
  const listeners = new Set<Observer>()
  let writing = false
  let closed = false
  let knownTail = 0
  const key = kind + ':' + targetId
  // A confirmed write may leave the queue before history arrives. Keep its
  // ID excluded only for overlapping attempts with the same body. Once a
  // pending attempt leaves the box its exclusions can be collected with it.
  const otherReceipts = new WeakMap<Outgoing, Set<number>>()

  // No page listening is different from a visible, genuinely empty conversation.
  function visibleTail() {
    const tail = Math.max(-1, ...Array.from(listeners, (o) => o.tail?.() ?? -1))
    return tail < 0 ? undefined : tail
  }
  function anchorDetachedFailures(tail: number) {
    for (const job of rows.value) {
      if (job.delivery === 'failed' && job.failedAfter === undefined) job.failedAfter = tail
    }
  }

  // Legacy rows are display hints only. Match in queue order: a read for
  // a lost reply can finish while the next identical send is in flight.
  function suggest(id: number, body: string) {
    let match: Outgoing | undefined
    for (const job of rows.value) {
      if (job.serverId === id || job.legacyCandidate === id) return
      if (
        job.serverId ||
        job.legacyCandidate ||
        job.sentAfter === undefined ||
        id <= job.sentAfter ||
        job.body !== body ||
        otherReceipts.get(job)?.has(id)
      )
        continue
      if (!match && (job.delivery === 'sending' || job.uncertain)) match = job
    }
    if (match) match.legacyCandidate = id
  }

  function recordReceipt(owner: Outgoing, id: number) {
    knownTail = Math.max(knownTail, id)
    const hint = owner.legacyCandidate
    owner.serverId = id
    owner.legacyCandidate = undefined
    for (const job of rows.value) {
      if (
        job === owner ||
        job.serverId ||
        job.body !== owner.body ||
        job.sentAfter === undefined ||
        job.sentAfter >= id
      )
        continue
      if (job.legacyCandidate === id) job.legacyCandidate = undefined
      // Even a definite rejection (e.g. 429) may be retried later and lose
      // its new reply. That retry must still exclude this confirmed ID.
      const excluded = otherReceipts.get(job) ?? new Set<number>()
      excluded.add(id)
      otherReceipts.set(job, excluded)
    }
    // When two identical rows arrived before this reply, the provisional
    // match may actually belong to another outstanding send.
    if (hint !== undefined && hint !== id) suggest(hint, owner.body)
  }

  function noteLegacyMessages(messages: ChatMessage[]) {
    if (!rows.value.length || !messages.length) return
    for (const message of messages) {
      if (!message.clientId && !message.removed && message.type === 'text' && message.senderId === senderId)
        suggest(message.id, message.body)
    }
  }

  function valid() {
    if (
      closed ||
      session !== chatSession() ||
      phase.value !== 'ready' ||
      senderId !== state.me.id ||
      !state.me.active
    )
      return false
    if (kind === 'direct')
      return (
        !state.unavailableDirectIds.includes(targetId) &&
        !state.blockedIds.includes(targetId) &&
        state.members.some((m) => m.id === targetId && m.active && m.id !== senderId)
      )
    return (
      joinVersion !== undefined &&
      state.chats.some((c) => c.kind === kind && c.targetId === targetId && c.joinVersion === joinVersion) &&
      state.entries.some((e) => e.kind === 'event' && e.id === targetId && !e.cancelled)
    )
  }

  function close() {
    if (closed) return
    closed = true
    if (kind === 'direct') trackPendingDirect(targetId)
    rows.value = []
    listeners.clear()
    boxes.delete(key)
  }
  function release() {
    if (!closed && !listeners.size && !writing) {
      // Confirmed echoes will be loaded from the next page of history.
      rows.value = rows.value.filter((row) => row.delivery !== 'accepted')
      if (!rows.value.length) close()
    }
    if (!closed && !listeners.size && kind === 'direct' && valid())
      trackPendingDirect(targetId, rows.value[0]?.createdAt)
  }
  function reconcile(
    messages: Pick<ChatMessage, 'id' | 'clientId' | 'removed' | 'senderId'>[],
    matchedIds: string[] = [],
  ) {
    if (messages.length) knownTail = Math.max(knownTail, messages[messages.length - 1].id)
    if ((!messages.length && !matchedIds.length) || !rows.value.length) return
    const byClient = new Set(
      messages.filter((m) => m.senderId === senderId || m.removed).map((m) => m.clientId),
    )
    const byServer = new Set(messages.map((m) => m.id))
    for (const id of matchedIds) byClient.add(id)
    rows.value = rows.value.filter(
      (row) => !byClient.has(row.clientId) && !(row.serverId && byServer.has(row.serverId)),
    )
  }

  async function drain() {
    if (writing || closed) return
    writing = true
    try {
      while (valid()) {
        const item = rows.value.find((row) => row.delivery === 'queued')
        if (!item) break
        item.delivery = 'sending'
        // Keep the original boundary across manual retries of the same intent.
        item.sentAfter ??= Math.max(knownTail, visibleTail() ?? 0)
        try {
          const response = await chatRequest({
            kind,
            targetId,
            joinVersion,
            // Older servers must reject a context-bearing message instead
            // of silently delivering the body without the quote or alert.
            op: item.replyTo || item.mentionId ? 'sendContext' : 'send',
            echo: true,
            body: item.body,
            clientId: item.clientId,
            ...(item.replyTo !== undefined && { replyTo: item.replyTo }),
            ...(item.mentionId && { mentionId: item.mentionId }),
          })
          if (!valid()) break
          // A push may already have confirmed this message while the HTTP
          // response was still in transit. Never resurrect a removed message.
          if (response.id) recordReceipt(item, response.id)
          if (!rows.value.includes(item)) continue
          if (!response.id) throw new Error('未收到发送确认')
          item.delivery = 'accepted'
          for (const observer of listeners) observer.accepted(response.message, response.id)
        } catch (error) {
          if (!valid()) break
          const status = (error as { status?: number }).status
          // The original may have been moderated after the acknowledgement
          // was lost. That key is spent; this does not invalidate the room.
          if (status === 409 && (error as Error).message?.startsWith('消息标识已使用')) {
            rows.value = rows.value.filter((row) => row.clientId !== item.clientId)
            for (const observer of listeners) observer.uncertain()
            continue
          }
          if (status === 401 || status === 403 || status === 404 || (status === 409 && kind === 'event')) {
            const observers = [...listeners]
            close()
            for (const observer of observers) observer.denied(error)
            if (!observers.length) void refresh(true)
            return
          }
          if (!rows.value.includes(item)) continue
          item.failedAfter = visibleTail()
          // A 2xx response without a usable receipt is also ambiguous.
          const uncertain = !status || (status >= 200 && status < 300) || status === 408 || status >= 500
          if (uncertain) item.uncertain = true
          item.delivery = 'failed'
          if ((status === 422 || status === 400) && (item.replyTo || item.mentionId)) {
            item.reply = undefined
            item.invalidContext = true
            item.failure = '引用或提醒已失效，点此重新编辑'
          } else item.failure = status === 429 ? '发送频繁，稍后重试' : '发送失败，点此重试'
          // The write may have succeeded even when the acknowledgement was
          // lost. Retry only on user action, using exactly the same clientId.
          if (uncertain || status === 409) for (const observer of listeners) observer.uncertain()
        }
      }
    } finally {
      writing = false
      if (!closed && !valid()) close()
      else release()
    }
  }

  function enqueue(body: string, quote?: ChatMessage, mentionId?: string) {
    if (!valid()) return false
    if (rows.value.length >= 50) {
      toast('待发送消息较多，请稍后再试')
      return false
    }
    const id = --localId
    const clientId =
      Date.now().toString(36) + '-' + (-id).toString(36) + '-' + Math.random().toString(36).slice(2)
    rows.value.push({
      id,
      clientId,
      body,
      type: 'text',
      senderId,
      createdAt: Date.now(),
      delivery: 'queued',
      ...(quote && {
        replyTo: quote.id,
        reply: { id: quote.id, senderId: quote.senderId, body: quote.body },
      }),
      ...(mentionId && { mentionId }),
    })
    void drain()
    return true
  }
  function retry(id: number) {
    if (!valid()) return false
    const index = rows.value.findIndex((row) => row.id === id && row.delivery === 'failed')
    if (index < 0 || rows.value[index].invalidContext) return false
    const [row] = rows.value.splice(index, 1)
    row.delivery = 'queued'
    row.failedAfter = undefined
    row.failure = undefined
    rows.value.push(row)
    void drain()
    return true
  }
  function dismiss(id: number) {
    if (!valid()) return
    rows.value = rows.value.filter(
      (row) => row.id !== id || row.delivery !== 'failed' || !(row.uncertain || row.invalidContext),
    )
  }
  function redactQuotes(known?: Set<number>) {
    if (!rows.value.some((item) => item.reply)) return
    const ids =
      known ?? new Set(state.chats.find((c) => c.kind === kind && c.targetId === targetId)?.removedIds)
    for (const item of rows.value) if (item.reply && ids.has(item.reply.id)) item.reply = undefined
  }
  function listen(observer: Observer) {
    listeners.add(observer)
    return () => {
      listeners.delete(observer)
      release()
    }
  }
  // A queued retry can already exist on the server after a lost reply.
  // Include it even when another request is currently ahead of it.
  const pendingIds = () => rows.value.map((row) => row.clientId)
  return {
    rows,
    valid,
    close,
    listen,
    enqueue,
    reconcile,
    retry,
    dismiss,
    pendingIds,
    anchorDetachedFailures,
    noteLegacyMessages,
    redactQuotes,
  }
}

export function roomOutbox(kind: ChatKind, targetId: string, joinVersion?: number) {
  const key = kind + ':' + targetId
  const existing = boxes.get(key)
  if (existing?.valid()) return existing
  existing?.close()
  const box = makeBox(kind, targetId, joinVersion)
  boxes.set(key, box)
  return box
}

// Also retire detached jobs (e.g. after returning to the inbox).
watch(
  [
    phase,
    () => state.me,
    () => state.chats,
    () => state.unavailableDirectIds,
    () => state.blockedIds,
    () => state.members,
    () => state.entries,
  ],
  () => {
    for (const box of boxes.values()) {
      if (!box.valid()) box.close()
      else box.redactQuotes()
    }
  },
)
