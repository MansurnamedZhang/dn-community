<script setup lang="ts">
import { usePageRecovery } from '@/lib/pageRecovery'
import { keyboardButton } from '@/lib/webLayout'

const props = defineProps<{ error?: unknown }>()
const { state, retry, back, onlineApp } = usePageRecovery(props.error)
const updateAction = onlineApp ? '刷新页面' : '立即更新'
const draftAction = onlineApp ? '重新检查' : '重新加载'

const messages = {
  checking: { title: '正在核对页面版本', detail: '请稍等片刻。' },
  updating: { title: '发现新版本', detail: '正在更新，即将回到当前页面。' },
  update: onlineApp
    ? { title: '页面有更新', detail: '刷新页面即可继续访问，无需重装应用。' }
    : { title: '有新版本可用', detail: '请手动更新以继续访问当前页面。' },
  offline: { title: '设备已离线', detail: '请连接网络后重试。' },
  network: { title: '暂时连不上服务', detail: '请检查网络连接，或稍后重试。' },
  unavailable: { title: '页面加载失败', detail: '当前版本的页面文件未能加载，请稍后重试。' },
  draft: {
    title: onlineApp ? '还有内容未保存或操作未完成' : '还有内容未保存',
    detail: onlineApp
      ? '请返回保存草稿，或等操作完成后重新检查。'
      : '已暂停自动刷新，建议先返回保存。重新加载会丢失未保存的内容。',
  },
}
</script>

<template>
  <view class="page-load-error" :data-state="state">
    <view class="recovery-panel">
      <view class="mark" aria-hidden="true">DN</view>
      <view role="status" aria-live="polite" aria-atomic="true">
        <view class="title" role="heading" aria-level="1">{{ messages[state].title }}</view>
        <view class="detail">{{ messages[state].detail }}</view>
      </view>
      <view v-if="state !== 'checking' && state !== 'updating'" class="actions">
        <button v-if="state === 'draft'" v-bind="keyboardButton" class="page-back primary" @tap="back()">
          返回
        </button>
        <button
          v-bind="keyboardButton"
          class="page-retry"
          :class="{ primary: state !== 'draft' }"
          @tap="retry()"
        >
          {{ state === 'update' ? updateAction : state === 'draft' ? draftAction : '重试' }}
        </button>
        <button v-if="state !== 'draft'" v-bind="keyboardButton" class="page-back" @tap="back()">返回</button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.page-load-error {
  display: grid;
  place-items: center;
  min-height: 100vh;
  min-height: 100svh;
  padding: 24px 16px;
  background: #f5f7f6;
  color: #172923;
  text-align: center;
}
.recovery-panel {
  width: 100%;
  max-width: 388px;
  padding: 32px clamp(20px, 6vw, 36px);
  border: 1px solid #e5eae7;
  border-radius: 20px;
  background: #fff;
  box-shadow: 0 6px 24px rgba(23, 50, 39, 0.04);
}
.mark {
  position: relative;
  margin: 0 auto 20px;
  width: 48px;
  line-height: 48px;
  border-radius: 50%;
  background: #ebf4ef;
  color: #126b50;
  font-size: 17px;
  font-weight: 700;
}
@media (prefers-reduced-motion: no-preference) {
  [data-state='checking'] .mark::before,
  [data-state='updating'] .mark::before {
    content: '';
    position: absolute;
    inset: -4px;
    border: 2px solid transparent;
    border-top-color: #126b50;
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.title {
  font-size: 20px;
  font-weight: 650;
  line-height: 1.4;
}
.detail {
  margin-top: 8px;
  font-size: 15px;
  line-height: 1.7;
  color: #51675e;
  text-wrap: pretty;
}
.actions {
  display: flex;
  gap: 12px;
  margin-top: 24px;
}
.page-retry,
.page-back {
  flex: 1;
  min-height: 44px;
  padding: 10px 4px;
  border-radius: 12px;
  font-size: 15px;
  line-height: 24px;
  font-weight: 600;
  background: #ebf4ef;
  color: #126b50;
}
.actions .primary {
  background: #126b50;
  color: #fff;
}
.actions :focus-visible {
  outline: 3px solid #126b50;
  outline-offset: 3px;
}
@media (hover: hover) {
  .page-retry:hover,
  .page-back:hover {
    background: #dfeee6;
  }
  .actions .primary:hover {
    background: #0b583e;
  }
}
</style>
