<script setup lang="ts">
import { ref } from 'vue'
import Gate from '@/components/Gate.vue'
import DeviceCode from '@/components/DeviceCode.vue'
import WechatBinding from '@/components/WechatBinding.vue'
import DnIcon from '@/components/Icon.vue'
import { confirm, go, isShared, logout, phase, state } from '@/lib/store'

const capsule = uni.getMenuButtonBoundingClientRect()
const brandTop = Math.max(24, capsule?.top || 48)
const documents = [
  { doc: 'privacy', label: '隐私政策', icon: 'shield-check' },
  { doc: 'terms', label: '用户协议', icon: 'circle-check' },
  { doc: 'account', label: '注销账号', icon: 'user-round' },
]
const signingOut = ref(false)

async function signOut() {
  if (signingOut.value) return
  const owner = state.me.id
  signingOut.value = true
  try {
    const accepted = await confirm(
      '退出当前账号？',
      '退出后要重新登录。请先确认已绑定微信，或保留一台已登录的设备，以便生成登录码。',
    )
    if (accepted && phase.value === 'ready' && state.me.id === owner) logout()
  } finally {
    signingOut.value = false
  }
}
</script>

<template>
  <Gate v-if="phase !== 'ready' || !state.me.active" />
  <view v-else class="identity-home">
    <view class="page identity-page" :style="{ paddingTop: brandTop + 'px' }">
      <view class="row identity-brand">
        <image class="brand-img" src="/static/art/mark.png" mode="aspectFit" aria-hidden="true" />
        营里见
      </view>
      <view class="identity-heading">
        <view class="row identity-status">
          <DnIcon name="shield-check" color="green" :size="32" aria-hidden="true" />
          当前登录账号
        </view>
        <view class="title identity-name">{{ state.me.name }}</view>
      </view>
      <DeviceCode v-if="isShared" :key="state.me.id" />
      <view class="section-title identity-section">账号与隐私</view>
      <view class="panel identity-settings">
        <WechatBinding v-if="isShared" :key="state.me.id" />
        <button
          v-for="item in documents"
          :key="item.doc"
          class="between policy-item"
          :class="'policy-' + item.doc"
          @tap="go('/pages/legal?doc=' + item.doc)"
        >
          <view class="row policy-label">
            <DnIcon :name="item.icon" :color="item.doc === 'account' ? 'muted' : 'green'" :size="34" />
            {{ item.label }}
          </view>
          <DnIcon name="chevron-right" color="muted" :size="32" aria-hidden="true" />
        </button>
      </view>
      <button class="row sign-out identity-logout" :disabled="signingOut" @tap="signOut">
        <DnIcon name="log-out" color="muted" :size="32" aria-hidden="true" />
        退出登录
      </button>
    </view>
  </view>
</template>

<style scoped>
.identity-home {
  min-height: 100vh;
  background: linear-gradient(165deg, #dcefe4 0, #f4f7f4 540rpx);
}
.identity-page {
  max-width: 500px;
}
.identity-brand {
  gap: 14rpx;
  font-size: 36rpx;
  line-height: 1.3;
  font-weight: 750;
  min-height: 32px;
}
.identity-heading {
  padding: 44rpx 8rpx 4rpx;
}
.identity-status {
  gap: 8rpx;
  color: #126b50;
  font-size: max(13px, 26rpx);
  font-weight: 500;
}
.identity-name {
  margin-top: 8rpx;
  font-size: 48rpx;
  word-break: break-all;
}
.identity-section {
  margin: 40rpx 8rpx 16rpx;
}
.identity-settings {
  padding: 8rpx 32rpx;
}
.policy-item {
  min-height: max(46px, 96rpx);
  width: 100%;
  font-size: max(14px, 29rpx);
}
.policy-item + .policy-item {
  border-top: 1px solid #edf0ed;
  border-radius: 0;
}
.policy-label,
.sign-out {
  gap: 16rpx;
}
.sign-out {
  justify-content: center;
  margin-top: 24rpx;
  min-height: max(44px, 92rpx);
  color: #50665c;
}
</style>
