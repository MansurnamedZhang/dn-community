<template>
  <image
    class="glyph"
    :src="'/static/icons/' + name + '-' + color + '.png'"
    :style="{ width: size + 'rpx', height: size + 'rpx' }"
    mode="aspectFit"
  />
</template>
<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number; color?: string }>(), { size: 36, color: 'ink' })
</script>
<style scoped>
.glyph {
  display: block;
  flex-shrink: 0;
  vertical-align: middle;
}
</style>
