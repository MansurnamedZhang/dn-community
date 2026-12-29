<template>
  <view class="post" @tap="detail(item.id)">
    <view class="between byline">
      <button v-bind="keyboardButton" class="row author" @tap.stop="person(item.authorId)">
        <Avatar :user="author" :size="68" />
        <text class="cut">{{ author.name }}</text>
      </button>
      <text class="time">{{ timeAgo(item.createdAt) }}</text>
      <button v-bind="keyboardButton" class="channel" @tap.stop="emit('filter', item.category)">
        # {{ item.category }}
      </button>
    </view>
    <TopicBadges v-if="preview" :topic="preview" />
    <button v-bind="keyboardButton" class="headline" v-if="item.title" @tap.stop="detail(item.id)">
      {{ item.title }}
    </button>
    <view class="copy" v-if="item.body">{{ item.body }}</view>
    <TopicLatest v-if="preview?.note" :note="preview.note" />
    <view v-if="showTopicRow" class="row topic-status" @tap.stop>
      <text class="conclusion-cut">结论：{{ item.conclusion?.text }}</text>
    </view>
    <PhotoGallery v-if="item.images.length" :urls="item.images" />
    <view class="row actions">
      <button
        v-bind="keyboardButton"
        class="row action"
        :class="{ active: expanded }"
        :aria-expanded="expanded"
        :aria-label="expanded ? '收起评论' : '展开评论'"
        @tap.stop="expanded = !expanded"
      >
        <WebIcon name="message-circle" :size="17" />
        {{ comments.length || '评论' }}
      </button>
      <button
        v-bind="keyboardButton"
        class="row action"
        :class="{ liked }"
        :disabled="busy"
        :aria-pressed="liked"
        :aria-label="liked ? '取消点赞' : '点赞'"
        @tap.stop="like"
      >
        <WebIcon name="heart" :size="17" />
        {{ item.likes.length || '点赞' }}
      </button>
      <button
        v-bind="keyboardButton"
        class="row action save"
        :title="isSaved(item.id) ? '取消收藏' : '收藏到本机'"
        :aria-pressed="isSaved(item.id)"
        :class="{ active: isSaved(item.id) }"
        @tap.stop="toggleSaved(item.id)"
      >
        <WebIcon :name="isSaved(item.id) ? 'bookmark-check' : 'bookmark'" :size="17" />
        {{ isSaved(item.id) ? '已收藏' : '收藏' }}
      </button>
      <ShareTrigger :item="item" />
    </view>
    <view class="inline" v-if="expanded" @tap.stop>
      <view v-for="r in comments.slice(-3)" :key="r.id" class="reply">
        <button v-bind="keyboardButton" class="reply-name" @tap="person(r.authorId)">
          {{ member(r.authorId).name }}
        </button>
        <text v-if="r.replyTo" class="in-reply">回复 {{ targetName(r.replyTo) }}</text>
        <text>{{ r.body }}</text>
      </view>
      <button v-bind="keyboardButton" v-if="comments.length" class="read-more" @tap="detail(item.id)">
        查看全部 {{ comments.length }} 条评论
        <WebIcon name="chevron-right" :size="15" />
      </button>
      <view class="row editor">
        <input
          v-model="body"
          aria-label="快速评论"
          placeholder="写下评论…"
          :maxlength="500"
          :disabled="sending"
          @confirm="send"
        />
        <button v-bind="keyboardButton" :disabled="sending || !body.trim()" @tap="send">发送</button>
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { computed, ref } from 'vue'
import { state, detail, member, person, act, timeAgo } from '@/lib/store'
import ShareTrigger from '@/components/ShareTrigger.vue'
import PhotoGallery from '../PhotoGallery.vue'
import TopicBadges from '../TopicBadges.vue'
import TopicLatest from '../TopicLatest.vue'
import { topicPreview } from '../useTopicFeed'
import type { Entry, Reply } from '@/lib/model'
import { isSaved, toggleSaved } from '@/lib/webSaved'
import { commentDrafts } from '@/lib/webReplies'
import Avatar from '../Avatar.vue'
import WebIcon from './WebIcon.vue'
const props = defineProps<{ item: Entry; comments: Reply[] }>()
const emit = defineEmits<{ filter: [name: string] }>()
const body = computed({
  get: () => commentDrafts.get(props.item.id) || '',
  set: (value: string) => {
    if (value) commentDrafts.set(props.item.id, value)
    else commentDrafts.delete(props.item.id)
  },
})
const expanded = ref(!!body.value),
  sending = ref(false),
  busy = ref(false)
const author = computed(() => member(props.item.authorId))
const preview = computed(() => topicPreview(props.item))
const liked = computed(() => props.item.likes.includes(state.me.id))
const showTopicRow = computed(() => props.item.kind === 'topic' && !!props.item.conclusion)
function targetName(id: string) {
  const target = props.comments.find((c) => c.id === id)
  return target ? member(target.authorId).name : '已删除的评论'
}
async function like() {
  if (busy.value) return
  busy.value = true
  try {
    await act('like', { entryId: props.item.id })
  } finally {
    busy.value = false
  }
}
async function send() {
  if (!body.value.trim() || sending.value) return
  sending.value = true
  try {
    const submitted = body.value
    if (
      (await act('comment', { entryId: props.item.id, body: submitted.trim() })) &&
      submitted === body.value
    )
      body.value = ''
  } finally {
    sending.value = false
  }
}
</script>
<style scoped>
.post {
  padding: 21px 26px 15px;
  border-bottom: 1px solid #e9edea;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.post:last-child {
  border-bottom: 0;
}
.post:hover {
  background: #fbfdfb;
}
.author {
  gap: 10px;
  font-weight: 600;
  font-size: 14px;
  min-width: 0;
  max-width: 50%;
  text-align: left;
}
.author:hover,
.headline:hover,
.action:hover,
.active,
.reply-name,
.read-more {
  color: #126b50;
}
.time {
  margin: 0 auto 0 12px;
  font-size: 12px;
  color: #7e8b84;
  white-space: nowrap;
}
.channel {
  font-size: 12px;
  border-radius: 7px;
  background: #edf5ef;
  color: #36745c;
  line-height: 26px;
  padding: 0 10px;
  flex: none;
}
.channel:hover {
  background: #e3f0e7;
}
.headline {
  display: block;
  text-align: left;
  font-weight: 680;
  font-size: 18px;
  line-height: 1.5;
  margin: 12px 0 0;
  color: #172b24;
  white-space: normal;
  word-break: break-word;
}
.copy {
  margin-top: 7px;
  line-height: 1.8;
  color: #52625b;
  font-size: 14px;
  white-space: pre-line;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
}
.topic-status {
  gap: 9px;
  margin-top: 11px;
  padding: 8px 12px;
  border-radius: 10px;
  background: #f2f8f3;
}
.conclusion-cut {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: #365348;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.actions {
  margin-top: 10px;
  gap: 24px;
}
.action {
  gap: 7px;
  font-size: 13px;
  color: #718179;
  height: 32px;
}
.action.active {
  color: #126b50;
}
.action.liked {
  color: #d05549;
}
.liked :deep(svg) {
  fill: #f8d2cc;
}
.save {
  margin-left: auto;
}
.inline {
  cursor: default;
  margin-top: 12px;
  padding: 16px;
  border-radius: 12px;
  background: #f5f8f6;
  font-size: 14px;
}
.reply {
  margin: 0 0 9px;
  line-height: 1.7;
}
.reply-name {
  margin-right: 6px;
  display: inline;
  font-size: 14px;
  font-weight: 600;
  vertical-align: baseline;
  line-height: inherit;
}
.in-reply {
  margin-right: 6px;
  color: #718278;
}
.read-more {
  display: flex;
  align-items: center;
  font-size: 13px;
  margin-bottom: 12px;
}
.editor {
  gap: 12px;
}
.editor input {
  flex: 1;
  color: #192d26;
  font-size: 14px;
  padding: 0 13px;
  height: 38px;
  border-radius: 8px;
  background: white;
  border: 1px solid #d8e1da;
}
.editor button {
  background: #126b50;
  color: white;
  padding: 0 18px;
  line-height: 36px;
  font-size: 14px;
  border-radius: 9px;
}
@media (max-width: 1190px) {
  .post {
    padding: 18px 19px 12px;
  }
  .headline {
    font-size: 17px;
  }
}
@media (max-width: 480px) {
  .actions {
    gap: 4px 8px;
    flex-wrap: wrap;
  }
  .action {
    gap: 4px;
  }
}
</style>
