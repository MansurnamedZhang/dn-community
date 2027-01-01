<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import DeviceCode from '@/components/DeviceCode.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import { identityRequest } from '@/lib/identity'
import { chatSession, loginGuard, phase, state } from '@/lib/store'
import { keyboardButton } from '@/lib/webLayout'

const dialog = ref<HTMLDialogElement>()
const method = ref<6 | 12>(6)
const code = ref('')
const pin = ref('')
const device = ref('')
const remaining = ref(0)
const result = ref('')
const error = ref('')
const deciding = ref(false)
const expired = '登录请求已过期，请重新生成 6 位码。'

// Only the displayed digits belong in reactive state. The grant and proof
// stay with this dialog attempt and can never authorize a later one.
interface Attempt {
  valid: () => boolean
  grant: string
  proof: string
  expiresAt: number
  polling: boolean
}
let attempt: Attempt | undefined
let timer: ReturnType<typeof setInterval> | undefined
let nextPoll = 0
let pageVisible = true

function focusStep() {
  nextTick(() => {
    if (!dialog.value?.hasAttribute('open')) return
    dialog.value.scrollTop = 0
    dialog.value.querySelector<HTMLElement>('h2')?.focus()
  })
}

function cancel({ grant, valid }: Attempt) {
  if (grant && valid()) void identityRequest('pairCodeCancel', { grant }, valid).catch(() => {})
}

function reset(abandon = true) {
  clearInterval(timer)
  const previous = attempt
  attempt = undefined
  if (abandon && previous && !deciding.value) cancel(previous)
  deciding.value = false
  code.value = ''
  pin.value = ''
  device.value = ''
  result.value = ''
  error.value = ''
}

function close() {
  reset()
  method.value = 6
  if (dialog.value?.close) dialog.value.close()
  else dialog.value?.removeAttribute('open')
}

function finish(status: 'approved' | 'denied') {
  reset(false)
  result.value = status === 'approved' ? '已确认登录，请回到另一台设备查看。' : '已拒绝这次登录。'
  focusStep()
}

function fail(message: string) {
  reset()
  error.value = message
  focusStep()
}

function visible() {
  return pageVisible && !document.hidden
}

function tick() {
  const active = attempt
  if (!active || !visible()) return
  if (!active.valid()) return close()
  if (!active.grant || deciding.value) return
  remaining.value = Math.ceil((active.expiresAt - Date.now()) / 1000)
  if (remaining.value <= 0) return fail(expired)
  if (!active.polling && Date.now() >= nextPoll) void poll(active)
}

function resume() {
  clearInterval(timer)
  if (!visible() || !attempt) return
  nextPoll = 0
  timer = setInterval(tick, 1000)
  tick()
}

async function poll(active: Attempt) {
  active.polling = true
  nextPoll = Date.now() + 2000
  const current = () => attempt === active && !deciding.value && active.valid() && visible()
  try {
    const reply = await identityRequest('pairCodeStatus', { grant: active.grant }, current)
    if (!current()) return
    const { status, expiresAt, device: label, pin: digits, proof } = reply
    if (status === 'approved' || status === 'denied') return finish(status)
    if (status === 'expired' || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return fail(expired)
    active.expiresAt = expiresAt
    if (status === 'waiting' && !active.proof) return
    // A different request must never replace the one the member is reviewing.
    if (status !== 'pending' || !label || !proof || typeof digits !== 'string' || !/^\d{4}$/.test(digits))
      return fail('登录请求已失效，请重新生成 6 位码。')
    if (active.proof) {
      if (active.proof !== proof || device.value !== label || pin.value !== digits)
        fail('登录请求已更改，请重新生成 6 位码。')
      return
    }
    code.value = ''
    active.proof = proof
    pin.value = digits
    device.value = label
    focusStep()
  } catch {
    if (current()) fail('无法核对登录状态，请检查网络后重试。')
  } finally {
    active.polling = false
  }
}

async function generate() {
  if (method.value !== 6 || !dialog.value?.hasAttribute('open') || result.value || (attempt && !code.value))
    return
  if (attempt && !attempt.valid()) return close()
  // Retire the old grant even if the replacement request fails before reaching
  // the server. Cancellation is scoped to that grant, never to the new one.
  reset()
  const valid = loginGuard()
  const owner = state.me.id
  const session = chatSession()
  const active: Attempt = {
    valid: () =>
      phase.value === 'ready' &&
      state.me.active &&
      state.me.id === owner &&
      chatSession() === session &&
      valid(),
    grant: '',
    proof: '',
    expiresAt: 0,
    polling: false,
  }
  if (!active.valid()) return close()
  attempt = active
  focusStep()
  try {
    // If the dialog closes during creation, discard and revoke the late grant.
    const reply = await identityRequest('pairCodeCreate', {}, active.valid)
    active.grant = reply.grant
    if (attempt !== active) return cancel(active)
    if (!active.valid()) return close()
    if (
      reply.status !== 'waiting' ||
      !active.grant ||
      typeof reply.code !== 'string' ||
      !/^\d{6}$/.test(reply.code) ||
      !Number.isFinite(reply.expiresAt)
    )
      return fail('无法生成 6 位码，请稍后重试。')
    if (reply.expiresAt <= Date.now()) return fail(expired)
    active.expiresAt = reply.expiresAt
    code.value = reply.code
    resume()
  } catch (reason) {
    if (attempt !== active) return
    if (!active.valid()) return close()
    fail(
      (reason as { status?: number })?.status === 429
        ? '生成太频繁，请稍后再试。'
        : '暂时无法生成 6 位码，请稍后重试。',
    )
  }
}

function open() {
  if (!dialog.value || dialog.value.hasAttribute('open')) return
  if (dialog.value.showModal) dialog.value.showModal()
  else dialog.value.setAttribute('open', '')
  void generate()
}

function selectMethod(digits: 6 | 12) {
  if (method.value === digits || pin.value || deciding.value || result.value) return
  // Release the six-digit grant before showing the separate, single-use code.
  method.value = digits
  if (digits === 12) reset()
  else void generate()
}

async function decide(approve: boolean) {
  const active = attempt
  if (!active?.proof || deciding.value || !visible()) return
  if (!active.valid()) return close()
  if (Date.now() >= active.expiresAt) return fail(expired)
  deciding.value = true
  const { grant, proof } = active
  const current = () => attempt === active && active.valid()
  try {
    const { status } = await identityRequest('pairCodeDecision', { grant, proof, approve }, current)
    if (!current()) return
    if (status === 'approved' || status === 'denied') finish(status)
    else fail(expired)
  } catch (reason) {
    if (!current()) return
    const status = (reason as { status?: number })?.status
    fail(
      status && status < 500
        ? '登录请求已失效，请重新生成 6 位码。'
        : '未收到处理结果，请在另一台设备查看登录状态。',
    )
  }
}

watch([phase, () => state.me.id, () => state.me.active], close, { flush: 'sync' })
onMounted(() => document.addEventListener('visibilitychange', resume))
onHide(() => {
  pageVisible = false
  clearInterval(timer)
})
onShow(() => {
  pageVisible = true
  resume()
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', resume)
  close()
})
</script>

<template>
  <button v-bind="keyboardButton" class="row device-pair" aria-haspopup="dialog" @tap="open">
    <WebIcon name="monitor-smartphone" :size="18" />
    登录其他设备
  </button>
  <dialog ref="dialog" class="device-pair-dialog" aria-labelledby="pair-heading" @cancel.prevent="close">
    <view class="between">
      <h2 id="pair-heading" tabindex="-1">{{ pin ? '核对登录请求' : '登录其他设备' }}</h2>
      <button v-bind="keyboardButton" class="row device-pair-close" aria-label="关闭" @tap="close">
        <WebIcon name="x" />
      </button>
    </view>
    <view v-if="!pin && !result" class="row pair-methods" role="group" aria-label="选择登录方式">
      <button
        v-bind="keyboardButton"
        class="pair-method-6"
        :aria-pressed="method === 6"
        @tap="selectMethod(6)"
      >
        6 位码
      </button>
      <button
        v-bind="keyboardButton"
        class="pair-method-12"
        :aria-pressed="method === 12"
        @tap="selectMethod(12)"
      >
        12 位码
      </button>
    </view>
    <!-- Keep the in-flight request lock across switches, never a hidden code. -->
    <DeviceCode :inactive="method !== 12" />
    <template v-if="result">
      <view class="pair-result" role="status">{{ result }}</view>
      <button v-bind="keyboardButton" class="primary pair-dismiss" @tap="close">完成</button>
    </template>
    <template v-else-if="pin">
      <view class="pair-summary">
        <view>登录账号　{{ state.me.name }}</view>
        <view>待登录设备　{{ device }}</view>
        <view class="pair-pin">{{ pin }}</view>
        <view>请核对两台设备上的 4 位数字，无需输入。仅确认本人发起的登录，不要代他人确认。</view>
        <view class="pair-time" role="timer">{{ deciding ? '正在提交…' : remaining + ' 秒后过期' }}</view>
      </view>
      <view class="row pair-actions">
        <button v-bind="keyboardButton" class="secondary pair-deny" :disabled="deciding" @tap="decide(false)">
          拒绝登录
        </button>
        <button v-bind="keyboardButton" class="primary pair-approve" :disabled="deciding" @tap="decide(true)">
          确认登录
        </button>
      </view>
    </template>
    <template v-else-if="code || error">
      <view v-if="error" role="alert" class="pair-error">{{ error }}</view>
      <template v-else>
        <view class="pair-instructions">在新设备选择「6 位码登录」，输入下方数字。</view>
        <view class="pair-code">{{ code }}</view>
        <view class="pair-time pair-countdown" role="timer">{{ remaining }} 秒后过期</view>
        <view class="pair-note">输入后，回到这里核对设备并确认登录。请勿转发。</view>
      </template>
      <button v-bind="keyboardButton" class="secondary pair-regenerate" @tap="generate">
        <WebIcon name="rotate-ccw" :size="16" />
        重新生成
      </button>
    </template>
    <view v-else-if="method === 6" role="status">正在生成 6 位码…</view>
  </dialog>
</template>

<style scoped>
.device-pair {
  gap: 6px;
  min-height: 44px;
  color: #126b50;
  font-size: 14px;
  font-weight: 600;
}
.device-pair-dialog {
  display: block;
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(400px, calc(100vw - 28px));
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  box-sizing: border-box;
  padding: 14px 20px 22px;
  border: 0;
  border-radius: 22px;
  background: white;
  box-shadow: 0 12px 58px #0b331e24;
  color: #1c352c;
  font-size: 14px;
  font-weight: 400;
  line-height: 1.6;
  overflow: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  z-index: 1000;
}
.device-pair-dialog:not([open]) {
  display: none;
}
.device-pair-dialog::backdrop {
  background: rgba(12, 36, 28, 0.45);
}
.device-pair-dialog h2 {
  margin: 0;
  font-size: 20px;
  outline: none;
}
.device-pair-close {
  width: 44px;
  height: 44px;
  margin-right: -10px;
  justify-content: center;
  color: #526a5e;
}
.pair-methods {
  gap: 4px;
  margin: 10px 0 16px;
  padding: 4px;
  border-radius: 14px;
  background: #eff4f0;
}
.pair-methods button {
  flex: 1;
  min-height: 44px;
  line-height: 44px;
  border-radius: 11px;
  font-size: 15px;
  font-weight: 600;
  color: #526a5e;
}
.pair-methods button[aria-pressed='true'] {
  background: #fff;
  color: #126b50;
  box-shadow: 0 1px 4px #123b2821;
}
.pair-note {
  color: #526a5e;
  font-size: 13px;
}
.pair-code,
.pair-pin {
  display: block;
  box-sizing: border-box;
  width: 100%;
  margin: 14px 0;
  padding: 8px 0 8px 0.28em;
  border: 1px solid #cde5d6;
  border-radius: 12px;
  text-align: center;
  background: #eef7f1;
  color: #126b50;
  font: 600 26px/1.4 monospace;
  letter-spacing: 0.28em;
}
.pair-summary,
.pair-result,
.pair-instructions {
  margin-top: 10px;
}
.pair-time {
  margin-top: 6px;
  color: #596f63;
  font-size: 13px;
}
.pair-countdown {
  margin: -6px 0 14px;
  text-align: center;
}
.pair-error {
  color: #a34331;
}
.pair-actions {
  gap: 10px;
}
.device-pair-dialog .primary,
.device-pair-dialog .secondary {
  flex: 1;
  min-height: 44px;
  padding: 8px 12px;
  margin-top: 14px;
  font-size: 15px;
}
</style>
