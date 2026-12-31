<script setup lang="ts">
import { computed, provide } from 'vue'
import { onUnload } from '@dcloudio/uni-app'
import { back, state } from '@/lib/store'
import { canShare } from '@/lib/share'
import { leaveEditor, posterKey, takeEditor } from '@/lib/posterSession'
import SharePoster from '@/components/SharePoster.vue'

// A native page puts system Back and the top-left arrow on the same route.
const session = takeEditor()
if (session) provide(posterKey, session)
const target = computed(() =>
  session && !session.closed && session.owner === state.me.id && canShare(session.target)
    ? session.target
    : undefined,
)
onUnload(() => {
  if (session) leaveEditor(session)
})
</script>

<template>
  <view v-if="target" class="editor">
    <SharePoster :target="target" />
  </view>
  <view v-else class="page empty">
    <view>此海报已不可用，请返回原内容重新打开。</view>
    <button class="secondary" @tap="back()">返回</button>
  </view>
</template>

<style scoped>
.editor {
  background: #fff;
  padding: 16rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
  min-height: 100vh;
}
</style>
