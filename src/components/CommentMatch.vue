<template>
  <view class="comment-match">
    <text class="match-label">评论</text>
    <text>{{ match.before }}</text>
    <text class="match-keyword">{{ match.keyword }}</text>
    <text>{{ match.after }}</text>
  </view>
</template>

<script setup lang="ts">
import type { CommentMatch } from '@/lib/search'
defineProps<{ match: CommentMatch }>()
</script>

<style scoped>
.comment-match {
  margin-top: 8rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #41574f;
  font-size: 25rpx;
  font-weight: 400;
  line-height: 1.6;
}
.match-label {
  color: #63776f;
  margin-right: 12rpx;
}
.match-keyword {
  background: #d6f5dc;
  color: #07563e;
  font-weight: 600;
  border-radius: 4rpx;
}
@media screen and (min-width: 960px) {
  .comment-match {
    margin-top: 4px;
    font-size: 13px;
  }
  .match-label {
    margin-right: 6px;
  }
}
</style>
