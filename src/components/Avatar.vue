<template>
  <image
    class="picture"
    :src="'/static/art/avatar-' + (failed ? 1 : avatarInfo(user.avatar).avatar) + '.png'"
    :style="{ width: size + 'rpx', height: size + 'rpx' }"
    mode="aspectFill"
    @load="loaded"
    @error="unavailable"
  />
</template>
<script setup lang="ts">
import { ref, watch } from 'vue'
import { avatarInfo } from '@/lib/avatars'

const props = withDefaults(defineProps<{ user: { avatar: number }; size?: number; trackLoad?: boolean }>(), {
  size: 72,
})
const emit = defineEmits<{ unavailable: [avatar: number]; loaded: [avatar: number] }>()
const failed = ref(false)
function loaded() {
  if (props.trackLoad && !failed.value) emit('loaded', props.user.avatar)
}
function unavailable() {
  if (failed.value) return
  failed.value = true
  emit('unavailable', props.user.avatar)
}
watch(
  () => props.user.avatar,
  () => {
    failed.value = false
  },
)
</script>
<style scoped>
.picture {
  display: block;
  border-radius: 50%;
  flex-shrink: 0;
  background: #e5f1e8;
}
</style>
