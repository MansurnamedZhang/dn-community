<template>
  <view class="post" :class="{ moment: item.kind === 'note' }" @tap="detail(item.id)">
    <view class="between byline">
      <button v-bind="keyboardButton" class="row author" @tap.stop="person(item.authorId)">
        <Avatar :user="author" :size="68" />
        <view class="cut"><MemberName :user="author" /></view>
      </button>
      <text class="time">
        {{ timeAgo(item.createdAt) }}{{ item.kind === 'note' ? ' · 动态' : ''
        }}{{ item.editedAt ? ' · 已编辑' : '' }}
      </text>
      <button v-bind="keyboardButton" class="channel" @tap.stop="emit('filter', item.category)">
        # {{ item.category }}
      </button>
    </view>
    <TopicBadges v-if="preview" :topic="preview" />
    <button v-bind="keyboardButton" class="headline" v-if="item.title" @tap.stop="detail(item.id)">
      {{ item.title }}
    </button>
    <NoteText v-if="item.kind === 'note' && item.body" :text="item.body" />
    <view v-else-if="item.body" class="copy">{{ item.body }}</view>
    <TopicLatest v-if="preview?.note" :note="preview.note" :summary="preview.summary" />
    <PhotoGallery v-if="item.images.length" :urls="item.images" />
    <PostVideo v-if="item.video" :entry-id="item.id" :path="item.video" />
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
    <view class="inline" v-if="expanded" @tap.stop @keydown.esc="pickerOpen = false">
      <view v-for="r in recent" :key="r.id" class="reply">
        <button v-bind="keyboardButton" class="reply-name" @tap="person(r.authorId)">
          <MemberName :user="member(r.authorId)" />
        </button>
        <text v-if="r.replyTo" class="in-reply">回复 {{ targetName(r.replyTo) }}</text>
        <text v-if="r.text" :class="{ 'with-sticker': r.code }">{{ r.text }}</text>
        <StickerArt v-if="r.code" :code="r.code" size="compact" />
      </view>
      <button v-bind="keyboardButton" v-if="comments.length" class="read-more" @tap="detail(item.id)">
        查看全部 {{ comments.length }} 条评论
        <WebIcon name="chevron-right" :size="15" />
      </button>
      <template v-if="state.me.active">
        <view v-if="sticker" class="row pending-sticker">
          <StickerArt :code="code" size="pending" />
          <text>{{ sticker.label }}</text>
          <button
            v-bind="keyboardButton"
            class="remove-sticker"
            aria-label="移除表情"
            :disabled="sending"
            @tap="updateDraft(body, '')"
          >
            <WebIcon name="x" :size="16" />
          </button>
        </view>
        <view class="row quick-editor">
          <button
            v-bind="keyboardButton"
            class="comment-sticker-toggle"
            :class="{ active: pickerOpen || code }"
            aria-label="表情包"
            :aria-expanded="pickerOpen"
            :disabled="sending"
            @tap="pickerOpen = !pickerOpen"
          >
            <WebIcon name="smile" :size="23" />
          </button>
          <view class="row editor">
            <input
              v-model="body"
              aria-label="快速评论"
              :placeholder="code ? '也可以配上文字…' : '写下评论…'"
              :maxlength="1000"
              :disabled="sending"
              :focus="focusInput"
              :confirm-hold="true"
              @blur="focusInput = false"
              @keydown.enter="onEnter"
            />
            <button v-bind="keyboardButton" class="send" :disabled="!canSend" @tap="send">发送</button>
          </view>
        </view>
        <view v-if="length > 500" class="limit" role="alert">
          请删减 {{ length - 500 }} 字{{ code && length - 500 <= code.length + 1 ? '或移除表情' : '' }}
        </view>
        <StickerPicker :open="pickerOpen" :busy="sending" :selected="code" @send="selectSticker" />
      </template>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { computed, ref, watch } from 'vue'
import { state, detail, member, person, act, timeAgo } from '@/lib/store'
import ShareTrigger from '@/components/ShareTrigger.vue'
import MemberName from '@/components/MemberName.vue'
import PhotoGallery from '../PhotoGallery.vue'
import PostVideo from '../PostVideo.vue'
import TopicBadges from '../TopicBadges.vue'
import NoteText from '@/components/NoteText.vue'
import TopicLatest from '../TopicLatest.vue'
import { topicPreview } from '../useTopicFeed'
import type { Entry, Reply } from '@/lib/model'
import { isSaved, toggleSaved } from '@/lib/webSaved'
import { commentDrafts } from '@/lib/webReplies'
import { commentParts, makeComment, commentLength, readSticker } from '@/lib/stickers'
import StickerPicker from '@/room/StickerPicker.vue'
import StickerArt from '@/room/StickerArt.vue'
import Avatar from '../Avatar.vue'
import WebIcon from './WebIcon.vue'
const props = defineProps<{ item: Entry; comments: Reply[] }>()
const emit = defineEmits<{ filter: [name: string] }>()
const recent = computed(() => props.comments.slice(-3).map((r) => ({ ...r, ...commentParts(r.body) })))
const draft = computed(() => commentDrafts.get(props.item.id))
const sending = computed(() => !!draft.value?.sending)
const code = computed(() => draft.value?.code || '')
const sticker = computed(() => readSticker(code.value))
const body = computed({
  get: () => draft.value?.text || '',
  set: (text: string) => updateDraft(text, code.value),
})
const length = computed(() => commentLength(body.value, code.value))
const canSend = computed(() => state.me.active && !sending.value && length.value > 0 && length.value <= 500)
const expanded = ref(!!draft.value)
const pickerOpen = ref(false)
const focusInput = ref(false)
const busy = ref(false)
watch(
  [expanded, () => state.me.id, () => state.me.active],
  () => {
    pickerOpen.value = false
    focusInput.value = false
  },
  { flush: 'sync' },
)
const author = computed(() => member(props.item.authorId))
const preview = computed(() => topicPreview(props.item))
const liked = computed(() => props.item.likes.includes(state.me.id))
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
function updateDraft(text: string, code: string) {
  if (sending.value || !state.me.active) return
  if (text || code) commentDrafts.set(props.item.id, { text, code, sending: false })
  else commentDrafts.delete(props.item.id)
}
function selectSticker(value: string) {
  if (!state.me.active || !pickerOpen.value || sending.value || !readSticker(value)) return
  updateDraft(body.value, value)
  pickerOpen.value = false
  focusInput.value = true
}
// H5 emits confirm on keyup, which can belong to the picker that just focused this input.
function onEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  void send()
}
async function send() {
  const entryId = props.item.id
  const submitted = draft.value
  if (!submitted || !canSend.value) return
  submitted.sending = true
  pickerOpen.value = false
  try {
    const body = makeComment(submitted.text, submitted.code)
    const result = await act('comment', { entryId, body })
    if (result && commentDrafts.get(entryId) === submitted) commentDrafts.delete(entryId)
  } finally {
    submitted.sending = false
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
.moment .headline {
  font-size: 15px;
  margin-bottom: -6px;
  color: #365c4d;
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
  display: inline-block;
  max-width: calc(100% - 6px);
  font-size: 14px;
  font-weight: 600;
  vertical-align: baseline;
  line-height: inherit;
}
.in-reply {
  margin-right: 6px;
  color: #718278;
}
.with-sticker {
  margin-right: 8px;
}
.read-more {
  display: flex;
  align-items: center;
  font-size: 13px;
  margin-bottom: 12px;
}
.pending-sticker {
  width: fit-content;
  max-width: 100%;
  gap: 10px;
  margin-bottom: 10px;
  padding: 6px 10px;
  border-radius: 12px;
  background: white;
  border: 1px solid #d8e8de;
  font-size: 13px;
  color: #416455;
}
.remove-sticker,
.comment-sticker-toggle {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #537165;
}
.remove-sticker {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #f2f6f4;
}
.comment-sticker-toggle {
  width: 38px;
  height: 38px;
  border-radius: 10px;
}
.remove-sticker:hover,
.comment-sticker-toggle:hover,
.comment-sticker-toggle.active {
  color: #126b50;
  background: #e2f1e8;
}
.quick-editor,
.editor {
  gap: 8px;
}
.editor,
.editor input {
  flex: 1;
  min-width: 0;
}
.editor input {
  color: #192d26;
  font-size: 14px;
  padding: 0 13px;
  height: 38px;
  border-radius: 8px;
  background: white;
  border: 1px solid #d8e1da;
}
.editor input:focus-within {
  border-color: #55967b;
}
.send {
  flex: none;
  background: #126b50;
  color: white;
  padding: 0 18px;
  line-height: 36px;
  font-size: 14px;
  border-radius: 9px;
}
.limit {
  margin-top: 6px;
  text-align: right;
  color: #954c17;
  font-size: 12px;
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
  .inline {
    padding: 10px;
  }
  .send {
    padding: 0 12px;
  }
  .editor input {
    padding: 0 8px;
    font-size: 16px;
  }
  .actions {
    gap: 4px 8px;
    flex-wrap: wrap;
  }
  .action {
    gap: 4px;
  }
}
</style>
