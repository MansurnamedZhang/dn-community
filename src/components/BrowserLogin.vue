<script setup lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import { identityRequest } from '@/lib/identity'
import { loginGuard, phase } from '@/lib/store'
import { keyboardButton } from '@/lib/webLayout'
import WebIcon from '@/components/web/WebIcon.vue'

const props = defineProps<{ desktop: boolean }>()
const emit = defineEmits<{ close: [] }>()
const device = ref('')
// uni-app replaces template inputs. Keep a native text field for one-time codes.
const NativeInput = defineComponent({ render: () => h('input') })
const entry = ref('')
const error = ref('')
const pin = ref('')
const remaining = ref(0)
const message = ref('')
const approved = ref(false)
const starting = ref(false)
const cancelled = '本机登录状态已变更，请重新获取 6 位码'
const expired = '登录请求已过期，请在手机上重新生成 6 位码'
let active = true
let pageVisible = true
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined
let clock: ReturnType<typeof setTimeout> | undefined
// Keep credentials out of the rendered code, reactive state and error messages.
interface Attempt {
  ticket: string
  secret: string
  expiresAt: number
  valid: () => boolean
  polling: boolean
}
let attempt: Attempt | undefined

function visible() {
  return active && pageVisible && !document.hidden
}

function pause() {
  clearTimeout(timer)
  clearTimeout(clock)
}

function cancel(ticket: string, secret: string) {
  // The server also expires abandoned codes. Never sign out a newly installed session.
  if (phase.value === 'login' && ticket && secret)
    void identityRequest('pairCancel', { ticket, secret }).catch(() => {})
}

function finish(text: string, abandon = false) {
  pause()
  const previous = attempt
  attempt = undefined
  entry.value = ''
  error.value = ''
  pin.value = ''
  remaining.value = 0
  message.value = text
  if (previous && abandon) cancel(previous.ticket, previous.secret)
}

function dispose() {
  active = false
  finish('', true)
}

function close() {
  dispose()
  emit('close')
}

function pageHide() {
  // A browser may cache and later restore this document without remounting it.
  generation++
  if (attempt || starting.value) finish('本次登录已取消，请重新获取 6 位码', true)
  entry.value = ''
}

function countdown() {
  if (!attempt || !visible()) return
  if (!attempt.valid()) return finish(cancelled, true)
  const left = attempt.expiresAt - Date.now()
  if (left <= 0) return finish(expired, true)
  remaining.value = Math.ceil(left / 1000)
  clock = setTimeout(countdown, left - (remaining.value - 1) * 1000)
}

async function poll() {
  const current = attempt
  if (!current || current.polling || !visible()) return
  if (!current.valid()) return finish(cancelled, true)
  if (Date.now() >= current.expiresAt) return finish(expired, true)
  current.polling = true
  const { ticket, secret } = current
  try {
    const { status } = await identityRequest(
      'pairPoll',
      { ticket, secret },
      // Once the server issues the session this ticket is consumed. Backgrounding
      // pauses future polls, but only cancellation or an identity change voids a reply.
      () => attempt === current && active && current.valid() && Date.now() < current.expiresAt,
    )
    if (attempt !== current) return
    if (!current.valid()) return finish(cancelled, true)
    if (status === 'approved' || status === 'joined') {
      approved.value = true
      return finish('已确认，正在登录…')
    }
    if (status === 'denied') return finish('已在手机上拒绝登录')
    if (status === 'expired') return finish(expired)
    if (status !== 'pending') return finish('无法确认登录状态', true)
  } catch (reason) {
    if (attempt !== current || !visible()) return
    if (!current.valid()) return finish(cancelled, true)
    if ((reason as { status?: number })?.status === 507)
      return finish('无法保存登录状态，请检查浏览器存储权限或可用空间后重试。', true)
    return finish(Date.now() >= current.expiresAt ? expired : '暂时连不上社区', true)
  } finally {
    current.polling = false
  }
  if (visible()) timer = setTimeout(poll, 2500)
}

function visibilityChanged() {
  pause()
  if (!visible()) return
  countdown()
  void poll()
}

function edit(event: Event) {
  entry.value = (event.target as HTMLInputElement).value
  error.value = ''
}

async function submit() {
  if (!visible() || starting.value || attempt || message.value || phase.value !== 'login') return
  // Accept grouped digits on paste without truncating a longer login code.
  const code = entry.value.replace(/[\s-]/g, '')
  if (!/^\d{6}$/.test(code)) {
    error.value = '请输入手机上生成的 6 位数字'
    return
  }
  // Only an explicit submission may bind a new attempt to a new login decision.
  const valid = loginGuard()
  const version = generation
  starting.value = true
  error.value = ''
  device.value = props.desktop ? '电脑浏览器' : '手机浏览器'
  try {
    // pairStart cannot issue a session. Keep its reply available for cancellation
    // if the user left while the one-time code was being claimed.
    const {
      ticket,
      secret,
      pin: digits,
      expiresAt,
    } = await identityRequest('pairStart', { mode: 'digits', device: device.value, code }, valid)
    if (!active || generation !== version || !valid() || phase.value !== 'login') {
      cancel(ticket, secret)
      if (active && generation === version) finish(cancelled)
      return
    }
    if (
      !ticket ||
      !secret ||
      typeof digits !== 'string' ||
      !/^\d{4}$/.test(digits) ||
      !Number.isFinite(expiresAt)
    ) {
      cancel(ticket, secret)
      return finish('暂时无法核对登录请求，请在手机上重新生成 6 位码')
    }
    attempt = { ticket, secret, expiresAt, valid, polling: false }
    entry.value = ''
    pin.value = digits
    countdown()
    if (attempt && visible()) timer = setTimeout(poll, 2500)
  } catch (reason) {
    if (!active || generation !== version) return
    if (!valid()) return finish(cancelled)
    const status = (reason as { status?: number })?.status
    error.value =
      status === 429
        ? '尝试次数过多，请稍后再试'
        : status && status >= 400 && status < 500
          ? '6 位码无效或已过期，请核对或在手机上重新生成'
          : '暂时无法核对 6 位码，请稍后重试'
  } finally {
    starting.value = false
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', visibilityChanged)
  window.addEventListener('pagehide', pageHide)
})
onHide(() => {
  pageVisible = false
  pause()
})
onShow(() => {
  if (pageVisible) return
  pageVisible = true
  visibilityChanged()
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibilityChanged)
  window.removeEventListener('pagehide', pageHide)
  dispose()
})
</script>

<template>
  <view class="browser-login">
    <view class="between pair-header">
      <text role="heading" aria-level="1">6 位码登录</text>
      <button v-bind="keyboardButton" class="row pair-close" @tap="close">
        <WebIcon name="arrow-left" :size="16" />
        返回
      </button>
    </view>
    <template v-if="pin">
      <view class="pair-hint">请在已登录的手机上核对数字并确认登录。</view>
      <view class="pair-check">
        <view>待登录设备 · {{ device }}</view>
        <view class="pair-pin">{{ pin }}</view>
        <view class="pair-countdown" role="timer">{{ remaining }} 秒后过期</view>
      </view>
      <view class="pair-note">这 4 位数字仅供核对，无需输入。若数字不一致，请在手机上拒绝登录。</view>
    </template>
    <view v-else-if="message" class="pair-state" role="status">
      {{ message }}
      <button v-if="!approved" v-bind="keyboardButton" class="row pair-refresh" @tap="finish('')">
        <WebIcon name="rotate-ccw" :size="16" />
        重新输入 6 位码
      </button>
    </view>
    <template v-else>
      <view class="pair-hint">在已登录的手机上打开「我的 → 登录其他设备」，生成 6 位码后在这里输入。</view>
      <NativeInput
        class="pair-input"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        enterkeyhint="go"
        aria-label="6 位临时码"
        placeholder="输入 6 位临时码"
        :value="entry"
        :disabled="starting"
        :aria-invalid="!!error"
        @input="edit"
        @keydown.enter.prevent="submit"
      />
      <view v-if="error" class="pair-error" role="alert">{{ error }}</view>
      <button v-bind="keyboardButton" class="primary pair-submit" :disabled="starting" @tap="submit">
        {{ starting ? '正在核对…' : '请求登录' }}
      </button>
    </template>
    <view v-if="!approved" class="pair-note pair-fallback">
      {{
        desktop
          ? '也可点「返回」，在「已有账号」下用密码或 12 位登录码登录。'
          : '返回后也可使用密码或 12 位登录码登录。'
      }}
    </view>
  </view>
</template>

<style scoped>
.browser-login {
  text-align: center;
  color: #17392d;
}
.pair-header {
  font-size: 21px;
  font-weight: 650;
}
.pair-hint,
.pair-note,
.pair-state {
  color: #405e51;
  font-size: 14px;
  line-height: 1.7;
}
.pair-hint {
  margin: 10px 0 16px;
  text-align: left;
}
.pair-input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 54px;
  padding: 0 10px;
  border: 1px solid #c9d8cf;
  border-radius: 11px;
  background: #f9fbfa;
  color: #17392d;
  text-align: center;
  font: inherit;
  font-size: 24px;
  font-weight: 600;
  letter-spacing: 0.2em;
  font-variant-numeric: tabular-nums;
}
.pair-input::placeholder {
  color: #60736a;
  font-size: 16px;
  font-weight: 400;
  letter-spacing: normal;
}
.pair-input:focus {
  outline: none;
  border-color: #167450;
  box-shadow: 0 0 0 3px #16745018;
}
.pair-error {
  margin-top: 10px;
  font-size: 14px;
  line-height: 1.6;
  text-align: left;
  color: #952f24;
}
.pair-submit {
  width: 100%;
  min-height: 48px;
  margin-top: 14px;
  border-radius: 11px;
  font-size: 16px;
}
.pair-close,
.pair-refresh {
  gap: 5px;
  min-height: 44px;
  color: #126b50;
  font-size: 15px;
  font-weight: 600;
}
.pair-close {
  padding: 0 12px;
  border-radius: 10px;
  background: #edf5f0;
}
.pair-refresh {
  justify-content: center;
  margin: 16px auto 0;
  padding: 0 20px;
  border-radius: 10px;
  background: #e8f3ec;
}
.pair-state {
  padding: 54px 0;
}
.pair-check {
  margin: 16px auto 12px;
  padding: 18px 8px;
  border-radius: 14px;
  background: #edf6f0;
  color: #104e39;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.pair-pin {
  margin: 8px 0;
  padding-left: 0.16em;
  font-size: clamp(30px, 10vw, 44px);
  font-weight: 700;
  letter-spacing: 0.16em;
  line-height: 1.3;
  white-space: nowrap;
}
.pair-countdown {
  font-size: 13px;
}
.pair-fallback {
  margin-top: 10px;
  text-align: left;
}
@media screen and (max-width: 959.98px) {
  .pair-header {
    font-size: clamp(22px, 6.5vw, 27px);
    color: #172d23;
  }
  .pair-submit {
    min-height: var(--gate-action-height, 48px);
    background: #126b50;
    border-radius: 12px;
    font-size: 17px;
  }
}
</style>
