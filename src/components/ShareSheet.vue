<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ChatKind, Member } from '@/lib/model'
import { chatRequest, eventTime, member, refresh, state, toast } from '@/lib/store'
import { canShare, shareBody, shareTitle, shareUrl, type ShareTarget } from '@/lib/share'
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import { badgeLabel } from '@/lib/memberBadges'
import DnIcon from '@/components/Icon.vue'
import ShareCard from '@/components/ShareCard.vue'
// #ifdef MP-WEIXIN
import { usePosterPicker } from '@/lib/share'
import { launchEditor, discardEditor, type PosterSession } from '@/lib/posterSession'
// #endif
// #ifdef H5
import SharePoster from '@/components/SharePoster.vue'
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ target: ShareTarget }>()
const emit = defineEmits<{ close: [] }>()
const owner = state.me.id
const original = { ...props.target }
const valid = computed(
  () =>
    owner === state.me.id &&
    original.kind === props.target.kind &&
    original.id === props.target.id &&
    canShare(props.target),
)
const url = computed(() => (valid.value ? shareUrl(props.target) : ''))
const channel = ref<ChatKind>()
const poster = ref(false)
const group = computed(() => channel.value === 'event')
const heading = computed(() =>
  poster.value ? '分享海报' : !channel.value ? '分享' : group.value ? '选择活动群' : '选择私聊成员',
)
const placeholder = computed(() => (group.value ? '搜索活动名称' : '搜索昵称、马甲或标签'))
const query = ref('')
const feedback = ref('')
const manual = ref(false)
const sending = ref(false)
const keyboard = ref(0)
let closed = false
// #ifdef MP-WEIXIN
const hold = usePosterPicker()
const editor: PosterSession = { owner, target: original, closed: false }
onBeforeUnmount(() => discardEditor(editor))
let inputFocused = false
function keyboardChanged({ height }: { height: number }) {
  if (channel.value && inputFocused) keyboard.value = Math.max(0, height)
}
onMounted(() => uni.onKeyboardHeightChange?.(keyboardChanged))
onBeforeUnmount(() => uni.offKeyboardHeightChange?.(keyboardChanged))
// #endif
function focusSearch(focused: boolean) {
  // #ifdef MP-WEIXIN
  inputFocused = focused
  if (!focused) keyboard.value = 0
  // #endif
}
function searchKeyboard(height: number) {
  // #ifdef MP-WEIXIN
  keyboardChanged({ height })
  // #endif
}
function openPoster() {
  if (closed || !valid.value || !url.value) return
  // #ifdef MP-WEIXIN
  if (hold) launchEditor(editor, hold)
  // #endif
  // #ifdef H5
  poster.value = true
  // #endif
}

function close() {
  if (closed) return
  closed = true
  emit('close')
}
watch(
  valid,
  (ok) => {
    if (!ok) close()
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  closed = true
})

async function copy() {
  if (!url.value || closed) return
  try {
    await uni.setClipboardData({ data: url.value, showToast: false })
    if (closed) return
    manual.value = false
    feedback.value = '链接已复制，可粘贴给微信好友或群聊'
  } catch {
    manual.value = true
    feedback.value = '复制失败，请长按或选中下方链接手动复制'
  }
}

// #ifdef H5
const native = typeof navigator.share === 'function'
async function shareSystem() {
  if (!url.value || closed) return
  try {
    await navigator.share({ title: shareTitle(props.target), url: url.value })
  } catch (reason) {
    if ((reason as Error)?.name !== 'AbortError') feedback.value = '系统分享暂不可用，请复制链接'
  }
}

const sheet = ref<{ $el: HTMLElement }>()
const previousFocus = document.activeElement
const viewport = window.visualViewport
const previousOverflow = document.body.style.overflow
function resize() {
  keyboard.value =
    viewport?.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0
}
watch(keyboard, (height) => {
  if (poster.value && height > 0)
    void nextTick(() => {
      const focused = document.activeElement
      if (focused && sheet.value?.$el.contains(focused))
        focused.scrollIntoView({ block: 'center', inline: 'nearest' })
    })
})
function focus(selector: string) {
  void nextTick(() => sheet.value?.$el.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }))
}
watch(channel, (kind, previous) => {
  focus(kind ? '.share-search input' : previous === 'event' ? '.share-group' : '.share-direct')
})
watch(poster, (open) => focus(open ? '.poster-switch .active, .poster-theme' : '.share-poster'))
function keydown(event: KeyboardEvent) {
  const root = sheet.value?.$el
  if (!root || event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (poster.value) poster.value = false
    else if (!sending.value) close()
  } else if (event.key === 'Tab') {
    const buttons = root.querySelectorAll<HTMLElement>(
      'input:not([disabled]), textarea:not([disabled]), [tabindex="0"]:not([disabled])',
    )
    const first = buttons[0]
    const last = buttons[buttons.length - 1]
    if (
      !buttons.length ||
      !root.contains(document.activeElement) ||
      document.activeElement === (event.shiftKey ? first : last)
    ) {
      event.preventDefault()
      const next = event.shiftKey ? last : first
      next?.focus()
    }
  } else if (root.contains(document.activeElement)) keyboardButton.onKeydown(event)
}
onMounted(() => {
  document.body.style.overflow = 'hidden'
  document.addEventListener('keydown', keydown, true)
  viewport?.addEventListener('resize', resize)
  viewport?.addEventListener('scroll', resize)
  resize()
  focus('.share-close')
})
onBeforeUnmount(() => {
  document.body.style.overflow = previousOverflow
  document.removeEventListener('keydown', keydown, true)
  viewport?.removeEventListener('resize', resize)
  viewport?.removeEventListener('scroll', resize)
  if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
})
// #endif

interface Recipient {
  id: string
  name: string
  code?: string
  hint: string
  member?: Member
  joinVersion?: number
}

const availableGroups = computed(() => {
  if (!group.value || !valid.value) return []
  const events = new Map(
    state.entries
      .filter(
        (e) => e.kind === 'event' && !e.cancelled && (e.authorId === owner || e.attendees.includes(owner)),
      )
      .map((e) => [e.id, e]),
  )
  return state.chats
    .filter((c) => c.kind === 'event' && Number.isInteger(c.joinVersion) && events.has(c.targetId))
    .sort((a, b) => b.updatedAt - a.updatedAt || b.lastId - a.lastId)
    .map((chat) => ({ chat, item: events.get(chat.targetId)! }))
})
const noGroups = computed(() => {
  // #ifdef MP-WEIXIN
  return group.value && !availableGroups.value.length
  // #endif
  // #ifdef H5
  return false
  // #endif
})
watch(noGroups, (empty) => {
  if (empty) focusSearch(false)
})
const recipients = computed(() => {
  const rows: Recipient[] = []
  if (!channel.value || !valid.value) return rows
  const keyword = query.value.trim().toLowerCase()
  if (group.value) {
    for (const { chat, item } of availableGroups.value) {
      if (!item.title.toLowerCase().includes(keyword)) continue
      rows.push({
        id: item.id,
        name: item.title,
        hint:
          (item.hidden ? '已下架 · ' : '') +
          eventTime(item.startsAt || 0) +
          ' · ' +
          member(item.authorId).name +
          ' 发起 · ' +
          chat.memberCount +
          ' 人',
        joinVersion: chat.joinVersion,
      })
    }
  } else {
    const chats = state.chats
      .filter((c) => c.kind === 'direct')
      .sort((a, b) => b.updatedAt - a.updatedAt || b.lastId - a.lastId)
    const recent = new Map(chats.map((chat, index) => [chat.targetId, index]))
    const people = state.members.filter(
      (user) =>
        user.active &&
        user.id !== owner &&
        !state.unavailableDirectIds.includes(user.id) &&
        (!keyword ||
          [user.name, badgeLabel(user), ...user.tags].some((text) => text.toLowerCase().includes(keyword))),
    )
    people.sort((a, b) => (recent.get(a.id) ?? chats.length) - (recent.get(b.id) ?? chats.length))
    for (const member of people) {
      rows.push({ id: member.id, name: member.name, member, hint: member.tags.join(' · ') })
    }
  }
  // Two sessions run by the same host may even have the same start time.
  // Only show an ID fragment for ambiguous names, including on confirmation.
  const sameName = new Map<string, Recipient[]>()
  for (const row of rows) {
    const name = row.name.trim().toLowerCase()
    if (!sameName.has(name)) sameName.set(name, [])
    sameName.get(name)!.push(row)
  }
  for (const matches of sameName.values()) {
    if (matches.length < 2) continue
    let length = 6
    while (length < 80 && new Set(matches.map((row) => row.id.slice(0, length))).size < matches.length)
      length++
    for (const row of matches) row.code = '#' + row.id.slice(0, length)
  }
  return rows
})
const selected = ref<Recipient>()
const recipient = computed(() => {
  const choice = selected.value
  return (
    choice &&
    recipients.value.find(
      (row) => row.id === choice.id && row.joinVersion === choice.joinVersion && row.name === choice.name,
    )
  )
})
watch(recipient, (current) => {
  if (!current && selected.value) {
    selected.value = undefined
    feedback.value = noGroups.value ? '' : '会话已更新，请重新选择'
  }
})
function choose(kind?: ChatKind) {
  if (sending.value || closed) return
  focusSearch(false)
  channel.value = kind
  select()
  query.value = ''
  manual.value = false
  keyboard.value = 0
}
function select(row?: Recipient) {
  if (sending.value) return
  selected.value = row
  feedback.value = ''
}
// A timeout can follow a committed send. Reuse the ID only for this exact delivery.
const attempts = new Map<string, string>()
async function send() {
  const kind = channel.value
  const to = recipient.value
  if (closed || sending.value || !valid.value || !kind || !to) return
  const body = shareBody(props.target)
  const key = JSON.stringify([kind, to.id, to.joinVersion, body])
  const clientId =
    attempts.get(key) ?? 'share-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  attempts.set(key, clientId)
  sending.value = true
  feedback.value = ''
  try {
    await chatRequest({
      kind,
      targetId: to.id,
      op: 'send',
      body,
      clientId,
      ...(kind === 'event' && { joinVersion: to.joinVersion }),
    })
    if (closed || !valid.value) return
    toast('已发送给' + to.name)
    close()
  } catch (error) {
    if (closed || !valid.value) return
    const reason = error as { status?: number; message?: string }
    if ([401, 403, 404, 409].includes(reason.status ?? 0)) {
      selected.value = undefined
      await refresh(true)
    }
    feedback.value = reason.message || '发送失败，请重试'
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <view v-if="valid" class="share-layer" :style="{ bottom: keyboard + 'px' }">
    <view class="share-mask" @touchmove.stop.prevent @tap.stop="!sending && close()" />
    <view
      ref="sheet"
      class="share-sheet"
      :class="{ picking: channel && !noGroups, 'poster-mode': poster }"
      role="dialog"
      aria-modal="true"
      :aria-label="heading"
      @tap.stop
    >
      <view class="row share-heading">
        <button
          v-if="channel || poster"
          class="share-back"
          role="button"
          tabindex="0"
          :disabled="sending"
          @tap="poster ? (poster = false) : choose()"
        >
          返回
        </button>
        <text class="section-title">{{ heading }}</text>
        <button
          class="row share-close"
          role="button"
          tabindex="0"
          aria-label="关闭分享"
          :disabled="sending"
          @tap="close"
        >
          <DnIcon name="x" color="muted" :size="36" />
        </button>
      </view>
      <ShareCard v-if="!poster && (!channel || !keyboard)" :target="target" />
      <!-- #ifdef H5 -->
      <SharePoster v-if="poster" :target="target" :class="{ 'poster-typing': keyboard > 0 }" />
      <!-- #endif -->
      <template v-if="!poster && !channel">
        <button v-if="url" class="row share-poster" role="button" tabindex="0" @tap="openPoster">
          <view class="poster-stack" aria-hidden="true">
            <view class="mini-card mini-night" />
            <view class="mini-card mini-day" />
          </view>
          <view class="share-identity">
            <view class="poster-label">
              {{
                target.kind === 'event'
                  ? '制作活动海报'
                  : target.kind === 'topic'
                    ? '制作话题海报'
                    : '生成分享海报'
              }}
            </view>
            <view class="poster-caption">
              {{
                target.kind === 'event'
                  ? '带上活动信息，简介和地点可调整'
                  : target.kind === 'topic'
                    ? '展示话题摘要和进度，可编辑简介'
                    : '九款杭州插画，也能用自己的照片'
              }}
            </view>
          </view>
          <DnIcon name="chevron-right" color="green" :size="36" />
        </button>
        <view class="share-options">
          <!-- #ifdef MP-WEIXIN -->
          <button
            class="share-option share-native"
            open-type="share"
            :data-kind="target.kind"
            :data-id="target.id"
          >
            <view class="share-symbol"><DnIcon name="share-2" color="green" :size="42" /></view>
            微信好友或群
          </button>
          <!-- #endif -->
          <!-- #ifdef H5 -->
          <button
            v-if="native && url"
            class="share-option share-native"
            role="button"
            tabindex="0"
            @tap="shareSystem"
          >
            <view class="share-symbol"><DnIcon name="share-2" color="green" :size="42" /></view>
            系统分享
          </button>
          <!-- #endif -->
          <button v-if="url" class="share-option share-copy" role="button" tabindex="0" @tap="copy">
            <view class="share-symbol"><DnIcon name="link" color="green" :size="42" /></view>
            复制链接
          </button>
          <button class="share-option share-direct" role="button" tabindex="0" @tap="choose('direct')">
            <view class="share-symbol"><DnIcon name="messages-square" color="green" :size="42" /></view>
            站内私聊
          </button>
          <button class="share-option share-group" role="button" tabindex="0" @tap="choose('event')">
            <view class="share-symbol"><DnIcon name="users" color="green" :size="42" /></view>
            活动群
          </button>
        </view>
        <view class="share-note" role="status" aria-live="polite">
          {{ feedback || (url ? '复制链接后可粘贴到微信好友或群聊。' : '暂未配置网页链接。') }}
        </view>
        <text v-if="manual && url" class="share-url" selectable user-select>{{ url }}</text>
        <view class="share-note">仅限社区成员登录后查看，新成员需受邀加入。</view>
      </template>
      <view v-else-if="noGroups" class="no-groups">
        <view v-if="feedback" class="share-error" role="alert">{{ feedback }}</view>
        <view class="section-title">暂时没有可分享的活动群</view>
        <view class="hint">发起活动或报名成功后，就能在这里选择活动群。</view>
        <button class="secondary" @tap="choose()">返回选择其他方式</button>
      </view>
      <template v-else-if="channel">
        <view class="row share-search">
          <DnIcon name="search" color="muted" :size="32" />
          <input
            v-model="query"
            class="search-field"
            :placeholder="placeholder"
            :aria-label="placeholder"
            :disabled="sending"
            confirm-type="search"
            :adjust-position="false"
            @input="select()"
            @focus="focusSearch(true)"
            @blur="focusSearch(false)"
            @confirm="focusSearch(false)"
            @keyboardheightchange="searchKeyboard($event.detail.height)"
          />
        </view>
        <scroll-view class="share-list" scroll-y>
          <view v-if="!recipients.length" class="empty">
            {{ query.trim() ? '没有匹配的结果' : group ? '暂时没有已加入的活动群' : '暂时没有其他成员' }}
          </view>
          <button
            v-for="row in recipients"
            :key="row.id"
            class="row share-recipient"
            :class="{ chosen: recipient?.id === row.id }"
            role="button"
            tabindex="0"
            :aria-pressed="recipient?.id === row.id"
            :disabled="sending"
            @tap="select(row)"
          >
            <Avatar v-if="row.member" :user="row.member" :size="72" />
            <view v-else class="share-symbol"><DnIcon name="users" color="green" :size="36" /></view>
            <view class="share-identity">
              <view class="row share-name">
                <view v-if="row.member" class="cut"><MemberName :user="row.member" /></view>
                <text v-else class="cut">{{ row.name }}</text>
                <text v-if="row.code" class="recipient-code">{{ row.code }}</text>
              </view>
              <view v-if="row.hint" class="cut hint">{{ row.hint }}</view>
            </view>
            <DnIcon v-if="recipient?.id === row.id" name="circle-check" color="green" :size="38" />
            <view v-else class="share-radio" />
          </button>
        </scroll-view>
        <view v-if="feedback" class="share-error" role="alert">{{ feedback }}</view>
        <view class="row share-confirm">
          <view class="share-identity" aria-live="polite">
            {{ recipient ? '发送给 ' + recipient.name : '请选择' + (group ? '一个活动群' : '一位成员') }}
            <text v-if="recipient?.code" class="recipient-code">{{ recipient.code }}</text>
            <view v-if="recipient && group" class="hint">{{ recipient.hint }}</view>
          </view>
          <button
            class="primary share-send"
            role="button"
            tabindex="0"
            :disabled="!recipient || sending"
            @tap="send"
          >
            {{ sending ? '发送中…' : '确认发送' }}
          </button>
        </view>
      </template>
    </view>
  </view>
</template>

<style scoped>
.share-layer,
.share-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}
.share-layer {
  z-index: 1100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding-top: max(12px, env(safe-area-inset-top));
}
.share-mask {
  background: rgba(11, 35, 26, 0.43);
}
.share-sheet {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 480px;
  max-height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16rpx 32rpx calc(36rpx + env(safe-area-inset-bottom));
  border-radius: 36rpx 36rpx 0 0;
  background: #fff;
  color: #172923;
  font-size: 28rpx;
  line-height: 1.5;
  text-align: left;
  box-shadow: 0 8px 48px rgba(11, 38, 29, 0.14);
}
.share-heading {
  flex: none;
  gap: 16rpx;
  margin-bottom: 12rpx;
}
.share-close,
.share-back {
  min-height: 80rpx;
  min-width: 80rpx;
}
.share-close {
  justify-content: center;
  margin: 0 -16rpx 0 auto;
  border-radius: 50%;
}
.share-back {
  color: #167450;
  display: flex;
  justify-content: center;
  align-items: center;
}
.share-options {
  display: flex;
  justify-content: space-evenly;
  margin: 32rpx -18rpx 22rpx;
}
.share-poster {
  flex: none;
  width: 100%;
  margin-top: 20rpx;
  padding: 19rpx 22rpx;
  gap: 22rpx;
  border-radius: 22rpx;
  border: 1px solid #d6e9df;
  background: #f3faf6;
  color: #126148;
  text-align: left;
}
.poster-label {
  font-size: 30rpx;
  font-weight: 650;
}
.poster-caption {
  font-size: 24rpx;
  color: #527060;
  margin-top: 3rpx;
}
.poster-stack {
  position: relative;
  width: 96rpx;
  height: 94rpx;
  flex: none;
}
.mini-card {
  position: absolute;
  width: 64rpx;
  height: 86rpx;
  top: 4rpx;
  border-radius: 7rpx;
  border: 2rpx solid #fff;
  box-shadow: 0 2rpx 8rpx #17362722;
}
.mini-night {
  right: 4rpx;
  transform: rotate(12deg);
  background: linear-gradient(#20395c, #45738a 78%, #fffdeb 78%);
}
.mini-day {
  left: 8rpx;
  transform: rotate(-9deg);
  background:
    radial-gradient(circle at 68% 28%, #ffa863 0 11%, transparent 12%),
    linear-gradient(157deg, transparent 0 48%, #3e907a 49% 62%, transparent 63%),
    linear-gradient(20deg, transparent 0 44%, #92bd8f 45% 56%, transparent 57%),
    linear-gradient(#c5ebdc, #fff3c8 57%, #7cc4b8 57% 78%, #fffdeb 78%);
}
.share-option {
  flex: 1;
  font-size: 25rpx;
  padding: 8rpx 0;
  border-radius: 20rpx;
}
.share-symbol {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  background: #edf6f1;
  margin: 0 auto 14rpx;
}
.share-note {
  text-align: center;
  color: #63776c;
  font-size: 24rpx;
  line-height: 1.7;
}
.share-url {
  display: block;
  user-select: all;
  -webkit-user-select: all;
  word-break: break-all;
  margin: 12rpx 0;
  color: #126b50;
}
.picking {
  height: 600px;
  padding-bottom: calc(24rpx + env(safe-area-inset-bottom));
}
.no-groups {
  padding: 40rpx 12rpx 12rpx;
  text-align: center;
}
.no-groups .hint {
  margin: 16rpx 0 32rpx;
}
.share-search {
  flex: none;
  gap: 14rpx;
  background: #f3f6f4;
  margin: 22rpx 0 12rpx;
  padding: 0 22rpx;
  border-radius: 18rpx;
}
.share-identity,
.search-field {
  flex: 1;
  min-width: 0;
}
.search-field {
  height: 80rpx;
  font-size: 16px;
  background: transparent;
}
.share-list {
  flex: 1;
  height: 0;
  min-height: 100rpx;
  overscroll-behavior: contain;
}
.share-recipient {
  gap: 20rpx;
  width: 100%;
  padding: 18rpx 14rpx;
  border-radius: 16rpx;
  text-align: left;
}
.share-recipient .share-symbol {
  width: 72rpx;
  height: 72rpx;
  margin: 0;
  flex: none;
}
.share-name {
  font-weight: 600;
}
.recipient-code {
  flex: none;
  color: #39735b;
  font-size: 23rpx;
  padding-left: 10rpx;
}
.share-radio {
  width: 34rpx;
  height: 34rpx;
  margin: 0 2rpx;
  border: 1px solid #b5c4bc;
  border-radius: 50%;
}
.chosen {
  background: #ecf6ef;
  color: #126b50;
}
.share-confirm {
  flex: none;
  word-break: break-all;
  border-top: 1px solid #edf1ee;
  gap: 16rpx;
  padding-top: 20rpx;
  margin-top: 12rpx;
}
.share-send {
  flex: none;
}
.share-error {
  font-size: 25rpx;
  color: #a33c22;
  margin-top: 12rpx;
}
/* #ifdef H5 */
.share-search:focus-within,
.share-recipient:focus-visible,
.share-close:focus-visible,
.share-option:focus-visible,
.share-poster:focus-visible,
.share-back:focus-visible,
.share-send:focus-visible {
  outline: 2px solid #379269;
  outline-offset: -2px;
}
@media screen and (min-width: 600px) {
  .share-layer {
    align-items: center;
    padding: 20px;
  }
  .share-sheet {
    border-radius: 22px;
    padding: 12px 24px 24px;
    font-size: 15px;
  }
  .poster-label {
    font-size: 16px;
  }
  .poster-caption {
    font-size: 13px;
  }
  .share-poster:hover {
    border-color: #76b396;
  }
  .share-option,
  .share-note {
    font-size: 14px;
  }
  .share-option:hover,
  .share-close:hover,
  .share-recipient:hover {
    background: #f2f8f4;
  }
  .share-confirm {
    padding-top: 14px;
  }
  .share-send {
    min-height: 44px;
    font-size: 15px;
  }
}
@media screen and (min-width: 780px) {
  .share-sheet.poster-mode {
    max-width: 924px;
    padding: 12px 26px 18px;
  }
}
/* #endif */
</style>
