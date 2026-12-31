<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onUnmounted, ref, watch } from 'vue'
import { onHide, onResize, onShow } from '@dcloudio/uni-app'
import { act, back, clock, dayKey, detail, eventTime, member, now, person, state, toast } from '@/lib/store'
import { useChat } from '@/lib/useChat'
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import DnIcon from '@/components/Icon.vue'
import WechatExchange from '@/components/WechatExchange.vue'
import ChatBlockButton from '@/components/ChatBlockButton.vue'
import ShareCard from '@/components/ShareCard.vue'
import { readCard } from '@/lib/share'
import StickerPicker from './StickerPicker.vue'
import { readSticker } from '@/lib/stickers'
// #ifdef H5
import { keyboardButton, useDesktop } from '@/lib/webLayout'
import PageBar from '@/components/web/PageBar.vue'
import ChatComposer from './ChatComposer'
const desktop = useDesktop()
// #endif

const {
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
  draft,
  send,
  loadOlder,
  reload,
  markVisible,
} = useChat()
const group = computed(() => kind.value === 'event')
const blocked = computed(() => !group.value && state.blockedIds.includes(targetId.value))
const available = computed(() => mayRead.value && !denied.value)
// Match the server's trimmed Unicode code-point count. One emoji can occupy
// two UTF-16 code units in a native textarea.
const draftLength = computed(() => [...draft.value.trim()].length)
const canSend = computed(
  () =>
    available.value &&
    initialized.value &&
    draftLength.value > 0 &&
    draftLength.value <= 1000 &&
    !loading.value,
)
const counting = computed(() => draftLength.value >= 900)
const expanded = ref(false)
const showStickers = ref(false)
const checkItem = computed(() => pendingChecks.value[0])
const checking = ref(false)
watch(
  () => checkItem.value?.id,
  () => {
    checking.value = false
  },
)
const failedStickers = ref(new Set<string>())
function closeStickers() {
  showStickers.value = false
}
function toggleRoster() {
  closeStickers()
  expanded.value = !expanded.value
}
function focusComposer(event?: FocusEvent | { detail: { height?: number } }) {
  // #ifdef MP-WEIXIN
  if (exchangeOpen.value) return
  composerFocused = true
  const height = typeof event?.detail === 'object' && event.detail.height
  if (height || Date.now() < pendingUntil) keyboard.value = height || pendingHeight
  pendingUntil = 0
  // #endif
  expanded.value = false
  closeStickers()
}
function toggleStickers() {
  if (showStickers.value) return closeStickers()
  expanded.value = false
  showStickers.value = true
  // #ifdef MP-WEIXIN
  uni.hideKeyboard()
  blurComposer()
  // #endif
}
watch([() => state.me.id, kind, targetId, available], closeStickers)
onHide(closeStickers)
const lines = ref(1)
const keyboard = ref(0)
const exchangeOpen = ref(false)
let composerFocused = false
let pendingHeight = 0
let pendingUntil = 0
function blurComposer() {
  // #ifdef MP-WEIXIN
  composerFocused = false
  pendingUntil = 0
  keyboard.value = 0
  // #endif
}
function exchangeDialog(open: boolean) {
  exchangeOpen.value = open
  blurComposer()
  if (open) {
    closeStickers()
    uni.hideKeyboard()
  }
}
function composerKeyboard(event: { detail: { height: number } }) {
  // Native textareas may receive the dialog input's keyboard events too.
  // #ifdef MP-WEIXIN
  if (exchangeOpen.value) return
  if (!composerFocused) {
    // A keyboard event may precede focus. Never move the room on that event alone.
    pendingHeight = event.detail.height
    pendingUntil = pendingHeight ? Date.now() + 300 : 0
    return
  }
  // #endif
  keyboard.value = event.detail.height
}
// #ifdef MP-WEIXIN
onHide(blurComposer)
watch([available, group, error, loading], () => {
  // A refresh can remove the child before its close event reaches this page.
  if (exchangeOpen.value && (!available.value || group.value || error.value || loading.value))
    exchangeDialog(false)
})
// #endif
const eventInfo = computed(() => {
  const item = event.value
  return [
    item?.hidden && '已下架',
    item?.cancelled ? '已取消' : eventTime(item?.startsAt || 0),
    item?.location,
  ]
    .filter(Boolean)
    .join(' · ')
})

function timestamp(ms: number) {
  const day = dayKey(ms)
  const today = dayKey(now.value)
  if (day === today) return clock(ms)
  if (day === today - 1) return '昨天 ' + clock(ms)
  const date = new Date(day * 86400000)
  const year = date.getUTCFullYear()
  const prefix = year === new Date(today * 86400000).getUTCFullYear() ? '' : year + '年'
  return prefix + (date.getUTCMonth() + 1) + '月' + date.getUTCDate() + '日 ' + clock(ms)
}
const authors = computed(() => new Map(state.members.map((user) => [user.id, user])))
const rows = computed(() =>
  messages.value.map((message, index, all) => {
    const time = message.createdAt
    const previous = all[index - 1]?.createdAt
    return {
      ...message,
      // Keep the same DOM/image node when a local bubble gets its server ID.
      key: message.clientId ? 'out-' + message.clientId : 'in-' + message.id,
      pending: message.delivery === 'queued' || message.delivery === 'sending',
      share: message.type === 'text' ? readCard(message.body) : undefined,
      sticker:
        message.type === 'text' &&
        !message.removed &&
        !failedStickers.value.has(message.clientId || String(message.id))
          ? readSticker(message.body)
          : undefined,
      user: authors.value.get(message.senderId) ?? member(message.senderId),
      mine: message.senderId === state.me.id,
      host: message.senderId === event.value?.authorId,
      stamp:
        !previous || time - previous >= 300000 || dayKey(time) !== dayKey(previous) ? timestamp(time) : '',
    }
  }),
)
const reporting = ref<number>()
const reason = ref('')
const submitting = ref(false)
const selected = computed(() =>
  reporting.value
    ? rows.value.find((row) => row.id === reporting.value && !row.mine && !row.removed && row.type === 'text')
    : undefined,
)
function startReport(id: number) {
  closeStickers()
  reason.value = ''
  reporting.value = id
  expanded.value = false
}
function cancelReport() {
  reporting.value = undefined
  reason.value = ''
}
watch([() => state.me.id, targetId, available], cancelReport)
watch(selected, (row) => {
  if (!row) cancelReport()
})
onHide(cancelReport)
async function report() {
  if (!selected.value || !reason.value.trim() || submitting.value || !available.value) return
  const owner = state.me.id
  const messageId = selected.value.id
  submitting.value = true
  try {
    const result = await act('reportMessage', {
      kind: kind.value,
      targetId: targetId.value,
      messageId,
      reason: reason.value.trim(),
    })
    if (result && owner === state.me.id && reporting.value === messageId) {
      cancelReport()
      toast('举报已提交')
    }
  } finally {
    submitting.value = false
  }
}

const page = getCurrentInstance()!.proxy!
const anchor = ref('')
const scrollTop = ref(0)
const unseen = ref(false)
let following = true
let height = 0
let lastTop = 0

function checkBottom(distance: number) {
  following = distance < 32
  if (following) {
    unseen.value = false
    markVisible()
  }
}
function onScroll(e: { detail: { scrollHeight: number; scrollTop: number } }) {
  lastTop = e.detail.scrollTop
  if (height) checkBottom(e.detail.scrollHeight - lastTop - height)
}
async function resizeLog() {
  if (!available.value || !messages.value.length) return
  if (following) {
    anchor.value = ''
    await nextTick()
    anchor.value = 'chat-end'
  }
  await nextTick()
  // A short conversation fits without firing a scroll event.
  const query = uni.createSelectorQuery().in(page)
  query.select('.chat-log').boundingClientRect()
  query.select('#chat-end').boundingClientRect()
  query.exec(([log, end]) => {
    if (!log?.height || !end) return
    height = log.height
    checkBottom(end.bottom - log.bottom)
  })
}
function latest() {
  following = true
  return resizeLog()
}
onShow(() => {
  failedStickers.value.clear()
  void resizeLog()
})
onResize(resizeLog)
// On narrow screens the counter takes a new line even after the textarea
// reaches its maximum height. Only follow the end if the reader was there.
watch([available, keyboard, expanded, lines, counting, error, reporting, showStickers], resizeLog)
watch([checking, () => checkItem.value?.id], resizeLog)
// A late summary can reveal an unread message on an earlier page. Measure
// the visible end again without moving someone who is browsing history.
watch(
  () => summary.value?.unread,
  (unread) => {
    if (unread && following && initialized.value && hasMore.value) void resizeLog()
  },
)
watch(serverTail, (id, previous) => {
  if (!id) {
    anchor.value = ''
    unseen.value = false
    following = true
    height = lastTop = scrollTop.value = 0
    return
  }
  if (!previous || following) void latest()
  else unseen.value = true
})

function rowOffset(id: number) {
  return new Promise<number | undefined>((resolve) => {
    const query = uni.createSelectorQuery().in(page)
    query.select('.chat-log').boundingClientRect()
    query.select('#chat-row-' + id).boundingClientRect()
    query.exec(([log, row]) => resolve(log && row ? row.top - log.top + lastTop : undefined))
  })
}
async function older() {
  const first = messages.value[0]?.id
  if (!first || loadingMore.value) return
  anchor.value = ''
  scrollTop.value = lastTop
  const before = await rowOffset(first)
  await loadOlder()
  if (messages.value[0]?.id === first) return
  await nextTick()
  const after = await rowOffset(first)
  if (before !== undefined && after !== undefined) scrollTop.value = lastTop + after - before
}
function submit() {
  if (canSend.value && send()) {
    lines.value = 1
    void latest()
  }
}
function sendSticker(code: string) {
  if (!showStickers.value || !available.value || loading.value || !readSticker(code)) return
  if (send(code)) void latest()
}
function retry(id: number) {
  const row =
    messages.value.find((item) => item.id === id) ?? pendingChecks.value.find((item) => item.id === id)
  if (!row || !retrySend(id)) return
  failedStickers.value.delete(row.clientId || String(id))
  void latest()
}
function press(e: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(e)
  // #endif
}
// #ifdef H5
// Read the native composition state so selecting a Chinese IME candidate never sends a message.
function shortcut(e: KeyboardEvent) {
  if (!desktop.value || e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  if (!e.repeat) void submit()
}
const viewport = window.visualViewport
function fitViewport() {
  keyboard.value =
    viewport && viewport.scale === 1
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      : 0
}
function onVisibility() {
  if (!document.hidden) void resizeLog()
}
document.addEventListener('visibilitychange', onVisibility)
viewport?.addEventListener('resize', fitViewport)
viewport?.addEventListener('scroll', fitViewport)
onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  viewport?.removeEventListener('resize', fitViewport)
  viewport?.removeEventListener('scroll', fitViewport)
})
// #endif
</script>

<template>
  <!-- #ifdef H5 -->
  <PageBar :title="group ? '活动群聊' : '私聊'" />
  <!-- #endif -->
  <view
    class="chat-room"
    :class="{ 'has-roster': group && available, typing: keyboard > 0, picking: showStickers }"
    :style="{ bottom: keyboard ? keyboard + 'px' : '' }"
  >
    <view v-if="!available" class="room-state" @keydown="press">
      <view class="room-symbol">
        <DnIcon :name="denied ? 'shield-check' : 'messages-square'" color="green" :size="48" />
      </view>
      <view class="section-title">
        {{
          blocked ? '你已拉黑该成员' : denied ? '暂时无法进入聊天' : error ? '聊天加载失败' : '正在加载会话…'
        }}
      </view>
      <text v-if="blocked" class="state-note">双方无法私聊、私聊分享或交换微信</text>
      <text v-else-if="denied || error" class="state-note">{{ denied || error }}</text>
      <view v-if="blocked || denied || error" class="row state-actions">
        <button class="secondary" role="button" tabindex="0" @tap="back()">返回</button>
        <ChatBlockButton v-if="blocked" :member-id="targetId" />
        <button v-else class="primary" role="button" tabindex="0" :disabled="loading" @tap="reload()">
          重试
        </button>
      </view>
    </view>
    <template v-else>
      <view class="row room-heading" @keydown="press">
        <button
          v-if="group && event"
          class="row room-target"
          role="button"
          tabindex="0"
          aria-label="查看活动详情"
          @tap="detail(targetId)"
        >
          <view class="room-symbol"><DnIcon name="calendar-days" color="green" :size="40" /></view>
          <view class="room-text">
            <view class="cut room-title">{{ event.title }}</view>
            <view v-if="eventInfo" class="cut hint">{{ eventInfo }}</view>
          </view>
          <text class="desktop-label">活动详情</text>
          <DnIcon name="chevron-right" color="muted" :size="28" />
        </button>
        <button
          v-else-if="peer"
          class="row room-target"
          role="button"
          tabindex="0"
          aria-label="查看个人主页"
          @tap="person(targetId)"
        >
          <Avatar :user="peer" :size="80" />
          <view class="room-text">
            <view class="cut room-title"><MemberName :user="peer" /></view>
            <view v-if="peer.bio" class="cut hint">{{ peer.bio }}</view>
          </view>
          <text class="profile-link">个人主页</text>
          <DnIcon name="chevron-right" color="muted" :size="28" />
        </button>
        <button
          v-if="group"
          class="row members-toggle"
          role="button"
          tabindex="0"
          :aria-expanded="expanded"
          @tap="toggleRoster"
        >
          <DnIcon :name="expanded ? 'x' : 'users'" color="green" :size="32" />
          {{ expanded ? '收起' : '群成员 ' + participants.length }}
        </button>
        <ChatBlockButton v-else-if="peer" :member-id="targetId" />
      </view>
      <view v-if="group" class="roster" :class="{ expanded }" @keydown="press">
        <view class="row roster-heading">
          <DnIcon name="users" color="green" :size="36" />
          群成员
          <text class="hint">{{ participants.length }}</text>
        </view>
        <scroll-view class="roster-list" scroll-y>
          <button
            v-for="user in participants"
            :key="user.id"
            class="row roster-user"
            role="button"
            tabindex="0"
            @tap="person(user.id)"
          >
            <Avatar :user="user" :size="66" />
            <view class="cut"><MemberName :user="user" /></view>
            <text v-if="user.id === state.me.id" class="hint">我</text>
            <text v-if="user.id === event?.authorId" class="host">发起人</text>
            <view class="roster-arrow"><DnIcon name="chevron-right" color="muted" :size="28" /></view>
          </button>
        </scroll-view>
      </view>
      <view class="room-main">
        <WechatExchange
          v-if="!group && !error && !loading"
          :exchange="exchange"
          :target-id="targetId"
          :composer-keyboard="keyboard"
          @dialog="exchangeDialog"
          @changed="reload"
        />
        <view v-if="error" class="row room-error" @keydown="press">
          <text>{{ error }}</text>
          <button class="retry" role="button" tabindex="0" :disabled="loading" @tap="reload()">重试</button>
        </view>
        <view v-if="checkItem" class="delivery-check" @keydown="press">
          <button class="row check-heading" role="button" tabindex="0" @tap="checking = !checking">
            <text>{{ pendingChecks.length }} 条消息待核对</text>
            <text class="retry">{{ checking ? '收起' : '查看' }}</text>
          </button>
          <view v-if="checking" class="check-detail">
            <text>未收到发送确认，请先核对聊天记录。</text>
            <scroll-view class="check-preview" scroll-y>
              <text selectable user-select>{{ checkItem.body }}</text>
            </scroll-view>
            <view class="row check-actions">
              <button role="button" tabindex="0" @tap="dismissCheck(checkItem.id)">
                {{ checkItem.removed ? '清除提示' : '已发出，清除提示' }}
              </button>
              <button
                v-if="!checkItem.removed"
                class="check-retry"
                role="button"
                tabindex="0"
                :disabled="verifying"
                @tap="retry(checkItem.id)"
              >
                {{ verifying ? '核对中' : '重试发送' }}
              </button>
            </view>
          </view>
        </view>
        <view class="chat-stream" @keydown="press" @tap="closeStickers">
          <scroll-view
            v-if="messages.length"
            class="chat-log"
            scroll-y
            :scroll-top="scrollTop"
            :scroll-into-view="anchor"
            @scroll="onScroll"
          >
            <view class="history">
              <button
                v-if="hasMore || loadingMore"
                class="earlier"
                role="button"
                tabindex="0"
                :disabled="loadingMore"
                @tap="older"
              >
                {{ loadingMore ? '正在加载…' : '加载更早的消息' }}
              </button>
            </view>
            <view class="chat-items">
              <view v-for="row in rows" :key="row.key" class="chat-item">
                <view v-if="row.stamp" class="chat-time">{{ row.stamp }}</view>
                <view
                  v-if="row.type === 'system' || row.removed"
                  :id="'chat-row-' + row.id"
                  class="chat-system"
                >
                  <text selectable user-select>{{ row.body }}</text>
                </view>
                <view
                  v-else
                  :id="'chat-row-' + row.id"
                  class="message"
                  :class="{ mine: row.mine, pending: row.pending, failed: row.delivery === 'failed' }"
                >
                  <button
                    class="chat-avatar"
                    role="button"
                    tabindex="0"
                    :aria-label="'查看' + row.user.name + '的主页'"
                    :disabled="!row.user.id"
                    @tap="person(row.senderId)"
                  >
                    <Avatar :user="row.user" :size="72" />
                  </button>
                  <view class="message-body">
                    <view v-if="group" class="row sender">
                      <view class="cut"><MemberName :user="row.user" /></view>
                      <text v-if="row.host" class="host">发起人</text>
                    </view>
                    <ShareCard v-if="row.share" :target="row.share" clickable />
                    <image
                      v-else-if="row.sticker"
                      class="chat-sticker"
                      :class="{ wide: row.sticker.wide }"
                      :src="row.sticker.src"
                      :aria-label="row.sticker.code"
                      :data-code="row.sticker.code"
                      mode="aspectFit"
                      @error="failedStickers.add(row.clientId || String(row.id))"
                    />
                    <text v-else class="chat-bubble" selectable user-select>{{ row.body }}</text>
                    <button
                      v-if="!row.mine"
                      class="report-message"
                      role="button"
                      tabindex="0"
                      :disabled="submitting"
                      :aria-label="'举报' + row.user.name + '的消息'"
                      @tap="startReport(row.id)"
                    >
                      举报
                    </button>
                  </view>
                  <button
                    v-if="row.delivery === 'failed'"
                    class="retry-send"
                    role="button"
                    tabindex="0"
                    :aria-label="row.failure"
                    @tap.stop="retry(row.id)"
                  >
                    <text class="failure-icon">!</text>
                    <text>重试</text>
                  </button>
                  <view
                    v-else-if="row.pending"
                    class="delivery-clock"
                    :aria-label="row.verifying ? '核对中' : row.delivery === 'queued' ? '排队中' : '发送中'"
                  />
                </view>
              </view>
            </view>
            <view id="chat-end" class="chat-end" />
          </scroll-view>
          <view v-else class="room-state">
            <template v-if="!loading && !error">
              <view class="room-symbol"><DnIcon name="messages-square" color="green" :size="48" /></view>
              <view class="room-title">{{ group ? '和大家打个招呼吧' : '还没有消息' }}</view>
              <text class="state-note">
                {{ group ? '可以在这里商量集合时间和地点' : '发条消息，开始你们的对话' }}
              </text>
            </template>
            <text v-else-if="loading" class="state-note">正在加载消息…</text>
          </view>
          <button v-if="unseen" class="chat-jump" role="button" tabindex="0" @tap="latest">
            查看新消息 ↓
          </button>
        </view>
        <view v-if="selected" class="chat-compose report-form" @keydown="press" @keydown.esc="cancelReport">
          <view class="between">
            <view class="cut report-preview">
              举报消息 · {{ selected.share ? '分享卡片' : selected.body }}
            </view>
            <button
              role="button"
              tabindex="0"
              class="report-cancel"
              :disabled="submitting"
              @tap="cancelReport"
            >
              取消
            </button>
          </view>
          <textarea
            class="field report-reason"
            v-model="reason"
            :maxlength="200"
            :disabled="submitting || exchangeOpen"
            placeholder="请输入举报原因（最多 200 字）"
            aria-label="举报原因"
            focus
            fixed
            :adjust-position="false"
            :show-confirm-bar="false"
            @focus="focusComposer"
            @blur="blurComposer"
            @keyboardheightchange="composerKeyboard"
          />
          <view class="between report-confirm">
            <text class="hint">仅将这条消息和举报原因提交给管理员</text>
            <button
              class="chat-send"
              role="button"
              tabindex="0"
              :disabled="!reason.trim() || submitting"
              @tap="report"
            >
              {{ submitting ? '提交中' : '提交举报' }}
            </button>
          </view>
        </view>
        <view v-else class="chat-compose" @keydown="press" @keydown.esc="closeStickers">
          <view class="compose-row">
            <view class="compose-box">
              <!-- #ifdef H5 -->
              <ChatComposer
                class="compose-input"
                v-model="draft"
                @keydown="shortcut"
                @focus="focusComposer"
                @lines="lines = $event"
              />
              <!-- #endif -->
              <!-- #ifdef MP-WEIXIN -->
              <textarea
                v-model="draft"
                class="compose-input"
                :disabled="exchangeOpen"
                :style="{ height: lines * 24 + 'px' }"
                :maxlength="2000"
                placeholder="输入消息…"
                aria-label="输入消息"
                fixed
                :adjust-position="false"
                :show-confirm-bar="false"
                :hold-keyboard="true"
                @focus="focusComposer"
                @blur="blurComposer"
                @keyboardheightchange="composerKeyboard"
                @linechange="lines = Math.max(1, Math.min(4, $event.detail.lineCount))"
              />
              <!-- #endif -->
            </view>
            <button
              class="stickers-toggle"
              :class="{ active: showStickers }"
              role="button"
              tabindex="0"
              :aria-expanded="showStickers"
              :aria-label="showStickers ? '收起表情包' : '表情包'"
              @tap="toggleStickers"
            >
              <view class="smile" />
            </button>
            <button class="chat-send" role="button" tabindex="0" :disabled="!canSend" @tap="submit">
              发送
            </button>
          </view>
          <view class="compose-help" :class="{ counting }">
            <text class="desktop-label">
              {{ showStickers ? '点击表情直接发送，Esc 收起' : 'Enter 发送，Shift + Enter 换行' }}
            </text>
            <text :class="{ 'over-limit': draftLength > 1000 }">
              {{ draftLength > 1000 ? '请删减 ' + (draftLength - 1000) + ' 字' : draftLength + ' / 1000' }}
            </text>
          </view>
          <StickerPicker :open="showStickers" :busy="!initialized || loading" @send="sendSticker" />
        </view>
      </view>
    </template>
  </view>
</template>

<style scoped>
.chat-room {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  background: #f3f6f3;
}
.room-main,
.roster {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.room-main,
.room-target,
.room-text,
.chat-stream {
  flex: 1;
  min-width: 0;
}
.room-heading,
.chat-compose,
.roster {
  flex-shrink: 0;
  background: #fff;
}
.room-heading {
  padding: 18rpx 28rpx;
  border-bottom: 1px solid #e6ece7;
}
.room-target,
.roster-user {
  text-align: left;
  border-radius: 12rpx;
}
.room-symbol {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 80rpx;
  height: 80rpx;
  background: #e8f4ed;
  border-radius: 22rpx;
}
.room-text {
  margin: 0 16rpx 0 20rpx;
}
.room-title {
  font-size: 30rpx;
  font-weight: 650;
}
.profile-link,
.members-toggle,
.history,
.chat-jump,
.desktop-label {
  color: #126b50;
  font-size: 25rpx;
}
.members-toggle {
  flex-shrink: 0;
  min-height: 40px;
  gap: 8rpx;
  margin-left: 18rpx;
  padding: 16rpx;
  border-radius: 18rpx;
  background: #eff7f2;
}
.desktop-label,
.roster,
.roster-heading,
.compose-help {
  display: none;
}
.roster.expanded {
  display: flex;
  height: 28vh;
  border-bottom: 1px solid #e6ece7;
}
.roster-list {
  flex: 1;
  height: 0;
}
.roster-user {
  width: 100%;
  gap: 16rpx;
  padding: 14rpx 28rpx;
}
.roster-arrow {
  margin-left: auto;
}
.room-state {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10rpx;
  padding: 20rpx 38rpx;
}
.room-state .room-symbol {
  width: 104rpx;
  height: 104rpx;
  border-radius: 50%;
  margin-bottom: 12rpx;
  background: #e1efe6;
}
.state-note {
  color: #65776e;
  font-size: 26rpx;
}
.state-actions {
  margin-top: 26rpx;
  gap: 20rpx;
}
.room-error {
  padding: 14rpx 28rpx;
  gap: 18rpx;
  justify-content: space-between;
  background: #fff5e4;
  color: #8e551f;
  font-size: 26rpx;
  word-break: break-all;
}
.retry {
  flex-shrink: 0;
  font-weight: 600;
}
.delivery-check {
  flex-shrink: 0;
  padding: 0 14px;
  background: #fff6e6;
  color: #805018;
  font-size: 13px;
}
.check-heading {
  width: 100%;
  justify-content: space-between;
  min-height: 42px;
}
.check-preview {
  display: block;
  margin: 8px 0;
  padding: 6px 10px;
  max-height: 64px;
  box-sizing: border-box;
  background: #fff;
  border-radius: 8px;
  word-break: break-all;
  white-space: pre-wrap;
  color: #273b33;
}
.check-actions {
  justify-content: flex-end;
  gap: 16px;
  padding-bottom: 10px;
}
.check-actions button {
  min-height: 36px;
  font-size: 13px;
}
.check-retry {
  background: #146d51;
  color: white;
  border-radius: 18px;
  padding: 0 14px;
}
.chat-stream {
  position: relative;
  min-height: 0;
  overflow: hidden;
}
.chat-log {
  height: 100%;
}
.history {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 14rpx;
}
.earlier {
  line-height: 72rpx;
  min-height: 40px;
}
.chat-items {
  padding: 0 26rpx;
  overflow-anchor: none;
}
.chat-item {
  padding: 12rpx 0 18rpx;
}
.chat-time,
.chat-system {
  text-align: center;
  color: #576c60;
  font-size: 23rpx;
}
.chat-time {
  margin: 4rpx 0 26rpx;
}
.chat-system {
  padding: 0 32rpx;
  word-break: break-all;
}
.message {
  display: flex;
  gap: 18rpx;
  align-items: flex-start;
}
.chat-avatar {
  flex-shrink: 0;
  border-radius: 50%;
}
.chat-sticker {
  display: block;
  width: 116px;
  height: 116px;
  max-width: 100%;
}
.chat-sticker.wide {
  width: 172px;
  height: 86px;
  border-radius: 12px;
}
.message-body {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  max-width: 76%;
}
.sender {
  max-width: 100%;
  gap: 10rpx;
  color: #62756b;
  font-size: 24rpx;
  margin-bottom: 7rpx;
}
.host {
  flex-shrink: 0;
  background: #e0f0e7;
  color: #136649;
  padding: 1rpx 10rpx;
  font-size: 21rpx;
  border-radius: 7rpx;
}
.chat-bubble {
  display: block;
  max-width: 100%;
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
  -webkit-user-select: text;
  font-size: 30rpx;
  line-height: 1.55;
  background: #fff;
  padding: 15rpx 23rpx;
  border-radius: 6rpx 26rpx 26rpx;
  box-shadow: 0 1px 3px rgba(28, 65, 46, 0.045);
}
.report-message,
.report-cancel {
  margin: 0;
  min-height: 32px;
  padding: 0 12rpx;
  font-size: max(12px, 23rpx);
  color: #526f60;
}
.report-cancel {
  flex-shrink: 0;
  color: #126b50;
}
.report-preview {
  min-width: 0;
  font-size: 27rpx;
  font-weight: 600;
}
.report-reason {
  width: 100%;
  height: 68px;
  font-size: 16px;
  margin: 8px 0;
  padding: 8px 12px;
}
.report-confirm {
  gap: 18rpx;
}
.report-confirm .chat-send {
  min-width: 96px;
}
.report-form {
  max-height: 100%;
  overflow-y: auto;
}
.mine {
  flex-direction: row-reverse;
}
.delivery-clock,
.retry-send {
  flex-shrink: 0;
  align-self: center;
}
.delivery-clock {
  position: relative;
  width: 14px;
  height: 14px;
  border: 1.5px solid #728a7f;
  border-radius: 50%;
}
.delivery-clock::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 5px;
  width: 3px;
  height: 4px;
  border-left: 1.5px solid #728a7f;
  border-bottom: 1.5px solid #728a7f;
}
.retry-send {
  width: 40px;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  color: #ae392f;
  border-radius: 10px;
}
.failure-icon {
  width: 20px;
  height: 20px;
  line-height: 20px;
  font-size: 15px;
  background: #ca4038;
  border-radius: 50%;
  color: white;
  text-align: center;
}
.retry-send:active {
  background: #fbdfdb;
}
.mine .message-body {
  align-items: flex-end;
}
.mine .chat-bubble {
  background: #167450;
  color: #fff;
  border-radius: 26rpx 6rpx 26rpx 26rpx;
}
.chat-end {
  height: 18rpx;
}
.chat-jump {
  position: absolute;
  right: 24rpx;
  bottom: 16rpx;
  padding: 14rpx 26rpx;
  border-radius: 40rpx;
  background: #fff;
  box-shadow: 0 3px 16px rgba(19, 73, 50, 0.12);
}
.chat-compose {
  border-top: 1px solid #e6ece7;
  padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom));
}
.picking .chat-compose {
  max-height: 100%;
  overflow-y: auto;
}
.typing .chat-compose {
  padding-bottom: 18rpx;
}
.compose-row {
  display: flex;
  gap: 16rpx;
  align-items: flex-end;
}
.compose-box {
  flex: 1;
  min-width: 0;
  padding: 10px 14px;
  border-radius: 14px;
  background: #fff;
  box-shadow: inset 0 0 0 1px #dbe5df;
}
.compose-input {
  /* #ifdef H5 */
  display: block;
  background: transparent;
  resize: none;
  padding: 0;
  border: 0;
  outline: 0;
  font-family: inherit;
  color: inherit;
  /* #endif */
  width: 100%;
  line-height: 24px;
  font-size: 16px;
}
.stickers-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  color: #406354;
  border-radius: 14px;
  flex-shrink: 0;
}
.stickers-toggle.active,
.stickers-toggle:active {
  color: #107650;
  background: #e4f4eb;
}
.smile {
  position: relative;
  width: 24px;
  height: 24px;
  box-sizing: border-box;
  border: 2px solid currentColor;
  border-radius: 50%;
}
.smile::before,
.smile::after {
  position: absolute;
  content: '';
  left: 5px;
}
.smile::before {
  top: 5px;
  width: 3px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 7px 0 currentColor;
}
.smile::after {
  top: 9px;
  width: 10px;
  height: 5px;
  border-bottom: 2px solid currentColor;
  border-radius: 50%;
}
.chat-send {
  line-height: 44px;
  min-width: 144rpx;
  border-radius: 14px;
  color: #fff;
  background: #167450;
  font-weight: 600;
}
.chat-send[disabled] {
  background: #e5eee9;
  color: #597167;
  opacity: 1;
}
.compose-help {
  color: #586e62;
  font-size: 12px;
  justify-content: flex-end;
  margin-top: 7px;
}
.compose-help.counting {
  display: flex;
  color: #954c17;
}
.compose-help .over-limit {
  color: #ad362e;
  font-weight: 600;
}
@media screen and (max-width: 374px) {
  .room-title,
  .chat-bubble,
  .chat-send {
    font-size: 14px;
  }
  .room-text .hint,
  .members-toggle,
  .sender,
  .history,
  .chat-time,
  .chat-system,
  .chat-jump {
    font-size: 12px;
  }
  .host {
    font-size: 11px;
  }
}
/* #ifdef H5 */
.chat-room {
  top: var(--window-top, 0px);
}
.compose-box:focus-within {
  box-shadow: inset 0 0 0 1px #69a689;
}
.chat-room uni-button:focus-visible {
  outline: 2px solid #6ea78b;
  outline-offset: -2px;
}
@media (min-width: 960px) {
  .chat-room {
    width: min(1120px, 100% - 64px);
    top: 96px;
    bottom: 24px;
    margin: 0 auto;
    border-radius: 18px;
    border: 1px solid #e1e8e3;
    box-shadow: 0 4px 16px rgba(23, 50, 39, 0.035);
    overflow: hidden;
    font-size: 15px;
  }
  .has-roster {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    grid-template-rows: auto minmax(0, 1fr);
  }
  .members-toggle {
    display: none;
  }
  .roster,
  .roster.expanded {
    display: flex;
    grid-column: 2;
    grid-row: 1 / 3;
    height: auto;
    border-left: 1px solid #e6ece7;
  }
  .room-heading {
    height: 84px;
    padding: 0 24px;
  }
  .room-title {
    font-size: 17px;
  }
  .desktop-label {
    display: block;
  }
  .roster-heading {
    display: flex;
    gap: 10px;
    padding: 28px 22px 14px;
    font-size: 16px;
    font-weight: 600;
  }
  .roster-user {
    gap: 12px;
    padding: 12px 22px;
  }
  .roster-user:hover {
    background: #f5faf7;
  }
  .chat-items {
    padding: 0 28px;
  }
  .message-body {
    max-width: min(72%, 620px);
  }
  .chat-compose {
    padding: 16px 24px 12px;
  }
  .compose-row {
    gap: 14px;
  }
  .chat-send {
    min-width: 88px;
  }
  .chat-send:not([disabled]):hover {
    background: #0c6145;
  }
  .compose-help {
    display: flex;
    justify-content: space-between;
  }
  .compose-help .desktop-label {
    color: #586e62;
    font-size: inherit;
  }
}
@media (min-width: 960px) and (max-height: 580px) {
  .chat-room {
    top: 72px;
    bottom: 0;
  }
  .room-heading {
    height: 50px;
    padding: 0 14px;
  }
}
/* #endif */
@media (max-height: 500px) {
  .picking .chat-compose {
    padding: 4px 12px calc(4px + env(safe-area-inset-bottom));
  }
  .picking .compose-help {
    display: none;
  }
  .picking .compose-box {
    overflow: hidden;
    max-height: 44px;
  }
}
</style>
