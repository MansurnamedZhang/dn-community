<script setup lang="ts">
import DnIcon from './Icon.vue'
import { shareable, toTarget, useOpenShare, type ShareItem } from '@/lib/share'
const props = withDefaults(
  defineProps<{
    item: ShareItem
    iconOnly?: boolean
    tone?: 'muted' | 'white' | 'green'
  }>(),
  { tone: 'muted' },
)
const open = useOpenShare()
const enabled = !!open
function trigger() {
  open?.(toTarget(props.item))
}
function press(event: KeyboardEvent) {
  // #ifdef H5
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) trigger()
  // #endif
}
</script>
<template>
  <button
    v-if="enabled && shareable(item)"
    class="row share-trigger"
    :class="[tone, { 'icon-only': iconOnly }]"
    aria-label="分享"
    role="button"
    tabindex="0"
    @tap.stop="trigger"
    @keydown="press"
  >
    <DnIcon name="share-2" :color="tone" :size="32" />
    <text v-if="!iconOnly">分享</text>
  </button>
</template>
<style scoped>
.share-trigger {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 64rpx;
  font-size: 25rpx;
  font-weight: 500;
  line-height: 1.4;
  gap: 9rpx;
  padding: 8rpx 5rpx;
  color: #687d73;
  white-space: nowrap;
  border-radius: 16rpx;
}
.share-trigger.green {
  color: #126844;
}
@media screen and (max-width: 480px) {
  .share-trigger {
    font-size: 13px;
    min-height: 38px;
    min-width: 44px;
    padding-inline: 6px;
  }
  .share-trigger.green {
    background: #eff7f2;
    padding-inline: 10px;
    border-radius: 20px;
  }
}
.share-trigger.white {
  color: white;
}
.share-trigger.icon-only {
  width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  border-radius: 50%;
}
/* #ifdef H5 */
.share-trigger:focus-visible {
  outline: 2px solid #66a68c;
  outline-offset: 2px;
}
@media (min-width: 960px) {
  .share-trigger {
    font-size: 14px;
    min-height: 36px;
    gap: 6px;
    padding: 7px 9px;
    border-radius: 9px;
  }
  .share-trigger:not(.white):hover {
    background: #edf6f0;
    color: #116144;
  }
}
/* #endif */
</style>
