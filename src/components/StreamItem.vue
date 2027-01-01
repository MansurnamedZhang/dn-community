<template>
  <view class="post tap" :class="{ moment: item.kind === 'note' }" @tap="detail(item.id)">
    <view class="between post-top">
      <view
        class="row author"
        role="button"
        tabindex="0"
        @tap.stop="person(item.authorId)"
        @keydown.enter.space.prevent="person(item.authorId)"
      >
        <Avatar :user="author" :size="68" />
        <view class="author-info">
          <view class="name cut"><MemberName :user="author" /></view>
          <view class="time">
            {{ timeAgo(item.createdAt) }}{{ item.kind === 'note' ? ' · 动态' : ''
            }}{{ item.editedAt ? ' · 已编辑' : '' }}
          </view>
        </view>
      </view>
      <view
        class="row label"
        role="button"
        tabindex="0"
        @tap.stop="emit('filter', item.category)"
        @keydown.enter.space.prevent="emit('filter', item.category)"
      >
        <text class="hash">#</text>
        {{ item.category }}
      </view>
    </view>
    <TopicBadges v-if="preview" :topic="preview" />
    <view v-if="item.title" class="subject">{{ item.title }}</view>
    <NoteText v-if="item.kind === 'note' && item.body" :text="item.body" />
    <view v-else-if="item.body" class="body">{{ item.body }}</view>
    <TopicLatest v-if="preview?.note" :note="preview.note" :summary="preview.summary" />
    <PhotoGallery v-if="item.images.length" :urls="item.images" />
    <PostVideo v-if="item.video" :entry-id="item.id" :path="item.video" />
    <view class="row post-bottom">
      <view
        class="row action"
        role="button"
        tabindex="0"
        :aria-label="'查看详情，' + count + ' 条评论'"
        @keydown.enter.space.prevent="detail(item.id)"
      >
        <DnIcon name="message-circle" color="muted" :size="32" />
        {{ count || '评论' }}
      </view>
      <view
        class="row action"
        role="button"
        tabindex="0"
        :aria-label="'点赞，' + item.likes.length + ' 人已赞'"
        :aria-pressed="liked"
        :class="{ liked }"
        @tap.stop="toggleLike"
        @keydown.enter.space.prevent="toggleLike"
      >
        <DnIcon name="heart" :color="liked ? 'red' : 'muted'" :size="32" />
        {{ item.likes.length || '点赞' }}
      </view>
      <ShareTrigger :item="item" />
      <!-- #ifdef H5 -->
      <button
        v-if="!item.hidden"
        class="row save"
        role="button"
        tabindex="0"
        :aria-label="isSaved(item.id) ? '取消收藏' : '收藏到本机'"
        :aria-pressed="isSaved(item.id)"
        @tap.stop="toggleSaved(item.id)"
        @keydown.enter.space.prevent="toggleSaved(item.id)"
      >
        <WebIcon :name="isSaved(item.id) ? 'bookmark-check' : 'bookmark'" :size="19" />
      </button>
      <!-- #endif -->
    </view>
  </view>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Entry } from '@/lib/model'
import { act, detail, state, timeAgo, member, person } from '@/lib/store'
import ShareTrigger from '@/components/ShareTrigger.vue'
import MemberName from '@/components/MemberName.vue'
import PhotoGallery from './PhotoGallery.vue'
import PostVideo from './PostVideo.vue'
import TopicBadges from './TopicBadges.vue'
import NoteText from '@/components/NoteText.vue'
import TopicLatest from './TopicLatest.vue'
import { topicPreview } from './useTopicFeed'
import Avatar from './Avatar.vue'
import DnIcon from './Icon.vue'
// #ifdef H5
import WebIcon from './web/WebIcon.vue'
import { isSaved, toggleSaved } from '@/lib/webSaved'
// #endif
const props = defineProps<{ item: Entry; count: number }>()
const emit = defineEmits<{ filter: [category: string] }>()
const author = computed(() => member(props.item.authorId))
const preview = computed(() => topicPreview(props.item))
const liked = computed(() => props.item.likes.includes(state.me.id))
const busy = ref(false)
async function toggleLike() {
  if (busy.value) return
  busy.value = true
  try {
    await act('like', { entryId: props.item.id })
  } finally {
    busy.value = false
  }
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
.post-top {
  gap: 12rpx;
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
  color: #64766d;
  font-size: max(12px, 22rpx);
}
.label {
  color: #347457;
  padding: 5rpx 16rpx;
  border-radius: 28rpx;
  font-size: max(12px, 23rpx);
  background: #eff6f1;
  gap: 6rpx;
  flex-shrink: 0;
}
.hash {
  font-weight: 700;
}
.subject {
  font-size: max(16px, 32rpx);
  line-height: 1.6;
  font-weight: 650;
  margin: 20rpx 0 8rpx;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.body {
  font-size: max(14px, 28rpx);
  line-height: 1.75;
  white-space: pre-line;
  color: #505f57;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}
.moment .subject {
  color: #365c4d;
  font-size: 15px;
  margin-bottom: -5px;
}
.post-bottom {
  gap: 36rpx;
  flex-wrap: wrap;
  row-gap: 4px;
  margin-top: 14rpx;
}
.action {
  gap: 10rpx;
  min-height: 38px;
  font-size: max(13px, 25rpx);
  color: #576d61;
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
}
/* #ifdef H5 */
.dn-mobile .post {
  padding: 16px clamp(12px, 3.7vw, 20px) 5px;
  background: transparent;
  border-color: #e9edea;
}
.dn-mobile .post:last-child {
  border-bottom: 0;
}
.dn-mobile .post-top {
  gap: 8px;
}
.dn-mobile .author {
  gap: 10px;
  min-height: 44px;
}
.dn-mobile .author :deep(.picture) {
  width: 40px !important;
  height: 40px !important;
}
.dn-mobile .name {
  font-size: 15px;
  font-weight: 600;
  color: #192d26;
}
.dn-mobile .time {
  font-size: 12px;
  line-height: 1.5;
  color: #697b71;
}
.dn-mobile .label {
  font-size: 12px;
  color: #36745c;
  background: #edf5ef;
  border-radius: 7px;
  line-height: 26px;
  padding: 0 9px;
  gap: 4px;
}
.dn-mobile .subject {
  margin: 12px 0 0;
  font-size: 18px;
  font-weight: 680;
  line-height: 1.5;
  color: #172b24;
}
.dn-mobile .body,
.dn-mobile .post :deep(.note-text) {
  margin-top: 7px;
  font-size: 15px;
  line-height: 1.75;
  color: #354c41;
}
.dn-mobile .post :deep(.gallery) {
  gap: 6px;
  margin-top: 12px;
}
.dn-mobile .post :deep(.photo) {
  border-radius: 11px;
}
.dn-mobile .post-bottom {
  gap: clamp(8px, 4vw, 24px);
  margin-top: 5px;
}
.dn-mobile .action,
.dn-mobile .post :deep(.share-trigger),
.dn-mobile .save {
  min-width: 44px;
  min-height: 44px;
  gap: 6px;
  font-size: 13px;
  color: #5c7067;
  padding: 0;
}
.dn-mobile .post-bottom :deep(.glyph) {
  width: 18px !important;
  height: 18px !important;
}
.dn-mobile .liked {
  color: #d05549;
}
.dn-mobile .save {
  margin: 0 -8px 0 auto;
  justify-content: center;
}
.dn-mobile .save[aria-pressed='true'] {
  color: #126b50;
}
/* #endif */
</style>
