import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { onLoad, onShow, onHide } from '@dcloudio/uni-app'
import type { ChatExchange, ChatKind, ChatMessage } from './model'
import {
  chatDraft,
  chatRequest,
  chatSession,
  isShared,
  member,
  phase,
  refresh,
  saveChatDraft,
  state,
  toast,
} from './store'

import { roomOutbox, type ChatRow } from './chatOutbox'

export function useChat() {
  const kind = ref<ChatKind>('direct')
  const targetId = ref('')
  // A hide/show pair can be batched into one Vue tick. The next visit must
  // still trigger enter() after the previous history was cleared.
  let visit = 0
  const active = ref(0)
  const summary = computed(() =>
    state.chats.find((c) => c.kind === kind.value && c.targetId === targetId.value),
  )
  const event = computed(() =>
    kind.value === 'event'
      ? state.entries.find((e) => e.id === targetId.value && e.kind === 'event')
      : undefined,
  )
  const peer = computed(() =>
    kind.value === 'direct'
      ? state.members.find((u) => u.id === targetId.value && u.active && u.id !== state.me.id)
      : undefined,
  )
  const recipients = ref<string[]>([])
  const participants = computed(() => recipients.value.map(member).filter((u) => u.active))
  // Two attendees can swap between snapshots without changing the count.
  const rosterKey = computed(() => {
    const item = event.value
    if (!item) return ''
    const activeIds = new Set(state.members.filter((u) => u.active).map((u) => u.id))
    return [item.authorId, ...item.attendees].filter((id) => activeIds.has(id)).join(',')
  })
  const history = ref<ChatMessage[]>([])
  const reply = ref<ChatMessage>()
  const mentionId = ref('')
  // Freeze the divider on entry. The read receipt must not make it vanish.
  const firstUnreadId = ref(0)
  const outbox = shallowRef<ReturnType<typeof roomOutbox>>()
  let detach: (() => void) | undefined
  const legacyList = ref(false)
  const verifying = ref(false)
  // Older servers do not identify individual writes. A possible match is a
  // reason to ask, never proof of delivery. Preserve the original retry key.
  const possibleEchoes = computed(() => {
    if (!legacyList.value || !initialized.value || !mayRead.value) return []
    const first = history.value[0]?.id ?? 0
    return (outbox.value?.rows.value ?? []).filter((job) => {
      if (job.sentAfter === undefined || (!job.uncertain && job.delivery !== 'sending')) return false
      const after = job.sentAfter
      return !!job.legacyCandidate || (job.uncertain && hasMore.value && first > after + 1)
    })
  })
  const pendingChecks = computed(() =>
    possibleEchoes.value
      .filter((job) => job.delivery === 'failed' && job.uncertain)
      .map((job) => {
        const hidden =
          job.legacyCandidate &&
          (removed.value.has(job.legacyCandidate) ||
            history.value.some((row) => row.id === job.legacyCandidate && row.removed))
        return hidden ? { ...job, removed: true, body: '该消息已移除' } : job
      }),
  )
  const messages = computed<ChatRow[]>(() => {
    const jobs = outbox.value?.rows.value
    if (!jobs?.length || !initialized.value) return history.value
    const rows: ChatRow[] = history.value.slice()
    // Keep failed messages by the row they followed, not permanently below
    // subsequent incoming messages. A retry joins the back of the queue.
    for (const job of jobs) {
      if (possibleEchoes.value.includes(job)) continue
      if (job.serverId && removed.value.has(job.serverId)) continue
      const anchor = job.failedAfter
      const before = anchor === undefined ? -1 : rows.findIndex((row) => row.id > anchor)
      // Keep the retry button unavailable until the in-flight history check
      // finishes. A failed history check has its own reload action.
      const row: ChatRow =
        verifying.value && job.uncertain && job.delivery === 'failed'
          ? { ...job, delivery: 'sending', verifying: true }
          : job
      if (before < 0) rows.push(row)
      else rows.splice(before, 0, row)
    }
    return rows
  })
  // Either a page or a snapshot may be first to deliver a removal. Once
  // observed in this room it takes precedence over any in-flight response.
  const pageRemovals = ref(new Set<number>())
  const removed = computed(() => new Set([...pageRemovals.value, ...(summary.value?.removedIds ?? [])]))
  const unavailable = computed(
    () =>
      kind.value === 'direct' &&
      (state.unavailableDirectIds.includes(targetId.value) || state.blockedIds.includes(targetId.value)),
  )
  // A page can arrive after a newer snapshot, including while paging backwards.
  // Redact in the retained history as well as the current viewport.
  function redact(rows: ChatMessage[]) {
    for (const row of rows) if (row.removed) pageRemovals.value.add(row.id)
    const ids = removed.value
    if (!ids.size) return rows
    return rows.map((row) => {
      if (ids.has(row.id))
        return {
          ...row,
          removed: true,
          senderId: '',
          body: '该消息已移除',
          reply: undefined,
          mentionId: undefined,
        }
      return row.reply && ids.has(row.reply.id) ? { ...row, reply: undefined } : row
    })
  }
  watch(removed, (ids, previous) => {
    if (!ids.size) return
    if (
      history.value.some((row) => (!row.removed && ids.has(row.id)) || (row.reply && ids.has(row.reply.id)))
    )
      history.value = redact(history.value)
    if (reply.value && ids.has(reply.value.id)) {
      reply.value = undefined
      if (active.value) toast('引用的消息已移除')
    } else if (reply.value?.reply && ids.has(reply.value.reply.id)) {
      reply.value = { ...reply.value, reply: undefined }
    }
    if (ids.has(firstUnreadId.value)) {
      const next = summary.value?.firstUnreadId ?? 0
      firstUnreadId.value = ids.has(next) ? 0 : next
    }
    outbox.value?.redactQuotes(ids)
    // Removals do not advance the server's lastId. Resolve outstanding
    // receipts even if a moderated message is outside the current page.
    if (outbox.value?.rows.value.length && [...ids].some((id) => !previous.has(id))) {
      recheckOutbox = true
      void fetchMessages()
    }
  })
  const exchange = ref<ChatExchange>()
  const initialized = ref(false)
  const loading = ref(false),
    loadingMore = ref(false),
    hasMore = ref(false)
  const draft = ref(''),
    error = ref(''),
    denied = ref('')
  const target = () => ({ kind: kind.value, targetId: targetId.value })
  const currentRoom = () => ({
    ...target(),
    ...(kind.value === 'event' && { joinVersion: summary.value?.joinVersion }),
  })
  const last = () => history.value[history.value.length - 1]?.id ?? 0
  const serverTail = computed(last)
  let visiblePage = 0
  let acknowledged = 0
  let pendingRead = 0
  let retryRead: ReturnType<typeof setTimeout> | undefined
  let retryList: ReturnType<typeof setTimeout> | undefined
  let attempts = 0
  let exchangeAsOf = 0
  let delayedDelta: ReturnType<typeof setTimeout> | undefined
  let requestedThrough = 0
  let loadedSince = 0
  let rosterLoaded = ''
  let poll: ReturnType<typeof setInterval> | undefined
  let pending: Promise<void> | undefined
  let again = false
  let recheckOutbox = false
  let owner = ''
  const membership = computed(
    () =>
      chatSession() +
      ':' +
      kind.value +
      ':' +
      targetId.value +
      ':' +
      state.me.id +
      ':' +
      (kind.value === 'event'
        ? (summary.value?.joinVersion ?? 'outside')
        : unavailable.value
          ? 'unavailable'
          : 'direct'),
  )
  const mayRead = computed(
    () =>
      !!(
        active.value &&
        targetId.value &&
        phase.value === 'ready' &&
        state.me.active &&
        !unavailable.value &&
        (kind.value === 'event' ? event.value && !event.value.cancelled && summary.value : peer.value)
      ),
  )
  const current = (generation: number) => generation === visiblePage && mayRead.value

  function clearPage(resetDraft: boolean) {
    visiblePage++
    clearTimeout(delayedDelta)
    requestedThrough = loadedSince = 0
    legacyList.value = verifying.value = false
    rosterLoaded = ''
    detach?.()
    detach = undefined
    outbox.value = undefined
    clearTimeout(retryRead)
    clearTimeout(retryList)
    attempts = exchangeAsOf = 0
    pending = undefined
    pendingRead = acknowledged = 0
    again = recheckOutbox = initialized.value = false
    loading.value = loadingMore.value = hasMore.value = false
    recipients.value = []
    history.value = []
    firstUnreadId.value = 0
    pageRemovals.value.clear()
    reply.value = undefined
    mentionId.value = ''
    exchange.value = undefined
    if (resetDraft) {
      draft.value = ''
    }
    error.value = ''
  }

  function failed(reason: unknown) {
    const { status, message } = reason as { status?: number; message?: string }
    if (status === 401 || status === 403 || status === 404) {
      outbox.value?.close()
      saveChatDraft(currentRoom(), '')
      clearPage(true)
      denied.value = message || '当前无法进入此会话'
      void refresh(true)
    } else error.value = message || '聊天加载失败，请重试'
  }

  // Coalesce pushes, and fetch every missing page after a reconnect.
  async function readPage(generation: number) {
    const initial = !initialized.value
    if (initial) loading.value = true
    error.value = ''
    let after = last() || loadedSince
    try {
      do {
        const roster = rosterKey.value
        const pendingIds = outbox.value?.pendingIds()
        const item = await chatRequest({
          ...target(),
          op: 'list',
          echo: true,
          ...(initial ? { context: true } : { after }),
          ...((initial || pendingIds?.length) && { pendingIds }),
        })
        if (!current(generation)) return
        if (kind.value === 'event' && item.joinVersion !== summary.value?.joinVersion) {
          failed({ status: 403, message: '入群状态已更新，请重新进入' })
          return
        }
        attempts = 0
        clearTimeout(retryList)
        loadedSince = item.since
        if (initial || pendingIds?.length) legacyList.value = !Array.isArray(item.matchedIds)
        // A send receipt may already have appended a row in this page.
        // A later removal is authoritative even for a duplicate sequence.
        const incoming = redact(item.messages)
        if (legacyList.value) outbox.value?.noteLegacyMessages(incoming)
        if (initial) {
          firstUnreadId.value = item.firstUnreadId ?? summary.value?.firstUnreadId ?? 0
          history.value = incoming
          hasMore.value = item.hasMore
          outbox.value?.anchorDetachedFailures(last())
          initialized.value = true
        } else if (item.messages.length) {
          // A direct send receipt may already have advanced the contiguous tail.
          const through = last()
          const fresh = incoming.filter((message) => message.id > through)
          if (fresh.length) history.value = history.value.concat(fresh)
        }
        outbox.value?.reconcile(item.messages, initial || !item.hasMore ? item.matchedIds : undefined)
        if (!recheckOutbox && (initial || !item.hasMore)) verifying.value = false
        if (roster === rosterKey.value) {
          recipients.value = item.memberIds
          if (mentionId.value && !item.memberIds.includes(mentionId.value)) {
            mentionId.value = ''
            toast('被提醒的成员已离群')
          }
          rosterLoaded = roster
        }
        if (item.lastId >= (summary.value?.exchangeVersion ?? 0)) {
          exchangeAsOf = item.lastId
          exchange.value = item.exchange
        }
        denied.value = ''
        if (initial || !item.hasMore || !item.messages.length) break
        after = last()
      } while (current(generation))
    } catch (e) {
      if (current(generation)) {
        failed(e)
        if (current(generation) && attempts < 2) {
          clearTimeout(retryList)
          retryList = setTimeout(() => {
            if (current(generation)) void fetchMessages()
          }, 1200 * ++attempts)
        }
      }
    } finally {
      if (generation === visiblePage) loading.value = false
    }
  }
  function fetchMessages(): Promise<void> {
    if (!mayRead.value || denied.value) return Promise.resolve()
    if (pending) {
      again = true
      return pending
    }
    const generation = visiblePage
    const work = async () => {
      do {
        again = recheckOutbox = false
        await readPage(generation)
      } while (
        current(generation) &&
        again &&
        !error.value &&
        (recheckOutbox ||
          requestedThrough > last() ||
          rosterLoaded !== rosterKey.value ||
          (summary.value?.exchangeVersion ?? 0) > exchangeAsOf)
      )
    }
    const task = work().finally(() => {
      if (pending === task) pending = undefined
    })
    pending = task
    return task
  }
  async function reload() {
    if (!active.value) return
    if (denied.value || !mayRead.value) {
      if (!(await refresh(true))) return
      enter()
    } else await fetchMessages()
  }
  async function loadOlder() {
    if (!mayRead.value || !hasMore.value || loadingMore.value || !history.value[0]) return
    const gen = visiblePage
    loadingMore.value = true
    try {
      const before = history.value[0].id
      const page = await chatRequest({ ...target(), op: 'list', echo: true, before })
      if (!current(gen)) return
      if (kind.value === 'event' && page.joinVersion !== summary.value?.joinVersion) {
        failed({ status: 403, message: '入群状态已更新，请重新进入' })
        return
      }
      if (legacyList.value) outbox.value?.noteLegacyMessages(page.messages)
      history.value = redact(page.messages).concat(history.value)
      outbox.value?.reconcile(page.messages)
      hasMore.value = page.hasMore
    } catch (e) {
      if (current(gen)) {
        if ((e as { status?: number }).status === 403) failed(e)
        else toast('加载更早的消息失败，点按重试')
      }
    } finally {
      if (gen === visiblePage) loadingMore.value = false
    }
  }
  function requestDelta(through: number, defer = false) {
    requestedThrough = Math.max(requestedThrough, through)
    clearTimeout(delayedDelta)
    // A sender also receives a push for their own write. Give the receipt a
    // short head start; never skip an intervening message from someone else.
    const gen = visiblePage
    const read = () => {
      if (current(gen) && requestedThrough > last()) void fetchMessages()
    }
    if (defer) delayedDelta = setTimeout(read, 150)
    else read()
  }

  function accepted(message: ChatMessage | undefined, id: number) {
    if (!mayRead.value || denied.value) return
    const box = outbox.value
    if (!box) return
    if (message?.removed && message.id === id) pageRemovals.value.add(id)
    if (initialized.value && message && message.id === id && id === (last() || loadedSince) + 1) {
      history.value.push(...redact([message]))
      box.reconcile([message])
    } else if (id <= last()) {
      // Covers a notification that beat the receipt, or a retry of an older
      // write. No history rows should be appended out of sequence.
      box.reconcile([{ id, senderId: state.me.id }])
    } else requestDelta(id)
  }

  // Accept synchronously. Only text submission consumes the current draft.
  function send(stickerCode?: string) {
    const body = stickerCode ?? draft.value.trim()
    if (!body || !mayRead.value || !initialized.value || loading.value || denied.value) return false
    if ([...body].length > 1000) {
      toast('每条消息最多 1000 字')
      return false
    }
    const quote = reply.value
    if (quote && (quote.id <= 0 || quote.removed || quote.type !== 'text' || removed.value.has(quote.id))) {
      reply.value = undefined
      toast('原消息已不可引用，请确认后重发')
      return false
    }
    const mention = mentionId.value
    if (
      mention &&
      (kind.value !== 'event' ||
        mention === state.me.id ||
        !recipients.value.includes(mention) ||
        state.unavailableDirectIds.includes(mention) ||
        state.blockedIds.includes(mention))
    ) {
      mentionId.value = ''
      toast('当前无法提醒该成员，请确认后重发')
      return false
    }
    if (!outbox.value?.enqueue(body, quote, mention)) return false
    reply.value = undefined
    mentionId.value = ''
    if (stickerCode === undefined) {
      draft.value = ''
      saveChatDraft(currentRoom(), '')
    }
    return true
  }

  function retrySend(id: number) {
    if (pendingChecks.value.some((job) => job.id === id && job.removed)) return false
    if (verifying.value && outbox.value?.rows.value.some((job) => job.id === id && job.uncertain))
      return false
    const box = outbox.value
    if (!mayRead.value || denied.value || !box?.valid()) return false
    const job = box.rows.value.find((item) => item.id === id)
    if (job?.invalidContext) {
      // A stale reference cannot be retried or silently downgraded. Let the
      // sender review the text, without overwriting another draft.
      if (draft.value || reply.value || mentionId.value) {
        toast('请先处理输入框中的草稿')
        return false
      }
      draft.value = job.body
      box.dismiss(id)
      toast('引用或提醒已失效，请确认内容后再发送')
      return true
    }
    if (job?.uncertain && job.mentionId) {
      // The recipient may have closed their account after the server saved
      // this message. Confirm by our own receipt before replaying an erased
      // mention. fetchMessages reconciles even receipts outside this page.
      const generation = visiblePage
      verifying.value = recheckOutbox = true
      void fetchMessages().then(() => {
        if (current(generation) && !denied.value && !error.value && box.valid()) box.retry(id)
      })
      return true
    }
    return box.retry(id)
  }
  function dismissCheck(id: number) {
    if (pendingChecks.value.some((job) => job.id === id)) outbox.value?.dismiss(id)
  }

  function markVisible(through = last(), attempt = 0) {
    if (!mayRead.value || denied.value || !through || through <= Math.max(acknowledged, pendingRead)) return
    // #ifdef H5
    if (document.hidden) return
    // #endif
    // An incoming unread message can precede a full page of our own replies
    // from another device. Only acknowledge the tail actually reached here.
    const olderUnread =
      hasMore.value && !acknowledged && through === last() && (summary.value?.unread ?? 0) > 0
    if (
      !attempt &&
      !olderUnread &&
      !history.value.some(
        (row) => row.id > acknowledged && row.id <= through && row.senderId !== state.me.id && !row.removed,
      )
    )
      return
    const gen = visiblePage
    clearTimeout(retryRead)
    pendingRead = through
    void chatRequest({ ...currentRoom(), op: 'read', through, echo: true })
      .then(() => {
        if (current(gen)) acknowledged = Math.max(acknowledged, through)
      })
      .catch((reason) => {
        if (!current(gen)) return
        // Losing this membership invalidates every read in the same visit.
        if (reason?.status === 409 && kind.value === 'event')
          return failed({ status: 403, message: '入群状态已更新，请重新进入' })
        if ([401, 403, 404].includes(reason?.status)) return failed(reason)
        if (pendingRead !== through) return
        // Retry only the position already seen, never newer off-screen messages.
        if (attempt < 2)
          retryRead = setTimeout(
            () => {
              if (current(gen)) markVisible(through, attempt + 1)
            },
            900 * (attempt + 1),
          )
      })
      .finally(() => {
        if (gen === visiblePage && pendingRead === through) pendingRead = 0
      })
  }

  function enter() {
    if (!active.value || !targetId.value || phase.value === 'init') return
    const changed = !!owner && owner !== membership.value
    clearPage(changed || !mayRead.value)
    owner = membership.value
    if (!mayRead.value) {
      denied.value =
        phase.value === 'offline'
          ? '网络不可用，请连接后重试'
          : kind.value === 'event'
            ? '仅活动发起人和已报名成员可进入有效活动群'
            : '对方已离开社区或当前无法私聊'
      return
    }
    denied.value = ''
    draft.value = chatDraft(currentRoom())
    const box = roomOutbox(
      kind.value,
      targetId.value,
      kind.value === 'event' ? summary.value?.joinVersion : undefined,
    )
    outbox.value = box
    detach = box.listen({
      tail: () => (initialized.value ? last() : undefined),
      accepted,
      uncertain: () => {
        verifying.value = true
        recheckOutbox = true
        void fetchMessages()
      },
      denied: (reason) =>
        failed(
          (reason as { status?: number })?.status === 409
            ? { status: 403, message: '入群状态已更新，请重新进入' }
            : reason,
        ),
    })
    uni.setNavigationBarTitle({ title: event.value?.title || peer.value?.name || '聊天' })
    void fetchMessages()
  }
  watch([active, targetId, phase, mayRead, membership], () => {
    if (active.value) enter()
    else if (owner !== membership.value || !state.me.active) clearPage(true)
  })
  watch(
    [
      () => summary.value?.lastId,
      () => summary.value?.memberCount,
      rosterKey,
      () => summary.value?.exchangeVersion,
    ],
    ([latest, count, roster, version], [, , previousRoster]) => {
      // A delayed or failed list request must not keep a revoked number on screen.
      if ((version ?? 0) > exchangeAsOf) exchange.value = undefined
      if (!mayRead.value || denied.value) return
      requestedThrough = Math.max(requestedThrough, latest ?? 0)
      if (kind.value === 'event' && (roster !== previousRoster || count !== recipients.value.length)) {
        void fetchMessages()
      } else if ((latest ?? 0) > last()) {
        requestDelta(latest ?? 0, !!outbox.value?.rows.value.some((row) => row.delivery === 'sending'))
      }
    },
  )
  onLoad((query) => {
    if (!query?.id || !['direct', 'event'].includes(query.kind)) {
      denied.value = '会话地址不正确'
      return
    }
    kind.value = query.kind as ChatKind
    targetId.value = query.id
  })
  onShow(() => {
    active.value = ++visit
    if (!isShared.value) {
      clearInterval(poll)
      poll = setInterval(() => {
        if (active.value) void refresh(true)
      }, 2600)
    }
    void refresh(true)
  })
  // Keep the cached copy from blocking updates once the user erases a restored draft.
  watch(draft, (text) => {
    if (!text && active.value && mayRead.value && owner === membership.value && !denied.value) {
      const room = currentRoom()
      if (chatDraft(room)) saveChatDraft(room, '')
    }
  })
  function hide() {
    // The inbox stays mounted under the room on both platforms. Update its
    // preview once on departure, not on each keystroke in a long conversation.
    if (active.value && mayRead.value && owner === membership.value && !denied.value)
      saveChatDraft(currentRoom(), draft.value)
    active.value = 0
    clearInterval(poll)
    clearPage(false)
  }
  onHide(hide)
  onUnmounted(hide)
  return {
    mayRead,
    kind,
    targetId,
    summary,
    event,
    peer,
    participants,
    messages,
    serverTail,
    initialized,
    exchange,
    loading,
    loadingMore,
    hasMore,
    denied,
    error,
    retrySend,
    verifying,
    pendingChecks,
    dismissCheck,
    reply,
    mentionId,
    firstUnreadId,
    draft,
    send,
    loadOlder,
    reload,
    markVisible,
  }
}
