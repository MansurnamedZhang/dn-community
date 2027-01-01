<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import { accessUrl, identityRequest } from '@/lib/identity'
import { loginGuard } from '@/lib/store'
import { keyboardButton } from '@/lib/webLayout'
import AccessQr from '@/components/AccessQr.vue'
import WebIcon from '@/components/web/WebIcon.vue'

const emit = defineEmits<{ close: [] }>()
const device = '电脑浏览器'
const url = ref('')
const pin = ref('')
const message = ref('')
const approved = ref(false)
let active = true
let visible = true
let starting = false
let timer: ReturnType<typeof setTimeout> | undefined
let resume: (() => void) | undefined

function dispose() {
  active = false
  clearTimeout(timer)
  resume = undefined
}

function close() {
  dispose()
  emit('close')
}

function pause() {
  visible = false
  clearTimeout(timer)
}

function show() {
  if (visible) return
  visible = true
  resume?.()
}

function visibilityChanged() {
  if (document.hidden) pause()
  else show()
}

function finish(text: string) {
  clearTimeout(timer)
  resume = undefined
  url.value = ''
  pin.value = ''
  message.value = text
}

async function start() {
  if (!active || starting || resume) return
  // Bind the whole QR attempt to the original decision, including time spent
  // between requests or in a background tab. Only an explicit refresh starts over.
  const valid = loginGuard()
  const cancelled = '本机登录状态已变更，请刷新二维码后重新扫码'
  starting = true
  message.value = ''
  try {
    const {
      ticket,
      secret,
      pin: digits,
      expiresAt,
    } = await identityRequest('pairStart', { device }, () => active && valid())
    if (!active) return
    if (!valid()) return finish(cancelled)
    const link = accessUrl('pair', ticket)
    if (!link || !secret || !/^\d{4}$/.test(digits) || !expiresAt) return finish('无法生成登录二维码')
    url.value = link
    pin.value = digits
    // Keep the poll secret out of the rendered QR, reactive state and error messages.
    let polling = false
    const current = () => active && resume === poll
    const poll = async () => {
      if (!current() || !visible) return
      if (!valid()) return finish(cancelled)
      if (polling) return
      if (Date.now() >= expiresAt) return finish('二维码已过期')
      polling = true
      try {
        const { status } = await identityRequest('pairPoll', { ticket, secret }, () => current() && valid())
        if (!current()) return
        if (!valid()) return finish(cancelled)
        if (status === 'approved' || status === 'joined') {
          approved.value = true
          return finish('已确认，正在登录…')
        }
        if (status === 'denied') return finish('已在手机上拒绝登录')
        if (status === 'expired') return finish('二维码已过期')
        if (status !== 'pending') return finish('无法确认登录状态')
      } catch {
        if (current()) finish(valid() ? '暂时连不上社区' : cancelled)
        return
      } finally {
        polling = false
      }
      if (visible) timer = setTimeout(poll, 2500)
    }
    resume = poll
    if (visible) timer = setTimeout(poll, 2500)
  } catch {
    if (active) finish(valid() ? '暂时无法生成登录二维码' : cancelled)
  } finally {
    starting = false
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', visibilityChanged)
  return start()
})
onHide(pause)
onShow(show)
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibilityChanged)
  dispose()
})
</script>

<template>
  <view class="browser-login">
    <view class="between pair-header">
      扫码登录
      <button v-bind="keyboardButton" class="row pair-close" @tap="close">
        <WebIcon name="arrow-left" :size="16" />
        返回
      </button>
    </view>
    <view class="pair-hint">用手机相机或微信「扫一扫」打开网页。若手机上尚未登录，请先登录原账号。</view>
    <view v-if="url" class="pair-qr">
      <AccessQr :value="url" />
    </view>
    <view v-else class="pair-state" role="status">
      {{ message || '正在生成登录二维码…' }}
      <button v-if="message && !approved" v-bind="keyboardButton" class="row pair-refresh" @tap="start">
        <WebIcon name="rotate-ccw" :size="16" />
        刷新二维码
      </button>
    </view>
    <template v-if="url">
      <view class="row pair-check" role="status">
        {{ device }}
        <text class="pair-pin">{{ pin }}</text>
      </view>
      <view class="pair-note">请核对设备和 4 位数字。若不一致，请在手机上拒绝登录。</view>
    </template>
    <view v-if="!approved" class="pair-note pair-fallback">
      无法扫码？点「返回」，在「已有账号」下用密码或一次性登录码登录。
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
.pair-qr {
  width: min(222px, 100%);
  margin: auto;
  padding: 8px;
  border: 1px solid #deebe1;
  border-radius: 16px;
  background: white;
}
.pair-state {
  padding: 72px 0;
}
.pair-check {
  justify-content: center;
  margin: 16px auto 10px;
  max-width: 222px;
  padding: 6px 0;
  background: #edf6f0;
  color: #104e39;
  border-radius: 12px;
  gap: 12px;
  font-size: 14px;
}
.pair-pin {
  font-size: 26px;
  font-weight: 700;
  letter-spacing: 4px;
  font-variant-numeric: tabular-nums;
}
.pair-fallback {
  margin-top: 10px;
  text-align: left;
}
</style>
