<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'
import MemberName from '@/components/MemberName.vue'
import type { Entry } from '@/lib/model'
import { eventTime, member, openChat, person, state } from '@/lib/store'
import { isTopicOpen, topicTypeOf } from '@/lib/topics'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ entry: Entry; saved: number; busy: boolean; reporting: boolean }>()
const emit = defineEmits<{
  follow: [mode: 'result' | 'progress' | 'off']
  respond: [enabled: boolean]
  summary: [version: number, summary: string]
}>()
const type = computed(() => topicTypeOf(props.entry))
const mine = computed(() => props.entry.authorId === state.me.id)
const info = computed(() => props.entry.engagement)
const version = computed(() => props.entry.topic?.version ?? 0)
const editingVersion = ref<number>()
const draft = ref('')
const length = computed(() => Array.from(draft.value.trim()).length)
const conflict = computed(() => editingVersion.value !== undefined && editingVersion.value !== version.value)
const canSave = computed(
  () =>
    mine.value &&
    !props.busy &&
    !props.reporting &&
    !conflict.value &&
    length.value > 0 &&
    length.value <= 500 &&
    draft.value.trim() !== info.value?.summary,
)
function edit() {
  if (props.busy) return
  if (editingVersion.value === undefined) draft.value = info.value?.summary ?? ''
  editingVersion.value = version.value
}
function cancel() {
  editingVersion.value = undefined
  draft.value = ''
}
watch(() => props.saved, cancel)
function save() {
  if (editingVersion.value !== undefined && canSave.value) {
    emit('summary', editingVersion.value, draft.value.trim())
  }
}

function available(id: string) {
  return member(id).active && !state.unavailableDirectIds.includes(id)
}
const canReach = computed(() => mine.value || available(props.entry.authorId))
const feedback = computed(() => type.value === 'feedback')
const responded = computed(() => !!info.value?.responded)
const canRespond = computed(
  () => !mine.value && (responded.value || (isTopicOpen(props.entry) && canReach.value)),
)
const showPeople = ref(false)
const interested = computed(() => {
  if (!mine.value || type.value !== 'recruit') return []
  return (info.value?.interestIds ?? []).filter(available).map(member)
})
const following = computed(() => info.value?.follow)
const settings = ref(false)
const options = [
  { mode: 'result', label: '只看结果' },
  { mode: 'progress', label: '有进展就提醒' },
  { mode: 'off', label: '取消关注' },
] as const
const resultHint = computed(
  () =>
    ({
      discussion: '作者发布或修改小结时提醒',
      feedback: '反馈解决或重新处理时提醒',
      help: '采纳、解决或重开时提醒',
      recruit: '招募结束或重新开启时提醒',
    })[type.value],
)
watch(following, () => {
  settings.value = false
})
function toggleFollow() {
  if (props.busy) return
  if (following.value) settings.value = !settings.value
  else if (canReach.value) emit('follow', 'result')
}
function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
</script>

<template>
  <view class="topic-engagement" @keydown="press">
    <view v-if="type === 'discussion' && (mine || info?.summary)" class="summary-box">
      <view class="between line">
        <view class="row line">
          <text class="heading">讨论小结</text>
          <text v-if="info?.updatedAt" class="caption">{{ eventTime(info.updatedAt) }}</text>
        </view>
        <button
          v-if="mine && editingVersion === undefined"
          class="engage-action row summary-edit"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="edit"
        >
          <DnIcon name="pencil" color="green" :size="26" />
          {{ info?.summary ? '修改小结' : '补充小结' }}
        </button>
      </view>
      <text
        v-if="info?.summary && (editingVersion === undefined || conflict)"
        class="summary-copy"
        user-select
      >
        {{ info.summary }}
      </text>
      <view v-else-if="editingVersion === undefined" class="caption">整理有用的观点，也可以保留分歧。</view>
      <view v-if="editingVersion !== undefined">
        <view v-if="conflict" class="summary-conflict" role="alert">
          话题已更新，草稿已保留。请核对最新内容。
          <button
            class="engage-action summary-rebase"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="edit"
          >
            按最新版本继续
          </button>
        </view>
        <textarea
          v-if="!reporting"
          v-model="draft"
          class="field summary-note"
          aria-label="讨论小结"
          :maxlength="1000"
          :cursor-spacing="80"
          :disabled="busy || conflict"
          placeholder="写下大家的共识、分歧或下一步…"
        />
        <view class="row line summary-buttons">
          <text class="caption" :class="{ limit: length > 500 }">{{ length }} / 500</text>
          <button
            class="engage-action summary-cancel"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="cancel"
          >
            取消
          </button>
          <button
            class="engage-action primary summary-submit"
            role="button"
            tabindex="0"
            :disabled="!canSave"
            @tap="save"
          >
            发布小结
          </button>
        </view>
      </view>
    </view>

    <view v-if="feedback || type === 'recruit'" class="responses">
      <view class="between line">
        <view v-if="feedback" class="heading">{{ info?.responseCount ?? 0 }} 人遇到同样问题</view>
        <view v-else-if="mine" class="heading">{{ interested.length }} 人有兴趣</view>
        <text v-else class="heading">
          {{ responded ? '已表达意向' : isTopicOpen(entry) ? '想一起参加？' : '招募已结束' }}
        </text>
        <button
          v-if="canRespond"
          class="engage-action topic-respond"
          :class="{ responded }"
          role="button"
          tabindex="0"
          :aria-pressed="responded"
          :disabled="busy"
          @tap="emit('respond', !responded)"
        >
          {{ feedback ? (responded ? '取消回应' : '我也遇到') : responded ? '撤回意向' : '我有兴趣' }}
        </button>
        <button
          v-else-if="interested.length"
          class="engage-action interest-toggle"
          role="button"
          tabindex="0"
          :aria-expanded="showPeople"
          @tap="showPeople = !showPeople"
        >
          {{ showPeople ? '收起名单' : '查看意向名单' }}
        </button>
      </view>
      <view v-if="feedback" class="caption">
        只汇总人数，不公开名单。
        <text v-if="canRespond && !responded && !following">点「我也遇到」会同时关注结果。</text>
        <text v-if="responded && following">撤回后仍会保留关注。</text>
      </view>
      <view v-else-if="mine" class="caption">名单仅你可见，可私聊联系感兴趣的成员。</view>
      <view v-else-if="canRespond" class="caption">仅作者可见。不会自动报名或加入群聊。</view>
      <view v-else-if="isTopicOpen(entry)" class="caption">暂时无法表达意向。</view>
      <view v-if="mine && showPeople && interested.length" class="interest-list">
        <view v-for="user in interested" :key="user.id" class="between interest-row">
          <button class="engage-action row interest-person" role="button" tabindex="0" @tap="person(user.id)">
            <Avatar :user="user" :size="58" />
            <view class="cut"><MemberName :user="user" /></view>
          </button>
          <button
            class="engage-action row interest-contact"
            role="button"
            tabindex="0"
            @tap="openChat('direct', user.id)"
          >
            <DnIcon name="message-circle" color="green" :size="28" />
            私聊
          </button>
        </view>
      </view>
    </view>

    <view v-if="canReach || following" class="follow-settings">
      <view class="between line">
        <view class="row follow-info">
          <DnIcon name="bell" color="green" :size="30" />
          <text v-if="!canReach">暂时无法接收提醒</text>
          <text v-else-if="following">{{ following === 'progress' ? '有进展就提醒' : '只看结果' }}</text>
          <text v-else>关注后默认只看结果</text>
        </view>
        <button
          class="engage-action row topic-follow"
          role="button"
          tabindex="0"
          :aria-expanded="settings"
          :disabled="busy"
          @tap="toggleFollow"
        >
          {{ following ? '已关注' : '关注话题' }}
          <view v-if="following" class="caret" :class="{ up: settings }" />
        </button>
      </view>
      <view v-if="following && settings" class="preference">
        <view class="row line">
          <button
            v-for="option in options"
            :key="option.mode"
            class="engage-action follow-mode"
            :data-mode="option.mode"
            :class="{ selected: option.mode === following }"
            role="button"
            tabindex="0"
            :aria-pressed="option.mode === following"
            :disabled="busy || (!canReach && option.mode !== 'off')"
            @tap="option.mode === following ? (settings = false) : emit('follow', option.mode)"
          >
            {{ option.label }}
          </button>
        </view>
        <view v-if="canReach" class="caption">
          {{ resultHint }}。
          <text v-if="type !== 'discussion'">选择「有进展就提醒」还会收到进度说明。</text>
        </view>
        <view class="caption">{{ mine ? '作者通知和回复提醒' : '回复你的评论' }}不受关注设置影响。</view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.topic-engagement {
  color: #294439;
  font-size: clamp(13px, 26rpx, 15px);
}
.line {
  flex-wrap: wrap;
  gap: 6px 9px;
}
.engage-action {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 600;
  color: #126b50;
  gap: 5px;
}
.heading {
  font-size: clamp(14px, 28rpx, 16px);
  font-weight: 650;
}
.caption {
  color: #5b7065;
  font-size: clamp(12px, 24rpx, 13px);
  line-height: 1.7;
}
.summary-box {
  margin-top: 18px;
  padding: 10px 14px 14px;
  border-radius: 12px;
  background: #f3f8f5;
}
.summary-copy {
  display: block;
  margin-top: 6px;
  line-height: 1.75;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.summary-conflict {
  margin-top: 8px;
  color: #875b15;
}
.summary-rebase {
  text-align: left;
}
.summary-note {
  margin: 12px 0;
  padding: 10px;
  height: 125px;
  font-size: 14px;
  background: #fff;
  border: 1px solid #dbe6e0;
}
.summary-buttons .caption {
  margin-right: auto;
}
.summary-buttons .limit {
  color: #a63224;
}
.summary-cancel {
  padding: 0 6px;
}
.responses {
  margin-top: 18px;
}
.responses .caption {
  margin-top: 4px;
}
.topic-engagement .summary-submit,
.topic-engagement .topic-respond {
  background: #167450;
  color: #fff;
  padding: 0 14px;
}
.topic-engagement .topic-respond.responded {
  background: #f2f5f3;
  color: #456057;
}
.interest-toggle {
  color: #116546;
  background: #e9f5ed;
  padding: 0 13px;
}
.interest-contact {
  background: #f2f7f3;
}
.interest-list {
  margin-top: 10px;
  max-height: 260px;
  overflow-y: auto;
}
.interest-row {
  padding: 5px 0;
  gap: 12px;
  border-top: 1px solid #edf0ec;
}
.interest-row .interest-person {
  min-width: 0;
  gap: 9px;
  color: #254239;
}
.interest-contact {
  padding: 0 10px;
  flex: none;
}
.follow-settings {
  margin-top: 18px;
  padding: 10px 12px;
  background: #f7faf7;
  border: 1px solid #eaf1eb;
  border-radius: 12px;
}
.follow-info {
  color: #536b5e;
  gap: 7px;
}
.topic-follow {
  background: #e2f2e8;
  padding: 0 12px;
}
.caret {
  width: 6px;
  height: 6px;
  margin: -3px 1px 0 3px;
  border: solid currentColor;
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}
.caret.up {
  transform: rotate(225deg);
  margin-top: 3px;
}
.preference {
  padding-top: 12px;
}
.preference .line {
  margin-bottom: 8px;
  gap: 6px;
}
.preference .follow-mode {
  padding: 0 8px;
  font-size: 12px;
  flex: 1 0 auto;
  border: 1px solid #dbe6e0;
  color: #53665d;
  font-weight: 500;
}
@media (min-width: 960px) {
  .preference .follow-mode {
    flex: none;
    padding: 0 14px;
    font-size: 13px;
  }
  .engage-action {
    font-size: 14px;
  }
}
.preference .follow-mode.selected {
  color: #106446;
  background: #edf7f1;
  border-color: #27815d;
  font-weight: 600;
}
/* #ifdef H5 */
.topic-engagement button:focus-visible,
.summary-note:focus-within {
  outline: 2px solid #3e9573;
  outline-offset: 2px;
}
@media (hover: hover) {
  .topic-engagement button:not([disabled]):hover {
    filter: brightness(0.94);
    text-decoration: underline;
  }
}
/* #endif */
</style>
