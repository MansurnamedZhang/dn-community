<script setup lang="ts">
import { ref, watch } from 'vue'
import { onHide, onLoad, onReady, onShow, onUnload } from '@dcloudio/uni-app'
import Gate from '@/components/Gate.vue'
import DnIcon from '@/components/Icon.vue'
import { state, phase, refresh } from '@/lib/store'
import { canShare, shareLabels, type ShareTarget } from '@/lib/share'
import { parseTarget, sharedDetailPath } from '@/lib/shareTarget'

const target = ref<ShareTarget>()
const ready = ref(false)
const failed = ref(false)
const unavailable = ref(false)
const checking = ref(false)
let visible = true
let generation = 0
let opening = false

onLoad((query) => {
  target.value = parseTarget(query?.kind, query?.id)
  if (!target.value) unavailable.value = true
})
onReady(() => {
  ready.value = true
})
function pause() {
  visible = false
  generation++
  checking.value = false
  opening = false
}
onHide(pause)
onUnload(pause)
onShow(() => {
  visible = true
  void enter()
})
function home() {
  pause()
  uni.reLaunch({
    url: '/pages/index',
    fail: () => {
      visible = true
    },
  })
}
async function enter() {
  const item = target.value
  if (
    !ready.value ||
    !visible ||
    unavailable.value ||
    !item ||
    checking.value ||
    opening ||
    !state.me.active ||
    phase.value !== 'ready'
  )
    return
  const owner = state.me.id
  const version = generation
  checking.value = true
  failed.value = false
  // A warm WeChat scene may still hold a prior snapshot. Recheck before opening.
  const ok = await refresh(true)
  if (!visible || version !== generation) return
  checking.value = false
  if (!state.me.active || phase.value !== 'ready') return
  if (state.me.id !== owner) {
    void enter()
    return
  }
  if (!ok) {
    failed.value = true
    return
  }
  if (!canShare(item)) {
    unavailable.value = true
    return
  }
  opening = true
  uni.redirectTo({
    url: sharedDetailPath(item),
    fail() {
      if (version !== generation) return
      opening = false
      failed.value = true
    },
  })
}
watch([ready, phase, () => state.me.id, () => state.me.active], () => {
  if (!unavailable.value) void enter()
})
</script>

<template>
  <view v-if="unavailable || (failed && state.me.active)" class="share-unavailable panel">
    <DnIcon name="messages-square" color="green" :size="64" />
    <view class="title">{{ failed ? '暂时无法打开分享' : '这条分享暂时无法查看' }}</view>
    <view class="muted">
      {{ failed ? '请检查网络连接后重试。' : '链接可能不完整，或原内容已删除、取消或下架。' }}
    </view>
    <button
      v-if="failed"
      class="primary"
      role="button"
      tabindex="0"
      @tap="enter"
      @keydown.enter.prevent="enter"
    >
      重新加载
    </button>
    <button class="secondary share-exit" role="button" tabindex="0" @tap="home" @keydown.enter.prevent="home">
      返回社区
    </button>
  </view>
  <Gate
    v-else-if="phase !== 'ready' || !state.me.active"
    :share-label="target && shareLabels[target.kind]"
    :share-target="target"
    @leave-share="home"
  />
  <view v-else class="share-loading panel">
    <view role="status">正在打开分享…</view>
    <button
      class="secondary share-exit"
      role="button"
      tabindex="0"
      @tap="home"
      @keydown.enter.prevent="home"
      @keydown.space.prevent="home"
    >
      返回社区
    </button>
  </view>
</template>
<style scoped>
.share-unavailable,
.share-loading {
  margin: 15vh auto 0;
  max-width: 440px;
  width: 90%;
  padding: 54rpx 34rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 22rpx;
  text-align: center;
}
.muted {
  font-size: 26rpx;
  line-height: 1.7;
}
.primary,
.secondary {
  width: 100%;
  min-height: 44px;
}
</style>
