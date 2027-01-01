<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { act, now, toast } from '@/lib/store'
import DnIcon from '@/components/Icon.vue'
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
    if (!disposed) toast(reason instanceof Error ? reason.message : '扫码失败，请重试')
  } finally {
    scanning.value = false
  }
}
// #endif
// #ifdef H5
import { useDesktop } from '@/lib/webLayout'
import { state } from '@/lib/store'
import WebIcon from '@/components/web/WebIcon.vue'

const desktop = useDesktop()
// #endif

const code = ref('')
const busy = ref(false)
let expires = 0
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false

function clearCode() {
  clearTimeout(timer)
  code.value = ''
}

// #ifdef H5
// Clear a displayed grant before accepting any fresh code carried in the
// same response as a role change. Do not dispose an in-flight request.
watch(() => state.me.role, clearCode, { flush: 'sync' })
// #endif

onUnmounted(() => {
  disposed = true
  clearCode()
})
// The app updates its clock on resume, even if the timer was suspended.
watch(now, () => {
  if (code.value && Date.now() >= expires) clearCode()
})

async function generate() {
  // #ifdef MP-WEIXIN
  if (scanning.value) return
  // #endif
  if (busy.value) return
  busy.value = true
  clearCode()
  expires = Date.now() + 10 * 60_000
  try {
    const result = await act('deviceCode')
    if (disposed || !result?.invite) return
    const remaining = expires - Date.now()
    if (remaining <= 0) return toast('登录码已过期，请重新生成')
    code.value = result.invite
    timer = setTimeout(clearCode, remaining)
  } finally {
    busy.value = false
  }
}

function copy() {
  if (!code.value || Date.now() >= expires) {
    clearCode()
    return toast('登录码已过期，请重新生成')
  }
  uni.setClipboardData({ data: code.value, fail: () => toast('复制失败，请长按登录码手动复制') })
}
</script>

<template>
  <view class="panel device">
    <!-- #ifdef MP-WEIXIN -->
    <view v-if="webOrigin" class="between website">
      <text class="website-address" user-select>{{ webOrigin }}</text>
      <button class="row website-copy" @tap="copyWebsite">
        <DnIcon name="copy" color="green" :size="30" aria-hidden="true" />
        复制网址
      </button>
    </view>
    <view class="section-title">手机网页登录</view>
    <view class="device-info">在浏览器打开营里见，选择「已有账号 → 一次性登录码」，粘贴登录码。</view>
    <button class="primary device-generate" :disabled="busy || scanning" @tap="generate">
      {{ busy ? '正在生成登录码…' : code ? '重新生成登录码' : '生成登录码' }}
      <DnIcon name="arrow-right" color="white" :size="36" aria-hidden="true" />
    </button>
    <!-- #endif -->
    <!-- #ifdef H5 -->
    <button
      class="between device-generate"
      role="button"
      tabindex="0"
      :disabled="busy"
      @tap="generate"
      @keydown.enter.prevent="generate"
      @keydown.space.prevent="generate"
    >
      <WebIcon v-if="desktop" name="monitor-smartphone" :size="20" />
      {{ busy ? '正在生成登录码…' : code ? '重新生成登录码' : '在另一台设备登录' }}
      <DnIcon name="arrow-right" color="green" :size="36" aria-hidden="true" />
    </button>
    <view class="device-info">
      在新设备上选择「已有账号」→「一次性登录码」，输入这里生成的登录码。本机将保持登录。
      <view v-if="!desktop">
        也可用手机相机或微信「扫一扫」扫描本人电脑上的登录二维码。请核对设备和 4 位数字，再确认登录。
      </view>
    </view>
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
      <view class="privacy">仅限本人使用，请勿转发。10 分钟内有效，仅可使用一次，重新生成后旧码失效。</view>
    </template>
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
@media screen and (min-width: 960px) {
  .device {
    margin-top: 20px;
    padding: 14px 22px 20px;
  }
  .device-generate {
    width: 100%;
    justify-content: flex-start;
    gap: 10px;
    font-size: 15px;
    color: #126b50;
  }
  .device-generate :deep(.glyph) {
    margin-left: auto;
    transition: transform 150ms ease;
  }
  .device-generate:hover :deep(.glyph) {
    transform: translateX(3px);
  }
  .device-info,
  .privacy {
    font-size: 13px;
    line-height: 1.7;
  }
  .issued {
    margin: 16px 0 10px;
    padding: 4px 16px;
  }
  .device-code {
    font-size: 19px;
    letter-spacing: 2px;
  }
  .device-copy:hover {
    text-decoration: underline;
  }
}
/* #endif */
</style>
