<template>
  <view class="post tap" @tap="detail(item.id)">
    <view class="between post-top">
      <view class="row author" @tap.stop="person(item.authorId)">
        <Avatar :user="author" :size="68" />
        <view class="author-info">
          <view class="name cut">{{ author.name }}</view>
          <view class="time">{{ timeAgo(item.createdAt) }}</view>
        </view>
      </view>
      <view class="row label" @tap.stop="emit('filter', item.category)">
        <text class="hash">#</text>
        {{ item.category }}
      </view>
    </view>
    <TopicBadges v-if="preview" :topic="preview" />
    <view v-if="item.title" class="subject">{{ item.title }}</view>
    <view v-if="item.body" class="body" :class="{ plain: !item.title }">{{ item.body }}</view>
    <TopicLatest v-if="preview?.note" :note="preview.note" />
    <view v-if="showTopicRow" class="row topic-status">
      <text class="conclusion-cut">结论：{{ item.conclusion?.text }}</text>
    </view>
    <PhotoGallery v-if="item.images.length" :urls="item.images" />
    <view class="row post-bottom">
      <view class="row action">
        <DnIcon name="message-circle" color="muted" :size="32" />
        {{ count || '评论' }}
      </view>
      <view class="row action" :class="{ liked }" @tap.stop="toggleLike">
        <DnIcon name="heart" :color="liked ? 'red' : 'muted'" :size="32" />
        {{ item.likes.length || '点赞' }}
      </view>
      <ShareTrigger :item="item" />
    </view>
  </view>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Entry } from '@/lib/model'
import { act, detail, state, timeAgo, member, person } from '@/lib/store'
import ShareTrigger from '@/components/ShareTrigger.vue'
import PhotoGallery from './PhotoGallery.vue'
import TopicBadges from './TopicBadges.vue'
import TopicLatest from './TopicLatest.vue'
import { topicPreview } from './useTopicFeed'
import Avatar from './Avatar.vue'
import DnIcon from './Icon.vue'
const props = defineProps<{ item: Entry }>()
const emit = defineEmits<{ filter: [category: string] }>()
const author = computed(() => member(props.item.authorId))
const preview = computed(() => topicPreview(props.item))
const liked = computed(() => props.item.likes.includes(state.me.id))
const showTopicRow = computed(() => props.item.kind === 'topic' && !!props.item.conclusion)
const count = computed(() => state.comments.filter((r) => r.entryId === props.item.id).length)
const busy = ref(false)
async function toggleLike() {
  if (busy.value) return
  busy.value = true
  await act('like', { entryId: props.item.id })
  busy.value = false
}
</script>
<style scoped>
.post {
  background: #fff;
  padding: 32rpx 32rpx 22rpx;
  word-break: break-word;
  border-bottom: 1px solid #edf0ed;
}
.author {
  min-width: 0;
  gap: 18rpx;
}
.author-info {
  min-width: 0;
}
.name {
  font-weight: 650;
  color: #213b31;
  font-size: 28rpx;
}
.time {
  color: #89918c;
  font-size: 22rpx;
}
.label {
  color: #347457;
  padding: 5rpx 16rpx;
  border-radius: 28rpx;
  font-size: 23rpx;
  background: #eff6f1;
  gap: 6rpx;
  flex-shrink: 0;
}
.hash {
  font-weight: 700;
}
.subject {
  font-size: 32rpx;
  line-height: 1.6;
  font-weight: 650;
  margin: 20rpx 0 8rpx;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.body {
  font-size: 28rpx;
  line-height: 1.75;
  white-space: pre-line;
  color: #505f57;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}
.plain {
  margin-top: 18rpx;
  color: #324639;
}
.topic-status {
  gap: 12rpx;
  margin-top: 16rpx;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
  background: #f2f8f3;
}
.conclusion-cut {
  flex: 1;
  min-width: 0;
  font-size: 25rpx;
  color: #365348;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.post-bottom {
  gap: 48rpx;
  margin-top: 14rpx;
}
.action {
  gap: 10rpx;
  font-size: 25rpx;
  color: #78837d;
  padding: 9rpx 12rpx 9rpx 0;
}
.liked {
  color: #ce4250;
}
@media screen and (min-width: 860px) {
  .post {
    padding: 23px 26px 15px;
  }
  .post:hover {
    opacity: 1;
    background: #fefefd;
  }
  .body {
    font-size: 15px;
  }
  .subject {
    font-size: 18px;
    margin-top: 14px;
  }
  .topic-status {
    gap: 8px;
    margin-top: 11px;
    padding: 8px 11px;
    border-radius: 10px;
  }
  .conclusion-cut {
    font-size: 13px;
  }
}
</style>
