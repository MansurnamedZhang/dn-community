<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { act, now, toast } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'

const props = defineProps<{ inactive?: boolean }>()

// #ifdef MP-WEIXIN
import { scanAccess, webOrigin } from '@/lib/identity'

const scanning = ref(false)
function copyWebsite() {
  if (!webOrigin) return
  uni.setClipboardData({ data: webOrigin, fail: () => toast('复制失败，请长按网址手动复制') })
}

async function scan() {
  if (scanning.value || busy.value) return
  scanning.value = true
  clearCode()
  try {
    await scanAccess()
  } catch (reason) {
    if (!dismissed) toast(reason instanceof Error ? reason.message : '扫码失败，请重试')
  } finally {
    scanning.value = false
  }
}
// #endif
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
import { state } from '@/lib/store'
import WebIcon from '@/components/web/WebIcon.vue'

const feedback = ref('')
// #endif

const code = ref('')
const busy = ref(false)
let expires = 0
let timer: ReturnType<typeof setTimeout> | undefined
let dismissed = false

function clearCode() {
  clearTimeout(timer)
  code.value = ''
  // #ifdef H5
  feedback.value = ''
  // #endif
}

function dismiss() {
  dismissed = true
  clearCode()
}

// #ifdef H5
watch(
  () => props.inactive,
  (inactive) => {
    if (inactive) dismiss()
  },
  { flush: 'sync' },
)
// Clear a displayed grant before accepting any fresh code carried in the
// same response as a role change. Do not dispose an in-flight request.
watch(() => state.me.role, clearCode, { flush: 'sync' })
// #endif

onUnmounted(dismiss)
// The app updates its clock on resume, even if the timer was suspended.
watch(now, () => {
  if (code.value && Date.now() >= expires) clearCode()
})

async function generate() {
  // #ifdef MP-WEIXIN
  if (scanning.value) return
  // #endif
  if (busy.value || props.inactive) return
  busy.value = true
  dismissed = false
  clearCode()
  expires = Date.now() + 10 * 60_000
  try {
    const result = await act('deviceCode')
    if (dismissed) return
    if (!result?.invite) {
      // #ifdef H5
      feedback.value = '暂时无法生成登录码，请稍后重试。'
      // #endif
      return
    }
    const remaining = expires - Date.now()
    if (remaining <= 0) return toast('登录码已过期，请重新生成')
    code.value = result.invite
    timer = setTimeout(clearCode, remaining)
  } finally {
    busy.value = false
  }
}

async function copy() {
  if (!code.value || Date.now() >= expires) {
    clearCode()
    return toast('登录码已过期，请重新生成')
  }
  // #ifdef MP-WEIXIN
  uni.setClipboardData({ data: code.value, fail: () => toast('复制失败，请长按登录码手动复制') })
  // #endif
  // #ifdef H5
  const value = code.value
  try {
    await navigator.clipboard.writeText(value)
    if (code.value === value) feedback.value = '登录码已复制。'
  } catch {
    if (code.value === value) feedback.value = '请长按或选中登录码，手动复制。'
  }
  // #endif
}
</script>

<template>
  <view v-if="!props.inactive" class="panel device">
    <!-- #ifdef MP-WEIXIN -->
    <view v-if="webOrigin" class="between website">
      <text class="website-address" user-select>{{ webOrigin }}</text>
      <button class="row website-copy" @tap="copyWebsite">
        <DnIcon name="copy" color="green" :size="30" aria-hidden="true" />
        复制网址
      </button>
    </view>
    <view class="section-title">手机网页登录</view>
    <view class="device-info">在浏览器打开营里见，选择「已有账号 → 12 位登录码」，粘贴登录码。</view>
    <button class="primary device-generate" :disabled="busy || scanning" @tap="generate">
      {{ busy ? '正在生成登录码…' : code ? '重新生成登录码' : '生成登录码' }}
      <DnIcon name="arrow-right" color="white" :size="36" aria-hidden="true" />
    </button>
    <!-- #endif -->
    <!-- #ifdef H5 -->
    <view class="device-info">在新设备选择「已有账号 → 12 位登录码」，输入生成的登录码。</view>
    <!-- #endif -->
    <template v-if="code">
      <view class="between issued">
        <text class="device-code" user-select>{{ code }}</text>
        <button
          class="row device-copy"
          role="button"
          tabindex="0"
          @tap="copy"
          @keydown.enter.prevent="copy"
          @keydown.space.prevent="copy"
        >
          <DnIcon name="copy" color="green" :size="30" aria-hidden="true" />
          复制
        </button>
      </view>
      <!-- #ifdef MP-WEIXIN -->
      <view class="privacy">仅限本人使用，请勿转发。10 分钟内有效，仅可使用一次，重新生成后旧码失效。</view>
      <!-- #endif -->
    </template>
    <!-- #ifdef H5 -->
    <view v-if="feedback" class="device-feedback" role="status">{{ feedback }}</view>
    <view class="privacy">
      无需原设备确认。10 分钟内仅可使用一次，请勿转发。{{ code ? '重新生成后旧码失效。' : '' }}
    </view>
    <button
      v-bind="keyboardButton"
      class="device-generate"
      :class="code ? 'secondary' : 'primary'"
      :disabled="busy"
      @tap="generate"
    >
      <WebIcon v-if="code" name="rotate-ccw" :size="16" />
      {{ busy ? '正在生成…' : code ? '重新生成' : '生成 12 位登录码' }}
    </button>
    <!-- #endif -->
    <!-- #ifdef MP-WEIXIN -->
    <view class="scan-section">
      <button class="between device-scan" :disabled="scanning || busy" @tap="scan">
        扫码登录电脑
        <DnIcon name="arrow-right" color="green" :size="36" aria-hidden="true" />
      </button>
      <view class="device-info">只扫描本人电脑上的网页登录二维码。核对设备和 4 位数字后再授权。</view>
    </view>
    <!-- #endif -->
  </view>
</template>

<style scoped>
.device {
  margin-top: 24rpx;
  padding-top: 16rpx;
}
.device-generate,
.device-copy {
  min-height: 44px;
  color: #167450;
  font-weight: 600;
}
.device-generate {
  font-size: 16px;
}
.device-info,
.privacy {
  font-size: 14px;
  line-height: 1.6;
  color: #586961;
}
.issued {
  margin: 12px 0 8px;
  padding: 4px 12px;
  border-radius: 10px;
  background: #ecf5ef;
}
.device-code {
  font-family: monospace;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 1px;
  overflow-wrap: anywhere;
  -webkit-user-select: all;
  user-select: all;
}
.device-copy {
  flex-shrink: 0;
  margin-left: 8px;
  gap: 5px;
  font-size: 14px;
}
.privacy {
  color: #365e4b;
}
/* #ifdef MP-WEIXIN */
.website {
  margin-bottom: 28rpx;
  padding-bottom: 12rpx;
  border-bottom: 1px solid #e6ede8;
}
.website-address {
  font-size: max(13px, 27rpx);
  word-break: break-all;
}
.website-copy {
  flex: none;
  gap: 8rpx;
  margin-left: 16rpx;
  min-height: max(44px, 88rpx);
  color: #126b50;
  font-size: max(13px, 27rpx);
  font-weight: 600;
}
.device-info {
  margin-top: 8rpx;
}
.scan-section {
  padding-top: 12rpx;
  margin-top: 32rpx;
  border-top: 1px solid #e6ede8;
}
.device-scan {
  color: #167450;
  font-weight: 600;
  width: 100%;
  font-size: max(16px, 32rpx);
  min-height: max(44px, 88rpx);
}
.device-generate,
.device-copy {
  min-height: max(44px, 88rpx);
}
.device-generate {
  width: 100%;
  margin-top: 26rpx;
  color: white;
  font-size: max(15px, 30rpx);
}
.device-info,
.privacy,
.device-copy {
  font-size: max(13px, 27rpx);
}
.issued {
  margin: 24rpx 0 16rpx;
  padding: 0 22rpx;
  border-radius: 20rpx;
}
.device-code {
  min-width: 0;
  font-size: 36rpx;
  letter-spacing: 2rpx;
  word-break: break-all;
}
.device-copy {
  margin-left: 16rpx;
  gap: 10rpx;
}
/* #endif */
/* #ifdef H5 */
.device.panel {
  margin: 0;
  padding: 0;
  border: 0;
  box-shadow: none;
}
.device-info {
  color: inherit;
}
.device-generate {
  width: 100%;
  margin-top: 14px;
  padding: 8px 12px;
  font-size: 15px;
}
.device-generate.primary {
  color: #fff;
}
.device-generate.secondary {
  color: #254239;
}
.issued {
  margin: 14px 0;
  border: 1px solid #cde5d6;
  background: #eef7f1;
  color: #126b50;
}
.device-code {
  min-width: 0;
  font-size: clamp(16px, 5vw, 20px);
}
.device-copy {
  min-width: 44px;
  justify-content: center;
}
.privacy,
.device-feedback {
  margin-top: 10px;
  font-size: 13px;
  color: #526a5e;
}
.device-feedback {
  color: #126b50;
}
/* #endif */
</style>
