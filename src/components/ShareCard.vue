<script setup lang="ts">
import { computed } from 'vue'
import DnIcon from './Icon.vue'
import SmartCover from './SmartCover.vue'
import { eventTime, state, go } from '@/lib/store'
import { priceLabel } from '@/lib/money'
import { shareItem, shareLabels, type ShareTarget } from '@/lib/share'
import { sharedDetailPath } from '@/lib/shareTarget'
const props = defineProps<{ target: ShareTarget; clickable?: boolean }>()
const card = computed(() => {
  const item = shareItem(props.target)
  if (!item) return
  let meta = item.category
  if ('priceFen' in item) meta += ' · ' + priceLabel(item.priceFen)
  else if (item.kind === 'event') {
    meta = eventTime(item.startsAt || 0) + ' · ' + (item.feeFen ? priceLabel(item.feeFen) + '/人' : '免费')
  } else {
    const count = state.comments.filter((c) => c.entryId === item.id).length
    if (count) meta += ' · ' + count + ' 条评论'
  }
  return {
    image:
      item.images[0] ||
      '/static/art/' +
        (props.target.kind === 'event' ? 'lake' : props.target.kind === 'topic' ? 'studio' : 'coffee') +
        '-thumb.png',
    title: item.title || item.body.replace(/\s+/g, ' ').slice(0, 64) || '图片动态',
    meta,
  }
})
function open() {
  if (props.clickable && card.value) go(sharedDetailPath(props.target, 'card'))
}
function press(e: KeyboardEvent) {
  // #ifdef H5
  if (!props.clickable || (e.key !== 'Enter' && e.key !== ' ')) return
  e.preventDefault()
  if (!e.repeat) open()
  // #endif
}
</script>
<template>
  <view
    class="share-card"
    :class="{ unavailable: !card, interactive: clickable }"
    :role="clickable && card ? 'button' : 'group'"
    :tabindex="clickable && card ? 0 : -1"
    @tap.stop="open"
    @keydown="press"
  >
    <view v-if="card" class="card-cover">
      <SmartCover :src="card.image" size="thumb" :eager="!clickable" />
    </view>
    <view class="card-copy">
      <view class="card-kind">{{ shareLabels[target.kind] }}</view>
      <view class="card-title">{{ card ? card.title : '这条分享已失效' }}</view>
      <view v-if="card" class="card-meta cut">{{ card.meta }}</view>
    </view>
    <DnIcon v-if="clickable && card" name="chevron-right" color="muted" :size="25" />
  </view>
</template>
<style scoped>
.share-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-width: 0;
  width: 100%;
  background: #f4f7f5;
  padding: 20rpx;
  border-radius: 22rpx;
  text-align: left;
  line-height: 1.45;
}
.interactive {
  width: 484rpx;
  max-width: 100%;
  background: #fff;
  border: 1px solid #dce9df;
  cursor: pointer;
  box-shadow: 0 2px 4px rgba(0, 42, 23, 0.025);
}
.card-cover {
  width: 116rpx;
  height: 116rpx;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 14rpx;
}
.card-copy {
  flex: 1;
  min-width: 0;
}
.card-title {
  color: #1a342b;
  font-size: 28rpx;
  font-weight: 650;
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin: 3rpx 0;
}
.card-kind {
  font-weight: 600;
  font-size: 22rpx;
  color: #137454;
}
.card-meta {
  color: #677970;
  font-size: 22rpx;
}
.unavailable {
  cursor: default;
  background: #f5f7f5;
}
.unavailable .card-title,
.unavailable .card-kind {
  color: #6e7c74;
}
/* #ifdef H5 */
.interactive:focus-visible {
  outline: 2px solid #187152;
  outline-offset: 2px;
}
@media (min-width: 960px) {
  .share-card {
    padding: 14px;
    gap: 12px;
    border-radius: 14px;
  }
  .interactive {
    width: 324px;
  }
  .interactive:hover {
    border-color: #94baa7;
  }
  .card-cover {
    width: 70px;
    height: 70px;
    border-radius: 10px;
  }
  .card-kind,
  .card-meta {
    font-size: 12px;
  }
  .card-title {
    font-size: 15px;
  }
}
/* #endif */
</style>
