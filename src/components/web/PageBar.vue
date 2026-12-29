<template>
  <view class="web-page-bar">
    <view class="bar-inner">
      <button
        v-bind="keyboardButton"
        class="back"
        :aria-label="fromShare ? '返回社区' : '返回上一页'"
        @tap="fromShare ? home() : back()"
      >
        <WebIcon name="arrow-left" :size="19" />
        {{ fromShare ? '返回社区' : '返回' }}
      </button>
      <view class="divider" />
      <text class="section-title">{{ title }}</text>
      <button v-bind="keyboardButton" class="brand" aria-label="DN营里见" @tap="home">
        <image src="/static/art/mark.png" class="mark" aria-hidden="true" />
        营里见
      </button>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { back } from '@/lib/store'
import WebIcon from './WebIcon.vue'
defineProps<{ title: string; fromShare?: boolean }>()
function home() {
  uni.reLaunch({ url: '/pages/index' })
}
</script>
<style scoped>
.web-page-bar {
  display: none;
}
@media (min-width: 960px) {
  .web-page-bar {
    display: block;
    position: sticky;
    top: 0;
    background: #fff;
    border-bottom: 1px solid #e5eae7;
    z-index: 15;
  }
  .bar-inner,
  .back,
  .brand {
    display: flex;
    align-items: center;
  }
  .bar-inner {
    height: 71px;
    width: min(1120px, 100% - 64px);
    margin: auto;
    gap: 20px;
  }
  .back {
    gap: 7px;
    font-size: 15px;
    color: #51675e;
  }
  .back:hover,
  .brand:hover {
    color: #126b50;
  }
  .divider {
    width: 1px;
    height: 18px;
    background: #e5eae7;
  }
  .section-title {
    font-size: 18px;
    font-weight: 650;
  }
  .brand {
    margin-left: auto;
    gap: 9px;
    font-weight: 700;
    font-size: 17px;
  }
  .mark {
    width: 32px;
    height: 32px;
    border-radius: 10px;
  }
}
</style>
