<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { onHide } from '@dcloudio/uni-app'
import type { ChatExchange } from '@/lib/model'
import { chatRequest, member, state, toast, confirm } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'
import MemberName from '@/components/MemberName.vue'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ targetId: string; exchange?: ChatExchange; composerKeyboard?: number }>()
const emit = defineEmits<{ changed: []; dialog: [open: boolean] }>()
const status = computed(() => props.exchange?.status)
const peer = computed(() => member(props.targetId))
const unavailable = computed(() => state.unavailableDirectIds.includes(props.targetId))
const accepted = computed(() => status.value === 'accepted')
const incoming = computed(() => status.value === 'incoming')
const open = ref(false)
const mine = ref('')
const theirs = ref('')
const keyboard = ref(0)
const busy = ref(false)
const error = ref('')
const format = /^[A-Za-z0-9_-]{2,32}$/
const valid = computed(() => format.test(mine.value))

// Keep the pre-keyboard window as the reference even if Android resizes
// the webview. CSS caps the fixed mask at the smaller of the two heights.
const windowHeight = ref(0)
let focused = false
let pendingHeight = 0
let pendingUntil = 0
// #ifdef MP-WEIXIN
windowHeight.value = uni.getWindowInfo().windowHeight
let beforeResize = 0
function resize({ size }: UniNamespace.WindowResizeResult) {
  if (!open.value || keyboard.value || props.composerKeyboard || size.windowHeight === windowHeight.value)
    return
  beforeResize = windowHeight.value
  windowHeight.value = size.windowHeight
}
if (uni.onWindowResize && uni.offWindowResize) {
  uni.onWindowResize(resize)
  onBeforeUnmount(() => uni.offWindowResize(resize))
}
function applyHeight(height: number) {
  // An IME resize may arrive before both the focus and keyboard events.
  if (height && Math.abs(beforeResize - windowHeight.value - height) <= 2) windowHeight.value = beforeResize
  if (height) beforeResize = 0
  keyboard.value = height
}
// #endif
const visibleHeight = computed(() => Math.max(150, windowHeight.value - keyboard.value))
const maskStyle = computed(() => {
  // #ifdef MP-WEIXIN
  return { maxHeight: keyboard.value ? visibleHeight.value + 'px' : '100%' }
  // #endif
  // #ifdef H5
  return { bottom: keyboard.value + 'px' }
  // #endif
})
const cramped = computed(() => keyboard.value > 0 && visibleHeight.value < 280)
function focus(event: FocusEvent | { detail: { height?: number } }) {
  // #ifdef MP-WEIXIN
  if (!open.value) return
  focused = true
  const height = typeof event.detail === 'object' && event.detail.height
  if (height || Date.now() < pendingUntil) applyHeight(height || pendingHeight)
  pendingUntil = 0
  // #endif
}
function blur() {
  focused = false
  pendingUntil = 0
  keyboard.value = 0
}
function keyboardChange(event: { detail: { height: number } }) {
  // #ifdef MP-WEIXIN
  if (!open.value) return
  if (!focused) {
    pendingHeight = event.detail.height
    pendingUntil = pendingHeight ? Date.now() + 300 : 0
    return
  }
  applyHeight(event.detail.height)
  // #endif
  // #ifdef H5
  keyboard.value = event.detail.height
  // #endif
}

// A reveal from an earlier dialog must never populate a reopened one, even for the same request.
let generation = 0
function close() {
  generation++
  // #ifdef MP-WEIXIN
  if (open.value) emit('dialog', false)
  // #endif
  open.value = false
  mine.value = ''
  theirs.value = ''
  blur()
  busy.value = false
  error.value = ''
}
watch(
  [
    () => state.me.id,
    () => state.me.active,
    () => props.targetId,
    () => peer.value.active,
    unavailable,
    () => props.exchange?.requestId,
    status,
  ],
  close,
  { flush: 'sync' },
)
onHide(close)
onBeforeUnmount(close)
// #ifdef H5
function visibility() {
  if (document.hidden) close()
}
document.addEventListener('visibilitychange', visibility)
onBeforeUnmount(() => document.removeEventListener('visibilitychange', visibility))
// #endif

function press(event: KeyboardEvent) {
  // #ifdef H5
  if (event.key === 'Escape' && open.value) close()
  else keyboardButton.onKeydown(event)
  // #endif
}
function edit(event: Event | { detail: { value: string } }) {
  if (!open.value || busy.value || accepted.value) return
  mine.value = 'detail' in event ? event.detail.value : (event.target as HTMLInputElement).value
  error.value = ''
}
function show() {
  if (unavailable.value || busy.value || open.value || status.value === 'outgoing') return
  uni.hideToast()
  // #ifdef MP-WEIXIN
  beforeResize = 0
  if (!props.composerKeyboard) windowHeight.value = uni.getWindowInfo().windowHeight
  emit('dialog', true)
  // #endif
  open.value = true
  if (accepted.value) void submit('reveal')
}
async function submit(op: 'request' | 'accept' | 'decline' | 'withdraw' | 'reveal') {
  if (unavailable.value || busy.value || !state.me.active || !peer.value.active) return
  if (op !== 'withdraw' && !open.value) return
  if (op === 'request' && status.value) return
  if ((op === 'accept' || op === 'decline') && !incoming.value) return
  if (op === 'reveal' && !accepted.value) return
  if (op === 'withdraw' && !accepted.value && status.value !== 'outgoing') return
  const sharing = op === 'request' || op === 'accept'
  if (sharing && !valid.value) return
  const current = generation
  busy.value = true
  error.value = ''
  try {
    if (op === 'withdraw') {
      const agreed = accepted.value
        ? await confirm('停止共享微信号？', '双方将无法再查看彼此的微信号。已复制的号码无法收回。')
        : await confirm('撤回交换申请？', '撤回后，对方将无法同意这次申请。')
      if (!agreed || current !== generation) return
    }
    const result = await chatRequest({
      kind: 'direct',
      targetId: props.targetId,
      op,
      ...(op !== 'request' && { requestId: props.exchange?.requestId }),
      ...(sharing && { wechat: mine.value }),
    })
    if (current !== generation) return
    if (op === 'reveal') {
      if (!result.wechat || !format.test(result.wechat)) throw new Error()
      theirs.value = result.wechat
      return
    }
    // The exchange bar and system message confirm the result. A floating
    // confirmation can cover the number when the recipient opens it immediately.
    close()
    emit('changed')
  } catch {
    if (current !== generation) return
    if (open.value) error.value = op === 'reveal' ? '暂时无法查看微信号' : '操作失败，请重试'
    else toast('操作失败，请重试')
    emit('changed')
  } finally {
    if (current === generation) busy.value = false
  }
}
function copy() {
  if (unavailable.value || !open.value || !accepted.value || !theirs.value) return
  const current = generation
  uni.setClipboardData({
    data: theirs.value,
    showToast: false,
    success: () => {
      if (current === generation) toast('已复制，请前往微信添加')
    },
    fail: () => {
      if (current === generation) toast('复制失败，请手动复制')
    },
  })
}
</script>

<template>
  <view class="wechat-exchange" @keydown="press">
    <view class="row exchange-bar">
      <DnIcon :name="accepted ? 'circle-check' : 'shield-check'" color="green" :size="32" />
      <text v-if="accepted" class="cut summary">已同意交换</text>
      <text v-else-if="incoming" class="cut summary">对方想与你交换微信</text>
      <text v-else-if="status === 'outgoing'" class="cut summary">等待对方同意交换微信</text>
      <text v-else class="cut summary">双方同意后可见微信号</text>
      <button
        v-if="accepted || status === 'outgoing'"
        class="exchange-withdraw"
        role="button"
        tabindex="0"
        :disabled="busy"
        @tap="submit('withdraw')"
      >
        {{ accepted ? '停止共享' : '撤回申请' }}
      </button>
      <button
        v-if="status !== 'outgoing'"
        class="exchange-open"
        role="button"
        tabindex="0"
        :disabled="busy"
        @tap="show"
      >
        {{ accepted ? '查看微信号' : incoming ? '查看邀请' : '交换微信' }}
      </button>
    </view>
    <view
      v-if="open"
      class="exchange-mask"
      :class="{ typing: keyboard > 0, cramped }"
      :style="maskStyle"
      @tap="close"
    >
      <view class="exchange-dialog" role="dialog" aria-modal="true" aria-label="交换微信" @tap.stop>
        <view class="row exchange-heading">
          <view class="cut"><MemberName :user="peer" /></view>
          <text class="exchange-title">
            {{ accepted ? '的微信号' : incoming ? ' 邀请你交换微信' : ' · 交换微信' }}
          </text>
          <button class="row exchange-close" role="button" tabindex="0" aria-label="关闭" @tap="close">
            <DnIcon name="x" color="muted" :size="36" />
          </button>
        </view>
        <template v-if="accepted">
          <view v-if="busy" class="exchange-note">正在获取微信号…</view>
          <template v-else-if="theirs">
            <text class="exchange-number" selectable user-select>{{ theirs }}</text>
            <view class="exchange-note">
              复制后请自行前往微信添加好友。停止共享后，已复制的号码无法收回。
            </view>
            <button class="primary exchange-copy" role="button" tabindex="0" @tap="copy">复制微信号</button>
          </template>
          <template v-else>
            <view class="exchange-note" role="alert">{{ error }}</view>
            <button class="secondary" role="button" tabindex="0" @tap="submit('reveal')">重试</button>
          </template>
        </template>
        <template v-else>
          <view class="exchange-note">双方同意后才能查看彼此的微信号。复制后请自行前往微信添加好友。</view>
          <input
            class="field exchange-input"
            aria-label="我的微信号"
            placeholder="填写我的微信号"
            :value="mine"
            :disabled="busy"
            :maxlength="-1"
            :adjust-position="false"
            confirm-type="done"
            autocomplete="off"
            autocapitalize="off"
            @input="edit"
            @focus="focus"
            @blur="blur"
            @keyboardheightchange="keyboardChange"
          />
          <view class="format" :class="{ invalid: error || (mine && !valid) }" aria-live="polite">
            {{ error || '请输入 2–32 位字母、数字、下划线或短横线' }}
          </view>
          <view class="row exchange-actions">
            <button
              v-if="incoming"
              class="secondary"
              role="button"
              tabindex="0"
              :disabled="busy"
              @tap="submit('decline')"
            >
              婉拒
            </button>
            <button
              class="primary exchange-submit"
              role="button"
              tabindex="0"
              :disabled="busy || !valid"
              @tap="submit(incoming ? 'accept' : 'request')"
            >
              {{ incoming ? '同意交换' : '发送申请' }}
            </button>
          </view>
        </template>
      </view>
    </view>
  </view>
</template>

<style scoped>
.wechat-exchange {
  flex-shrink: 0;
}
.exchange-bar {
  gap: 12rpx;
  padding: 10rpx 28rpx;
  color: #29674f;
  background: #e7f4ec;
  font-size: 25rpx;
}
.summary,
.exchange-submit {
  flex: 1;
}
.exchange-withdraw,
.exchange-open {
  flex-shrink: 0;
  padding: 0 10rpx;
  line-height: 60rpx;
}
.exchange-bar .exchange-open {
  padding: 0 24rpx;
  border-radius: 32rpx;
  font-weight: 600;
  color: #126b50;
  background: #fff;
}
.exchange-mask {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(13, 36, 28, 0.4);
  padding: 16px;
}
.exchange-dialog {
  width: 100%;
  max-width: 410px;
  max-height: 100%;
  overflow-y: auto;
  padding: 18px 22px 24px;
  border-radius: 20px;
  color: #182b24;
  background: #fff;
}
.exchange-heading {
  font-size: 17px;
  font-weight: 650;
}
.exchange-title {
  flex-shrink: 0;
  white-space: pre;
}
.exchange-close {
  justify-content: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  margin: 0 -10px 0 auto;
}
.exchange-note {
  color: #576e62;
  font-size: 14px;
  margin: 8px 0 18px;
}
.exchange-input {
  font-size: 16px;
  height: 46px;
  padding: 0 14px;
}
.format {
  margin: 8px 0 20px;
  font-size: 12px;
  color: #65776e;
}
.invalid {
  color: #ad4324;
}
.exchange-actions {
  gap: 12px;
}
/* #ifdef MP-WEIXIN */
.exchange-mask {
  position: fixed;
  height: 100%;
}
.exchange-mask.typing {
  padding: 6px 12px;
}
.typing .exchange-dialog {
  padding: 6px 16px 12px;
}
.typing .exchange-note {
  margin: 2px 0 8px;
}
.typing .format {
  margin: 4px 0 8px;
}
.exchange-mask.cramped {
  padding: 4px 12px;
}
.cramped .exchange-dialog {
  padding: 0 12px 6px;
}
.cramped .exchange-close {
  height: 34px;
}
.cramped .exchange-note {
  display: none;
}
.cramped .exchange-input {
  height: 40px;
}
.cramped .format {
  line-height: 16px;
  margin: 2px 0 4px;
}
.cramped .exchange-actions .primary,
.cramped .exchange-actions .secondary {
  min-height: 40px;
}
/* #endif */
.exchange-number {
  display: block;
  margin: 12px 0;
  padding: 14px;
  background: #eef7f1;
  color: #126b50;
  border-radius: 12px;
  font-size: 20px;
  font-weight: 600;
  text-align: center;
  word-break: break-all;
  user-select: text;
  -webkit-user-select: text;
}
/* #ifdef H5 */
.exchange-input:focus-within {
  box-shadow: inset 0 0 0 1px #69a689;
}
@media (min-width: 960px) {
  .exchange-bar {
    padding: 8px 24px;
    font-size: 14px;
    gap: 10px;
  }
  .exchange-withdraw,
  .exchange-open {
    line-height: 34px;
  }
  .exchange-bar .exchange-open {
    padding: 0 18px;
  }
  .exchange-bar .exchange-open:hover {
    color: #fff;
    background: #126b50;
  }
}
/* #endif */
</style>
