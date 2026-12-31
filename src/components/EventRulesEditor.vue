<script setup lang="ts">
import { computed, ref } from 'vue'
import type { EventRules } from '@/lib/model'
import { clock, member, state, toast } from '@/lib/store'
import { eventRulesError } from '@/lib/eventRules'
// #ifdef MP-WEIXIN
import EventMomentFields from './EventMomentFields.vue'
// #endif
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{
  rules: EventRules
  capacity: number
  startsAt: number
  deadline: number
  locked: boolean
}>()
const emit = defineEmits<{ change: [rules: EventRules]; capacity: [count: number] }>()
type Question = EventRules['questions'][number]
type Role = EventRules['roles'][number]
const modes = [
  { id: 'direct', label: '直接报名' },
  { id: 'review', label: '发起人审核' },
  { id: 'invite', label: '仅限邀请' },
] as const
const kinds = [
  { id: 'text', label: '简答' },
  { id: 'single', label: '单选' },
  { id: 'multiple', label: '多选' },
] as const
const error = computed(() => eventRulesError(props.rules, props.capacity, props.deadline || props.startsAt))
function change(patch: Partial<EventRules>) {
  emit('change', { ...props.rules, ...patch })
}

function valueOfInput(event: Event) {
  return (event as CustomEvent<{ value: string }>).detail.value
}

function onKey(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

const query = ref('')
const limit = ref(12)
const selected = computed(() => props.rules.invitees || [])
const candidates = computed(() => {
  const term = query.value.trim().toLowerCase()
  return state.members.filter(
    (user) => user.active && user.id !== state.me.id && user.name.toLowerCase().includes(term),
  )
})
function toggleInvite(id: string) {
  const ids = selected.value
  if (ids.length >= 500 && !ids.includes(id)) return toast('最多邀请 500 名成员')
  change({ invitees: ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id] })
}
function setMode(mode: EventRules['mode']) {
  if (!props.locked) change({ mode, invitees: mode === 'invite' ? selected.value : [] })
}

const latest = computed(() => props.deadline || props.startsAt)
const day = (ms: number) => new Date(ms + 28800000).toISOString().slice(0, 10)
const openDay = computed(() => (props.rules.opensAt ? day(props.rules.opensAt) : ''))
const openTime = computed(() => (props.rules.opensAt ? clock(props.rules.opensAt) : ''))
function toggleTime() {
  const now = Date.now()
  const offset = latest.value ? Math.min(86400000, Math.max(60000, (latest.value - now) / 2)) : 3600000
  const target = (latest.value || now + 7200000) - offset
  const opensAt = Math.floor((props.locked ? Math.min(now, target) : target) / 60000) * 60000
  change({ opensAt: props.rules.opensAt ? undefined : opensAt })
}
function setTime(date: string, time: string) {
  const opensAt = Date.parse(date + 'T' + time + ':00+08:00')
  if (props.locked && opensAt > Date.now()) return toast('已有报名或申请，不能推迟开放')
  change({ opensAt })
}

function setRoles(roles: Role[]) {
  change({ roles })
  if (roles.length)
    emit(
      'capacity',
      roles.reduce((sum, item) => sum + item.capacity, 0),
    )
}
function addRole() {
  const roles = props.rules.roles
  if (!props.locked && roles.length < 8)
    setRoles([...roles, { name: '', capacity: roles.length ? 1 : props.capacity || 1 }])
}
function updateRole(i: number, patch?: Partial<Role>) {
  const roles = props.rules.roles.slice()
  if (patch) roles[i] = { ...roles[i], ...patch }
  else if (!props.locked) roles.splice(i, 1)
  setRoles(roles)
}

function addQuestion(type: Question['type']) {
  const questions = props.rules.questions
  if (props.locked || questions.length >= 8) return
  const next: Question = { type, label: '', required: true }
  if (type !== 'text') next.options = ['', '']
  change({ questions: [...questions, next] })
}
function updateQuestion(index: number, patch?: Partial<Question>) {
  if (props.locked) return
  const questions = props.rules.questions.slice()
  if (patch) questions[index] = { ...questions[index], ...patch }
  else questions.splice(index, 1)
  change({ questions })
}
function option(i: number, j: number, value?: string) {
  const options = props.rules.questions[i].options!.slice()
  if (value === undefined) options.splice(j, 1)
  else options[j] = value
  updateQuestion(i, { options })
}
</script>

<template>
  <view class="event-rules" @keydown="onKey">
    <view class="section-title">报名设置</view>
    <view class="r-row modes">
      <button
        v-for="mode in modes"
        :key="mode.id"
        class="chip"
        :class="['mode-' + mode.id, { chosen: rules.mode === mode.id }]"
        role="button"
        tabindex="0"
        :aria-pressed="rules.mode === mode.id"
        :disabled="locked"
        @tap="setMode(mode.id)"
      >
        {{ mode.label }}
      </button>
    </view>
    <view v-if="locked" class="tip">已有报名记录，报名方式、角色名称和问卷已锁定。可调整角色名额。</view>
    <view v-if="rules.mode === 'review'" class="tip">
      审核通过后才占用名额。{{ rules.waitlist ? '满员时，通过审核的申请将加入候补。' : '' }}
    </view>
    <view v-if="rules.mode === 'invite'" class="invitees">
      <view class="tip">在册成员均可看活动，仅受邀成员和你可报名。</view>
      <view v-if="selected.length" class="r-row wrap">
        <button
          v-for="id in selected"
          :key="id"
          class="chip chosen invited"
          role="button"
          tabindex="0"
          @tap="toggleInvite(id)"
        >
          {{ member(id).name || '已离开成员' }} ×
        </button>
      </view>
      <input v-model="query" class="r-input invite-search" :maxlength="40" placeholder="按昵称搜索受邀成员" />
      <view class="r-row wrap">
        <button
          v-for="user in candidates.slice(0, limit)"
          :key="user.id"
          class="chip invite-member"
          :class="{ chosen: selected.includes(user.id) }"
          role="button"
          tabindex="0"
          :aria-pressed="selected.includes(user.id)"
          @tap="toggleInvite(user.id)"
        >
          {{ user.name }}
        </button>
        <button v-if="candidates.length > limit" class="action" role="button" tabindex="0" @tap="limit += 12">
          更多成员
        </button>
        <text v-if="!candidates.length" class="tip">未找到其他在册成员</text>
      </view>
      <view class="tip">已选 {{ selected.length }} 人 · 名单仅你可见</view>
    </view>

    <view class="rule-pair">
      <view class="r-row space">
        <text>最低成团人数</text>
        <view class="r-row">
          <input
            class="r-input amount minimum"
            aria-label="最低成团人数"
            type="number"
            :maxlength="3"
            :value="rules.minimum || ''"
            placeholder="1"
            @input="change({ minimum: Number(valueOfInput($event)) })"
          />
          <text>人</text>
        </view>
      </view>
      <view class="r-row space">
        <text>定时开放报名</text>
        <switch class="enable-opening" color="#167450" :checked="!!rules.opensAt" @change="toggleTime" />
      </view>
    </view>
    <view v-if="rules.opensAt" class="r-row">
      <!-- #ifdef MP-WEIXIN -->
      <EventMomentFields
        label="开放报名"
        class="opening-fields"
        compact
        :day="openDay"
        :time="openTime"
        :end="latest ? day(latest) : undefined"
        @day="setTime($event, openTime)"
        @time="setTime(openDay, $event)"
      />
      <!-- #endif -->
      <!-- #ifdef H5 -->
      <picker
        class="open-day"
        mode="date"
        :value="openDay"
        :end="latest ? day(latest) : ''"
        @change="setTime($event.detail.value, openTime)"
      >
        <view class="r-input">{{ openDay }}</view>
      </picker>
      <picker class="open-time" mode="time" :value="openTime" @change="setTime(openDay, $event.detail.value)">
        <view class="r-input">{{ openTime }}</view>
      </picker>
      <!-- #endif -->
      <text class="tip">北京时间</text>
    </view>
    <view class="rule-pair">
      <view class="r-row space">
        <text>满员允许候补</text>
        <switch
          class="allow-waitlist"
          color="#167450"
          :checked="rules.waitlist"
          @change="change({ waitlist: !rules.waitlist })"
        />
      </view>
      <view class="r-row space">
        <text>仅参与者可看名单</text>
        <switch
          class="private-roster"
          color="#167450"
          :checked="rules.roster === 'participants'"
          @change="change({ roster: rules.roster === 'members' ? 'participants' : 'members' })"
        />
      </view>
    </view>
    <view v-if="rules.minimum > 1" class="tip">截止未成团时由你决定是否继续，活动不会自动取消。</view>
    <view v-if="rules.waitlist" class="tip">空位按排队顺序保留，须在 15 分钟内且在报名截止前确认。</view>
    <view class="r-row space divider">
      <text class="r-title">分角色报名{{ rules.roles.length ? ' · 共 ' + capacity + ' 人' : '' }}</text>
      <button
        v-if="!locked && rules.roles.length < 8"
        class="action add-role"
        role="button"
        tabindex="0"
        @tap="addRole"
      >
        ＋ 添加角色
      </button>
    </view>
    <view v-if="rules.roles.length" class="tip">总名额按角色人数自动合计，每人选一个角色。</view>
    <view v-for="(role, i) in rules.roles" :key="i" class="r-row">
      <input
        class="r-input role-name"
        :value="role.name"
        :disabled="locked"
        :maxlength="20"
        placeholder="角色名，如分享嘉宾"
        @input="updateRole(i, { name: valueOfInput($event) })"
      />
      <input
        class="r-input amount role-capacity"
        type="number"
        :value="role.capacity || ''"
        :maxlength="3"
        :aria-label="'角色 ' + (i + 1) + ' 名额'"
        @input="updateRole(i, { capacity: Number(valueOfInput($event)) })"
      />
      <text>人</text>
      <button
        v-if="!locked"
        class="remove"
        role="button"
        tabindex="0"
        aria-label="删除角色"
        @tap="updateRole(i)"
      >
        移除
      </button>
    </view>

    <view class="r-row space divider">
      <text class="r-title">报名问卷</text>
      <text class="tip">{{ rules.questions.length }} / 8 · 仅你可查看答卷</text>
    </view>
    <view v-for="(q, i) in rules.questions" :key="i" class="question">
      <view class="r-row space">
        <text>
          第 {{ i + 1 }} 题 · {{ q.type === 'text' ? '简答' : q.type === 'single' ? '单选' : '多选' }}
        </text>
        <view class="r-row">
          <button
            class="chip question-required"
            :class="{ chosen: q.required }"
            :disabled="locked"
            role="button"
            tabindex="0"
            :aria-pressed="q.required"
            @tap="updateQuestion(i, { required: !q.required })"
          >
            {{ q.required ? '必填' : '选填' }}
          </button>
          <button v-if="!locked" class="remove" role="button" tabindex="0" @tap="updateQuestion(i)">
            删除
          </button>
        </view>
      </view>
      <input
        class="r-input question-label"
        :value="q.label"
        :disabled="locked"
        :maxlength="80"
        placeholder="填写题目"
        @input="updateQuestion(i, { label: valueOfInput($event) })"
      />
      <view v-for="(value, j) in q.options" :key="j" class="r-row">
        <text class="tip">{{ j + 1 }}</text>
        <input
          class="r-input question-option"
          :value="value"
          :disabled="locked"
          :maxlength="40"
          placeholder="填写选项"
          @input="option(i, j, valueOfInput($event))"
        />
        <button
          v-if="!locked && q.options && q.options.length > 2"
          class="remove"
          role="button"
          tabindex="0"
          aria-label="删除选项"
          @tap="option(i, j)"
        >
          移除
        </button>
      </view>
      <button
        v-if="!locked && q.options && q.options.length < 8"
        class="action add-option"
        role="button"
        tabindex="0"
        @tap="option(i, q.options.length, '')"
      >
        ＋ 添加选项
      </button>
    </view>
    <view v-if="!locked && rules.questions.length < 8" class="r-row kinds">
      <button
        v-for="kind in kinds"
        :key="kind.id"
        class="chip"
        :class="'add-' + kind.id"
        role="button"
        tabindex="0"
        @tap="addQuestion(kind.id)"
      >
        ＋ {{ kind.label }}
      </button>
    </view>
    <view v-if="error" class="rule-error" role="alert">{{ error }}</view>
  </view>
</template>

<style scoped>
.event-rules {
  font-size: 14px;
  line-height: 1.5;
}
.r-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.wrap {
  flex-wrap: wrap;
  margin: 10px 0;
}
.space {
  justify-content: space-between;
  min-height: 44px;
}
.modes,
.rule-pair,
.kinds,
.question,
.rule-error,
.invite-search {
  margin-top: 10px;
}
.modes .chip,
.kinds .chip {
  flex: 1;
  padding: 9px 2px;
}
.chip,
.r-input {
  font-size: 14px;
  color: #29483b;
  border-radius: 9px;
  background: #f4f6f4;
  border: 1px solid transparent;
  min-width: 0;
}
.chip {
  padding: 6px 10px;
  max-width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
}
.chosen {
  background: #e6f4eb;
  color: #116344;
  border-color: #a8d7bb;
  font-weight: 600;
}
.tip,
.rule-error {
  font-size: 13px;
  color: #63766c;
  line-height: 1.6;
}
.tip {
  margin: 4px 0;
}
.rule-error,
.remove {
  color: #974522;
}
.r-input {
  width: 100%;
  height: 40px;
  padding: 8px 10px;
  line-height: 22px;
  margin: 4px 0;
}
.amount {
  flex: none;
  width: 60px;
  text-align: center;
}
.divider,
.question {
  border-top: 1px solid #e6ede8;
  padding-top: 8px;
  margin-top: 12px;
}
.r-title {
  font-weight: 600;
  font-size: 15px;
}
.action,
.remove {
  min-height: 40px;
  font-size: 14px;
  flex: none;
}
.action {
  color: #126b50;
  font-weight: 600;
}
.enable-opening,
.allow-waitlist,
.private-roster {
  transform: scale(0.82);
  transform-origin: right center;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .rule-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 24px;
  }
  .chip:hover {
    background: #e8f2eb;
  }
}
/* #endif */
</style>
