<script setup lang="ts">
import { applyWebUpdate, deferWebUpdate, webUpdate } from '@/lib/webUpdate'
import { activeOnlineRecovery } from '@/lib/pageRecovery'
import { keyboardButton } from '@/lib/webLayout'
import { isOnlineAndroidApp } from '@/lib/webSurface'
import WebIcon from './WebIcon.vue'

const onlineApp = isOnlineAndroidApp()
</script>

<template>
  <view
    v-if="webUpdate.visible && !activeOnlineRecovery"
    class="web-update-notice"
    role="region"
    aria-label="网页更新"
  >
    <view class="update-heading" role="status">
      <WebIcon :name="onlineApp ? 'rotate-ccw' : 'download'" :size="18" color="#126b50" />
      <view v-if="onlineApp">
        页面有更新
        <view class="update-detail">无需重装应用</view>
      </view>
      <text v-else>发现新版本</text>
    </view>
    <button
      v-bind="keyboardButton"
      class="web-update-later"
      :disabled="webUpdate.applying"
      @tap="deferWebUpdate"
    >
      稍后
    </button>
    <button
      v-bind="keyboardButton"
      class="web-update-apply"
      :disabled="webUpdate.applying"
      @tap="applyWebUpdate"
    >
      {{ webUpdate.applying ? '检查中…' : onlineApp ? '刷新页面' : '立即更新' }}
    </button>
    <view v-if="webUpdate.warning" class="update-warning" role="alert">{{ webUpdate.warning }}</view>
  </view>
</template>

<style scoped>
.web-update-notice {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 970;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  width: min(350px, calc(100vw - 24px));
  gap: 6px;
  padding: 10px 12px 10px 16px;
  background: #fff;
  color: #173a2d;
  border: 1px solid #d3e6da;
  border-radius: 18px;
  box-shadow: 0 6px 30px #102e2026;
  font:
    600 15px/1.5 -apple-system,
    BlinkMacSystemFont,
    'PingFang SC',
    'Microsoft YaHei',
    sans-serif;
}
.update-heading {
  display: flex;
  align-items: center;
  gap: 8px;
}
.update-detail {
  color: #52695f;
  font-size: 12px;
  font-weight: 400;
}
.web-update-notice button {
  min-height: 44px;
  padding: 0 10px;
  border-radius: 22px;
  line-height: 44px;
  font-size: 14px;
}
.web-update-later {
  color: #52695f;
  font-weight: 400;
}
.web-update-notice .web-update-apply {
  padding: 0 16px;
  background: #126b50;
  color: white;
}
.update-warning {
  grid-column: 1 / -1;
  padding: 4px 0;
  font-size: 13px;
  font-weight: 400;
  color: #795322;
}
@media (max-width: 959px) {
  .web-update-notice {
    left: 0;
    right: 0;
    margin-inline: auto;
    bottom: calc(84px + env(safe-area-inset-bottom));
  }
}
</style>
