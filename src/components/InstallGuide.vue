<script setup lang="ts">
import { onMounted, ref } from 'vue'
import DnIcon from '@/components/Icon.vue'

const expanded = ref(false)
const standalone = ref(false)
const site = ref('')
const wechat = ref(false)
const apple = ref(false)
const android = ref(false)
const feedback = ref('')

onMounted(() => {
  // #ifdef H5
  standalone.value = Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone,
  )
  const agent = navigator.userAgent
  wechat.value = /MicroMessenger/i.test(agent)
  apple.value = /iPad|iPhone|iPod/i.test(agent) || (/Macintosh/i.test(agent) && navigator.maxTouchPoints > 1)
  android.value = /Android/i.test(agent)
  // Share only the public entry point, never the current route or query.
  site.value = window.location.origin + '/'
  // #endif
})

function toggle() {
  expanded.value = !expanded.value
  feedback.value = ''
}

async function copyLink() {
  try {
    await uni.setClipboardData({ data: site.value, showToast: false })
    feedback.value = '已复制社区链接'
  } catch {
    feedback.value = '请长按下方链接手动复制'
  }
}
</script>

<template>
  <view v-if="site" class="install-guide">
    <button
      v-if="!standalone"
      class="row guide-toggle"
      role="button"
      tabindex="0"
      :aria-expanded="expanded"
      @tap="toggle"
      @keydown.enter.prevent="toggle"
      @keydown.space.prevent="toggle"
    >
      <DnIcon name="house" color="green" :size="32" aria-hidden="true" />
      添加到手机桌面
      <DnIcon name="chevron-down" color="muted" :size="28" :class="{ up: expanded }" aria-hidden="true" />
    </button>
    <view v-if="standalone || expanded" :class="{ 'panel steps': !standalone }">
      <template v-if="!standalone">
        <view v-if="wechat" class="wechat">
          微信里请先点右上角「…」，选择「在浏览器打开」。也可以复制社区链接，粘贴到浏览器打开。
        </view>
        <view v-if="!android" class="step">
          <text class="platform">iPhone / iPad</text>
          在 Safari 中点「分享」，选择「添加到主屏幕」，再点「添加」。
        </view>
        <view v-if="!apple" class="step">
          <text class="platform">安卓手机</text>
          在 Chrome 中点右上角「⋮」，选择「添加到主屏幕」或「安装应用」，按提示确认。
        </view>
      </template>
      <button
        class="row copy-link"
        role="button"
        tabindex="0"
        @tap="copyLink"
        @keydown.enter.prevent="copyLink"
        @keydown.space.prevent="copyLink"
      >
        <DnIcon name="copy" color="green" :size="30" aria-hidden="true" />
        复制社区链接
      </button>
      <view role="status" aria-live="polite">{{ feedback }}</view>
      <text v-if="!standalone || feedback" class="site" selectable>{{ site }}</text>
    </view>
  </view>
</template>

<style scoped>
.install-guide {
  margin-top: 24rpx;
  font-size: max(13px, 26rpx);
  color: #456052;
}
.guide-toggle,
.copy-link {
  justify-content: center;
  gap: 12rpx;
  min-height: 44px;
}
.guide-toggle:focus-visible,
.copy-link:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 2px;
}
.up {
  transform: rotate(180deg);
}
.steps {
  margin: 10rpx auto 0;
  max-width: 480px;
  line-height: 1.7;
}
.wechat {
  background: #ecf5ef;
  padding: 18rpx 22rpx;
  border-radius: 16rpx;
}
.step + .step,
.wechat + .step {
  margin-top: 18rpx;
}
.platform {
  display: block;
  color: #172923;
  font-weight: 600;
}
.copy-link {
  color: #167450;
}
.steps .copy-link {
  margin: 24rpx 0 10rpx;
  background: #ecf5ef;
  border-radius: 44rpx;
  font-weight: 600;
}
.site {
  display: block;
  overflow-wrap: anywhere;
  -webkit-user-select: all;
  user-select: all;
}
.site,
[role='status'] {
  text-align: center;
}
</style>
