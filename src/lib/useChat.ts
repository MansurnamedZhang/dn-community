import { computed, onUnmounted, ref, watch } from 'vue'
import { onLoad, onShow, onHide } from '@dcloudio/uni-app'
import type { ChatExchange, ChatKind, ChatMessage } from './model'
import { chatRequest, isShared, member, phase, refresh, state, toast } from './store'

function requestId() {
  // Idempotency only. Access is checked separately against the current session.
  return (
    Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
  )
}

export function useChat() {
  const kind = ref<ChatKind>('direct')
  const targetId = ref('')
  const active = ref(false)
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
  const messages = ref<ChatMessage[]>([])
  const removed = computed(() => new Set(summary.value?.removedIds))
  const unavailable = computed(
    () => kind.value === 'direct' && state.unavailableDirectIds.includes(targetId.value),
  )
  // A page can arrive after a newer snapshot, including while paging backwards.
  // Redact in the retained history as well as the current viewport.
  function redact(rows: ChatMessage[]) {
    const ids = removed.value
    if (!ids.size) return rows
    return rows.map((row) =>
      ids.has(row.id) && !row.removed ? { ...row, removed: true, senderId: '', body: '该消息已移除' } : row,
    )
  }
  watch(removed, () => {
    if (messages.value.some((row) => !row.removed && removed.value.has(row.id)))
      messages.value = redact(messages.value)
  })
  const exchange = ref<ChatExchange>()
  const loading = ref(false),
    loadingMore = ref(false),
    hasMore = ref(false),
    sending = ref(false)
  const draft = ref(''),
    error = ref(''),
    denied = ref('')
  const target = () => ({ kind: kind.value, targetId: targetId.value })
  const last = () => messages.value[messages.value.length - 1]?.id ?? 0
  let visiblePage = 0
  let acknowledged = 0
  let pendingRead = 0
  let retryRead: ReturnType<typeof setTimeout> | undefined
  let retryList: ReturnType<typeof setTimeout> | undefined
  let attempts = 0
  let exchangeAsOf = 0
  // Keep a lost acknowledgement retryable even after sending another sticker
  // or returning to the text draft. Cleared on identity/membership changes.
  const pendingSends = new Map<string, { body: string; clientId: string }>()
  let poll: ReturnType<typeof setInterval> | undefined
  let pending: Promise<void> | undefined
  let again = false
  let owner = ''
  const membership = computed(
    () =>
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
    clearTimeout(retryRead)
    clearTimeout(retryList)
    attempts = exchangeAsOf = 0
    pending = undefined
    pendingRead = acknowledged = 0
    again = false
    sending.value = loading.value = loadingMore.value = hasMore.value = false
    recipients.value = []
    messages.value = []
    exchange.value = undefined
    if (resetDraft) {
      draft.value = ''
      pendingSends.clear()
    }
    error.value = ''
  }

  function failed(reason: unknown) {
    const { status, message } = reason as { status?: number; message?: string }
    if (status === 401 || status === 403 || status === 404) {
      clearPage(true)
      denied.value = message || '当前无法进入此会话'
      void refresh(true)
    } else error.value = message || '聊天加载失败，请重试'
  }

  // Coalesce pushes, and fetch every missing page after a reconnect.
  async function readPage(generation: number) {
    const start = last()
    if (!start) loading.value = true
    error.value = ''
    let after = start
    try {
      do {
        const roster = rosterKey.value
        const item = await chatRequest({ ...target(), op: 'list', ...(after ? { after } : {}) })
        if (!current(generation)) return
        if (kind.value === 'event' && item.joinVersion !== summary.value?.joinVersion) {
          failed({ status: 403, message: '入群状态已更新，请重新进入' })
          return
        }
        attempts = 0
        clearTimeout(retryList)
        if (!after) {
          messages.value = redact(item.messages)
          hasMore.value = item.hasMore
        } else if (item.messages.length) {
          messages.value = messages.value.concat(redact(item.messages))
        }
        if (roster === rosterKey.value) recipients.value = item.memberIds
        if (item.lastId >= (summary.value?.exchangeVersion ?? 0)) {
          exchangeAsOf = item.lastId
          exchange.value = item.exchange
        }
        denied.value = ''
        if (!after || !item.hasMore || !item.messages.length) break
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
        again = false
        await readPage(generation)
      } while (current(generation) && again && !error.value)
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
    if (!mayRead.value || !hasMore.value || loadingMore.value || !messages.value[0]) return
    const gen = visiblePage
    loadingMore.value = true
    try {
      const before = messages.value[0].id
      const page = await chatRequest({ ...target(), op: 'list', before })
      if (!current(gen)) return
      if (kind.value === 'event' && page.joinVersion !== summary.value?.joinVersion) {
        failed({ status: 403, message: '入群状态已更新，请重新进入' })
        return
      }
      messages.value = redact(page.messages).concat(messages.value)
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
  // A sticker is a separate message, even if the user has a text draft open.
  async function send(stickerCode?: string) {
    const body = stickerCode ?? draft.value.trim()
    if (!body || sending.value || !mayRead.value || denied.value) return false
    if ([...body].length > 1000) {
      toast('每条消息最多 1000 字')
      return false
    }
    const gen = visiblePage
    sending.value = true
    const key = stickerCode ?? ''
    const previous = pendingSends.get(key)
    const request = previous?.body === body ? previous : { body, clientId: requestId() }
    pendingSends.set(key, request)
    try {
      await chatRequest({
        ...target(),
        op: 'send',
        ...request,
        ...(kind.value === 'event' && { joinVersion: summary.value?.joinVersion }),
      })
      if (!current(gen)) return false
      if (stickerCode === undefined && draft.value.trim() === body) draft.value = ''
      pendingSends.delete(key)
      await fetchMessages()
      return current(gen)
    } catch (e) {
      if (current(gen)) {
        const reason = e as { status?: number; message?: string }
        if (reason.status === 403 || reason.status === 404) failed(e)
        else {
          if (reason.status === 409) {
            pendingSends.delete(key)
            void refresh(true)
          }
          toast(reason.message || '发送失败，请重试')
        }
      }
      return false
    } finally {
      if (gen === visiblePage) sending.value = false
    }
  }
  function markVisible(through = last(), attempt = 0) {
    if (!mayRead.value || denied.value || !through || through <= Math.max(acknowledged, pendingRead)) return
    // #ifdef H5
    if (document.hidden) return
    // #endif
    const gen = visiblePage
    clearTimeout(retryRead)
    pendingRead = through
    void chatRequest({ ...target(), op: 'read', through })
      .then(() => {
        if (current(gen)) acknowledged = Math.max(acknowledged, through)
      })
      .catch((reason) => {
        if (!current(gen) || pendingRead !== through) return
        if ([401, 403, 404].includes(reason?.status)) return failed(reason)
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
    owner = membership.value
    clearPage(changed || !mayRead.value)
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
      if (
        mayRead.value &&
        !denied.value &&
        ((latest ?? 0) > last() ||
          (kind.value === 'event' && (roster !== previousRoster || count !== recipients.value.length)))
      )
        void fetchMessages()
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
    active.value = true
    if (!isShared.value) {
      clearInterval(poll)
      poll = setInterval(() => {
        if (active.value) void refresh(true)
      }, 2600)
    }
    void refresh(true)
  })
  function hide() {
    active.value = false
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
    exchange,
    loading,
    loadingMore,
    hasMore,
    denied,
    error,
    sending,
    draft,
    send,
    loadOlder,
    reload,
    markVisible,
  }
}
