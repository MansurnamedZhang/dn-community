<script setup lang="ts">
// Preserve existing browser bookmarks when moving the room into its own package.
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { back, chatPath } from '@/lib/store'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

const failed = ref(false)
onLoad((query) => {
  if (!query?.id || (query.kind !== 'direct' && query.kind !== 'event')) {
    failed.value = true
    return
  }
  uni.redirectTo({ url: chatPath(query.kind, query.id), fail: () => (failed.value = true) })
})
</script>

<template>
  <view v-if="failed" class="empty">
    <view>暂时无法打开会话</view>
    <button class="secondary" role="button" tabindex="0" @keydown="press" @tap="back()">返回</button>
  </view>
</template>

<style scoped>
.empty .secondary {
  margin: 16px auto 0;
  min-width: 96px;
}
</style>
