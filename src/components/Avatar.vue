<template>
  <image
    class="picture"
    :src="'/static/art/avatar-' + (user.avatar || 1) + '.png'"
    :style="{ width: size + 'rpx', height: size + 'rpx' }"
    mode="aspectFill"
  />
</template>
<script setup lang="ts">
withDefaults(defineProps<{ user: { avatar: number }; size?: number }>(), { size: 72 })
</script>
<style scoped>
.picture {
  display: block;
  border-radius: 50%;
  flex-shrink: 0;
  background: #e5f1e8;
}
</style>
