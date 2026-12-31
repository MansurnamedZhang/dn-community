<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { readSticker } from '@/lib/stickers'

const props = withDefaults(defineProps<{ code: string; size?: 'pending' | 'compact' | 'full' }>(), {
  size: 'full',
})
const sticker = computed(() => readSticker(props.code))
const failed = ref(false)
watch(
  () => props.code,
  () => {
    failed.value = false
  },
)
</script>

<template>
  <view v-if="sticker && !failed" class="sticker-art" :class="[size, { wide: sticker.wide }]">
    <image
      :key="code"
      class="discussion-sticker"
      :data-code="code"
      :aria-label="code"
      :src="sticker.src"
      mode="aspectFit"
      @error="failed = true"
    />
  </view>
  <text v-else class="sticker-fallback">{{ code }}</text>
</template>

<style scoped>
.sticker-art {
  position: relative;
  display: inline-block;
  vertical-align: middle;
  width: 110px;
  max-width: 100%;
  min-width: 0;
}
.sticker-art.wide {
  width: 220px;
}
.sticker-art.compact {
  width: 70px;
}
.sticker-art.compact.wide {
  width: 140px;
}
.sticker-art.pending {
  width: 50px;
}
.sticker-art.pending.wide {
  width: 100px;
}
.sticker-art::before {
  content: '';
  display: block;
  padding-top: 100%;
}
.sticker-art.wide::before {
  padding-top: 50%;
}
.discussion-sticker {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
  width: 100%;
  height: 100%;
}
.wide .discussion-sticker {
  border-radius: 8px;
}
.sticker-fallback {
  white-space: normal;
  word-break: break-all;
}
</style>
