<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Entry, EventRequest } from '@/lib/model'
import { advancedSignup, attendeeCount, eventRange } from '@/lib/events'
import { priceLabel } from '@/lib/money'
import { confirm, eventTime, member, now, person, refresh, state, toast } from '@/lib/store'
import MemberName from '@/components/MemberName.vue'
// #ifdef H5
import { protectPageDraft } from '@/lib/pageRecovery'
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ entry: Entry; busy: boolean }>()
const emit = defineEmits<{ submit: [type: string, params: Record<string, unknown>, success?: string] }>()
const rules = computed(() => props.entry.program!.rules)
const owner = computed(() => state.me.active && state.me.id === props.entry.authorId)
const count = computed(() => attendeeCount(props.entry))
const needed = computed(() => Math.max(0, rules.value.minimum - count.value))
const advanced = computed(() => advancedSignup(props.entry))
const mine = computed(() => props.entry.admission?.mine)
const hasMeetingPoint = computed(() => props.entry.program?.blocks?.some((block) => block.type === 'place'))
const joined = computed(() => props.entry.attendees.includes(state.me.id) || mine.value?.status === 'joined')
const closed = computed(
  () =>
    props.entry.cancelled ||
    props.entry.hidden ||
    now.value >= (props.entry.deadline || props.entry.startsAt!),
)
const early = computed(() => now.value < (rules.value.opensAt || 0))
const inviteOnly = computed(
  () => rules.value.mode === 'invite' && !owner.value && !props.entry.admission?.invited,
)
const reviewMode = computed(() => rules.value.mode === 'review' && !owner.value)
const fee = computed(() => props.entry.feeFen || 0)
const paymentOpen = computed(
  () =>
    fee.value &&
    props.entry.payments?.some((item) => item.memberId === state.me.id && item.status !== 'refunded'),
)
const offered = computed(() => mine.value?.status === 'offered' && (mine.value.expiresAt || 0) > now.value)
const expiredOffer = computed(() => mine.value?.status === 'offered' && !offered.value)
watch(expiredOffer, (expired) => {
  if (expired) void refresh(true)
})
const hostForm = ref(false)
const activeRequest = computed(
  () => mine.value?.status === 'pending' || mine.value?.status === 'waiting' || offered.value,
)
const applying = computed(
  () =>
    advanced.value &&
    state.me.active &&
    !closed.value &&
    !early.value &&
    !inviteOnly.value &&
    !joined.value &&
    !expiredOffer.value &&
    !activeRequest.value &&
    !paymentOpen.value,
)

const role = ref('')
const answers = ref<string[][]>([])
// #ifdef H5
// Only the local application is editable. The host can collapse it without discarding answers.
protectPageDraft(() => applying.value && (!!role.value || answers.value.some((items) => items.some(Boolean))))
// #endif
const expanded = ref(false)
const answerId = ref('')
const limit = ref(8)
watch(
  () =>
    JSON.stringify([
      state.me.id,
      props.entry.id,
      rules.value.questions,
      rules.value.roles.map((r) => r.name),
      mine.value?.id,
    ]),
  () => {
    answers.value = rules.value.questions.map(() => [])
    role.value = ''
    expanded.value = false
    hostForm.value = false
    answerId.value = ''
    limit.value = 8
  },
  { immediate: true },
)

const conflicts = computed(() => {
  const event = props.entry
  if (closed.value || joined.value || !state.me.active) return []
  return state.entries.filter(
    (other) =>
      other.kind === 'event' &&
      other.id !== event.id &&
      !other.cancelled &&
      !other.hidden &&
      (other.authorId === state.me.id || other.attendees.includes(state.me.id)) &&
      other.startsAt! < event.program!.endsAt &&
      (other.program ? other.program.endsAt > event.startsAt! : other.startsAt! >= event.startsAt!),
  )
})
const roles = computed(() =>
  rules.value.roles.map((item, i) => {
    const stats = props.entry.admission?.roleCounts[i]
    const joined = stats?.joined || 0
    const offered = stats?.offered || 0
    return { ...item, joined, offered, waiting: stats?.waiting || 0, full: joined + offered >= item.capacity }
  }),
)
const atCapacity = computed(
  () => count.value + (props.entry.admission?.offered || 0) >= props.entry.capacity!,
)
function noSeat(name?: string) {
  return atCapacity.value || !!roles.value.find((item) => item.name === name)?.full
}
const full = computed(() => noSeat(role.value))
const showForm = computed(() => applying.value && (!full.value || rules.value.waitlist))
const label = computed(() => {
  if (reviewMode.value) return full.value ? '提交候补申请' : '提交报名申请'
  return full.value ? '加入候补' : '立即报名'
})
const statuses = {
  pending: '待审核',
  waiting: '候补中',
  offered: '待确认',
  joined: '已报名',
  rejected: '未通过',
  expired: '已过期',
}
const reviewable = (request: EventRequest) => request.status === 'pending' && !request.needsReconfirm
const records = computed(() =>
  owner.value
    ? [...(props.entry.admission?.requests || [])].sort(
        (a, b) => Number(reviewable(b)) - Number(reviewable(a)) || a.createdAt - b.createdAt,
      )
    : [],
)
const pending = computed(() => records.value.filter(reviewable).length)
const visible = computed(() => (expanded.value ? records.value.slice(0, limit.value) : []))
const confirming = ref(false)
const disabled = computed(() => props.busy || confirming.value)

function onKey(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

function select(index: number, option: string) {
  const values = answers.value[index]
  if (values.includes(option)) answers.value[index] = values.filter((value) => value !== option)
  else
    answers.value[index] = rules.value.questions[index].type === 'multiple' ? [...values, option] : [option]
}

function answer(index: number, event: Event) {
  answers.value[index] = [(event as CustomEvent<{ value: string }>).detail.value]
}

async function submit(
  type: string,
  fields: Record<string, unknown>,
  success: string,
  title?: string,
  message?: string,
) {
  if (disabled.value || !state.me.active) return
  // Confirm exactly the terms, account and version shown when the member tapped.
  const id = state.me.id
  const params = { entryId: props.entry.id, version: props.entry.eventVersion ?? 0, ...fields }
  confirming.value = true
  try {
    if (title && !(await confirm(title, message))) return
    if (!state.me.active || id !== state.me.id || props.busy || props.entry.id !== params.entryId) return
    if ((props.entry.eventVersion ?? 0) !== params.version) return toast('活动已更新，请重新确认')
    emit('submit', type, params, success)
  } finally {
    confirming.value = false
  }
}

function register(type: 'applyEvent' | 'confirmSeat', fields: Record<string, unknown>, success: string) {
  if (!fee.value) return submit(type, fields, success)
  const price = priceLabel(fee.value)
  return submit(
    type,
    { ...fields, agreeFeeFen: fee.value },
    success,
    (type === 'confirmSeat' ? '确认候补名额' : label.value) + ' · ' + price,
    '我同意每人支付 ' + price + '。报名成功后再按收款说明转账或线下付款，由发起人确认，平台不会扣款。',
  )
}

function apply(waitlist: boolean) {
  if (!showForm.value || waitlist !== full.value) return
  if (roles.value.length && !role.value) return toast('请选择报名角色')
  const values = answers.value.map((items, i) =>
    rules.value.questions[i].type === 'text'
      ? items.map((item) => item.trim()).filter(Boolean)
      : items.slice(),
  )
  const missing = rules.value.questions.findIndex((q, i) => q.required && !values[i].length)
  if (missing >= 0) return toast('请完成第 ' + (missing + 1) + ' 题')
  return register(
    'applyEvent',
    { waitlist, answers: values, ...(role.value ? { role: role.value } : {}) },
    reviewMode.value ? '已提交，等待审核' : waitlist ? '已加入候补' : '报名成功',
  )
}

function confirmSeat() {
  if (!offered.value || mine.value?.needsReconfirm || closed.value || paymentOpen.value) return
  return register('confirmSeat', { requestId: mine.value!.id }, '报名成功')
}

function reconfirm() {
  if (!mine.value?.needsReconfirm || !activeRequest.value || closed.value) return
  const pending = mine.value.status === 'pending'
  const terms = fee.value ? '费用仍为每人 ' + priceLabel(fee.value) + '，平台不会扣款。' : ''
  const next = pending
    ? mine.value.waitIntent
      ? '确认后继续等待审核，通过后进入候补。'
      : '确认后继续等待审核。'
    : '确认后继续候补，收到留位通知后还需确认名额。'
  return submit(
    'reconfirmEvent',
    { requestId: mine.value.id },
    pending ? '已确认，等待审核' : '已确认，恢复候补',
    '确认新安排？',
    eventRange(props.entry) + ' · ' + props.entry.location + '。' + terms + next,
  )
}

function withdraw() {
  if (!activeRequest.value || !mine.value) return
  const pending = mine.value.status === 'pending'
  return submit(
    'withdrawEvent',
    { requestId: mine.value.id },
    pending ? '已撤回申请' : '已退出候补',
    pending ? '撤回报名申请？' : '退出候补？',
    pending ? '重新申请需要再次审核。' : '退出后不再保留排队顺序或确认名额。',
  )
}

function review(request: EventRequest, approve: boolean) {
  if (!owner.value || !reviewable(request) || closed.value) return
  return submit(
    'reviewEvent',
    { requestId: request.id, approve },
    approve ? '已通过审核' : '已拒绝申请',
    approve ? undefined : '拒绝申请？',
    '确认不通过 ' + member(request.memberId).name + ' 的报名申请？',
  )
}
</script>

<template>
  <view class="event-enrollment" @keydown="onKey">
    <view v-if="rules.minimum > 1 && !entry.cancelled" class="formation">
      <view class="line">
        <text class="strong">{{ needed ? '还差 ' + needed + ' 人成团' : '已成团' }}</text>
        <text class="sub">{{ count }} 人报名 · 至少 {{ rules.minimum }} 人</text>
      </view>
      <view class="track">
        <view class="fill" :style="{ width: Math.min(100, (count * 100) / rules.minimum) + '%' }" />
      </view>
      <view v-if="needed && closed && !entry.hidden" class="notice">
        {{ owner ? '截止未成团，请决定是否继续并通知参与者。' : '未达到成团人数，请留意发起人的通知。' }}
      </view>
    </view>
    <view v-if="conflicts.length" class="notice event-conflict" role="alert">
      时间冲突 · 与「{{ conflicts[0].title }}」{{
        conflicts.length > 1 ? '等 ' + conflicts.length + ' 场活动' : ''
      }}时间重叠
    </view>
    <button
      v-if="advanced && owner && applying"
      role="button"
      tabindex="0"
      class="own-registration"
      :aria-expanded="hostForm"
      @tap="hostForm = !hostForm"
    >
      {{ hostForm ? '收起个人报名' : '我也要参加' }}
    </button>
    <view
      v-if="advanced && state.me.active && !entry.cancelled && (!owner || !applying || hostForm)"
      class="signup"
    >
      <view class="line">
        <text class="strong">
          {{ rules.mode === 'review' ? '审核报名' : rules.mode === 'invite' ? '邀请报名' : '活动报名' }}
        </text>
        <text v-if="rules.waitlist" class="sub">
          {{ entry.admission?.waiting || 0 }} 人候补 · {{ entry.admission?.offered || 0 }} 人待确认
        </text>
      </view>
      <view v-if="roles.length && !expiredOffer" class="role-list">
        <button
          v-for="item in roles"
          :key="item.name"
          class="signup-role"
          :class="{
            picked: (applying ? role : mine?.role) === item.name,
            unavailable: item.full && !rules.waitlist,
            selectable: applying && (!item.full || rules.waitlist),
          }"
          role="button"
          :tabindex="applying ? 0 : -1"
          :disabled="!applying || (item.full && !rules.waitlist)"
          :aria-pressed="role === item.name"
          @tap="role = item.name"
        >
          <view class="line">
            <text class="strong">{{ item.name }}</text>
            <text>{{ item.joined }} / {{ item.capacity }}</text>
          </view>
          <view class="sub">
            {{
              item.full
                ? rules.waitlist
                  ? '可候补'
                  : '已满员'
                : '余 ' + (item.capacity - item.joined - item.offered) + ' 席'
            }}{{ item.offered ? ' · ' + item.offered + ' 人待确认' : ''
            }}{{ item.waiting ? ' · ' + item.waiting + ' 人候补' : '' }}
          </view>
        </button>
      </view>
      <view v-if="joined" class="state-label">已报名{{ mine?.role ? ' · ' + mine.role : '' }}</view>
      <button v-else-if="expiredOffer" class="refresh-offer" @tap="refresh()">留位已到期，刷新名额</button>
      <view v-else-if="activeRequest && mine" class="my-request">
        <view class="state-label">
          {{ mine.needsReconfirm ? '待确认新安排' : statuses[mine.status]
          }}{{ mine.role ? ' · ' + mine.role : ''
          }}{{ mine.position ? ' · 第 ' + mine.position + ' 位' : '' }}
        </view>
        <view v-if="closed" class="sub">{{ entry.hidden ? '活动已下架' : '报名已截止' }}</view>
        <view v-else-if="mine.needsReconfirm" class="reconfirm-panel">
          <view class="strong">{{ eventRange(entry) }}</view>
          <view>{{ entry.location }}</view>
          <view v-if="hasMeetingPoint" class="sub">请同时核对上方的集合点说明。</view>
          <view class="sub">
            {{
              mine.status === 'pending' ? '确认后继续等待审核。' : '确认前暂停递补，确认后按原顺序继续候补。'
            }}
            请在 {{ eventTime(entry.deadline || 0) }} 前确认。
          </view>
          <button
            class="primary reconfirm-event"
            role="button"
            tabindex="0"
            :disabled="disabled"
            @tap="reconfirm"
          >
            确认新安排{{ fee ? ' · ' + priceLabel(fee) : '' }}
          </button>
        </view>
        <template v-else>
          <view v-if="mine.status === 'pending'" class="sub">
            审核通过前不占名额。{{ rules.waitlist ? '通过时若已满员，将进入候补。' : '' }}
          </view>
          <view v-if="mine.status === 'waiting'" class="sub">
            有空位时会通知你，请在 15 分钟内且在报名截止前确认。
          </view>
          <view v-if="offered" class="notice">
            已为你保留名额，请在 {{ eventTime(mine.expiresAt || 0) }} 前确认。
          </view>
          <button
            v-if="offered && !paymentOpen"
            class="primary confirm-seat"
            role="button"
            tabindex="0"
            :disabled="disabled"
            @tap="confirmSeat"
          >
            确认候补名额{{ fee ? ' · ' + priceLabel(fee) : '' }}
          </button>
        </template>
        <button class="withdraw-event" role="button" tabindex="0" :disabled="disabled" @tap="withdraw">
          {{ mine.status === 'pending' ? '撤回申请' : '退出候补' }}
        </button>
      </view>
      <view v-else-if="closed" class="sub">{{ entry.hidden ? '活动已下架' : '报名已截止' }}</view>
      <view v-else-if="inviteOnly" class="sub">本场仅限受邀成员报名</view>
      <view v-else-if="early" class="state-label">{{ eventTime(rules.opensAt || 0) }} 开放报名</view>
      <view v-else-if="paymentOpen" class="sub">请先联系发起人处理上一笔款项。</view>
      <view v-else-if="showForm" class="signup-form">
        <view
          v-if="
            mine && (mine.status === 'rejected' || mine.status === 'expired' || mine.status === 'offered')
          "
          class="notice"
        >
          {{ mine.status === 'rejected' ? '上次申请未通过' : '上次申请已过期' }}，可重新报名。
        </view>
        <view v-if="rules.mode === 'invite'" class="sub">
          {{ owner ? '你是本场发起人，可直接报名。' : '你已受邀，可直接报名。' }}
        </view>
        <view v-if="reviewMode" class="sub">
          通过审核后才占名额。{{ rules.waitlist ? '审核通过时若满员，将加入候补。' : '' }}
        </view>
        <view v-if="rules.questions.length" class="sub">答卷仅你和发起人可见</view>
        <view v-for="(q, i) in rules.questions" :key="i" class="answer-row">
          <view class="strong">
            {{ i + 1 }}. {{ q.label }}
            <text class="sub">
              {{ q.type === 'multiple' ? '多选' : q.type === 'single' ? '单选' : '简答' }} ·
              {{ q.required ? '必填' : '选填' }}
            </text>
          </view>
          <textarea
            v-if="q.type === 'text'"
            class="signup-answer"
            :maxlength="300"
            :value="answers[i]?.[0] || ''"
            :aria-label="q.label"
            placeholder="请输入，最多 300 字"
            @input="answer(i, $event)"
          />
          <view v-else class="options">
            <button
              v-for="opt in q.options"
              :key="opt"
              class="signup-option"
              role="button"
              tabindex="0"
              :class="{ picked: answers[i]?.includes(opt) }"
              :aria-pressed="answers[i]?.includes(opt)"
              @tap="select(i, opt)"
            >
              {{ opt }}
            </button>
          </view>
        </view>
        <view v-if="full" class="notice">
          名额已满，候补不占名额。收到通知后须在 15 分钟内且在报名截止前确认。
        </view>
        <button
          v-if="full"
          class="primary apply-event"
          role="button"
          tabindex="0"
          :disabled="disabled"
          @tap="apply(true)"
        >
          {{ label }}{{ fee ? ' · ' + priceLabel(fee) : '' }}
        </button>
        <button
          v-else
          class="primary apply-event"
          role="button"
          tabindex="0"
          :disabled="disabled"
          @tap="apply(false)"
        >
          {{ label }}{{ fee ? ' · ' + priceLabel(fee) : '' }}
        </button>
      </view>
      <view v-else class="sub">当前名额已满</view>
    </view>

    <view v-if="owner && records.length" class="requests">
      <button
        class="line toggle-requests"
        role="button"
        tabindex="0"
        :aria-expanded="expanded"
        @tap="expanded = !expanded"
      >
        <text>报名管理 · {{ records.length }} 条</text>
        <text>{{ pending ? pending + ' 待审核 · ' : '' }}{{ expanded ? '收起' : '展开' }}</text>
      </button>
      <view v-for="record in visible" :key="record.id" class="record">
        <view class="line">
          <button class="request-member" role="button" tabindex="0" @tap="person(record.memberId)">
            <MemberName :user="member(record.memberId)" />
          </button>
          <text class="state-label">
            {{ record.needsReconfirm ? '待本人确认' : statuses[record.status] }}
          </text>
        </view>
        <view class="line">
          <text class="sub">
            {{ record.role ? record.role + ' · ' : '' }}{{ eventTime(record.createdAt)
            }}{{ record.position ? ' · 第 ' + record.position + ' 位' : '' }}
          </text>
          <button
            v-if="record.answers.length"
            class="toggle-answers"
            role="button"
            tabindex="0"
            :aria-expanded="answerId === record.id"
            @tap="answerId = answerId === record.id ? '' : record.id"
          >
            {{ answerId === record.id ? '收起答卷' : '查看答卷' }}
          </button>
        </view>
        <view v-if="answerId === record.id && record.answers.length" class="response">
          <view v-for="(q, i) in rules.questions" :key="i" class="response-line">
            <view class="sub">{{ i + 1 }}. {{ q.label }}</view>
            <text user-select>{{ record.answers[i]?.join('、') || '未填写' }}</text>
          </view>
        </view>
        <view v-if="record.needsReconfirm && !closed" class="sub">
          {{ record.status === 'pending' ? '本人确认新安排后可审核。' : '本人确认新安排后恢复候补。' }}
        </view>
        <view
          v-if="
            record.status === 'pending' &&
            !record.needsReconfirm &&
            !closed &&
            noSeat(record.role) &&
            !rules.waitlist
          "
          class="sub"
        >
          名额已满，请先增加名额或开启候补。
        </view>
        <view v-if="record.status === 'pending' && !record.needsReconfirm && !closed" class="line review">
          <button
            class="secondary review-reject"
            role="button"
            tabindex="0"
            :disabled="disabled"
            @tap="review(record, false)"
          >
            拒绝
          </button>
          <button
            class="primary review-approve"
            role="button"
            tabindex="0"
            :disabled="disabled || (noSeat(record.role) && !rules.waitlist)"
            @tap="review(record, true)"
          >
            {{ (record.waitIntent || noSeat(record.role)) && rules.waitlist ? '通过并候补' : '通过审核' }}
          </button>
        </view>
      </view>
      <button
        v-if="expanded && records.length > limit"
        class="more"
        role="button"
        tabindex="0"
        @tap="limit += 8"
      >
        查看更多申请
      </button>
    </view>
  </view>
</template>

<style scoped>
.event-enrollment {
  font-size: 14px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.own-registration {
  width: 100%;
  margin-top: 14px;
  background: #e8f4ed;
  color: #116946;
  font-size: 14px;
  padding: 11px;
  font-weight: 600;
  border-radius: 10px;
}
.line,
.options {
  display: flex;
  gap: 8px;
  align-items: center;
}
.line {
  justify-content: space-between;
}
.strong,
.toggle-requests,
.request-member,
.state-label {
  font-weight: 600;
}
.sub,
.notice,
.toggle-answers {
  font-size: 13px;
}
.sub {
  color: #607368;
  margin: 4px 0;
}
.notice {
  background: #fff4e6;
  color: #914610;
  border-radius: 9px;
  margin-top: 10px;
  padding: 9px 12px;
}
.reconfirm-panel {
  margin-top: 8px;
  padding: 12px;
  border-radius: 12px;
  background: #edf7f0;
  color: #17583f;
}
.reconfirm-panel .sub {
  color: #446553;
}
.reconfirm-event {
  margin-top: 8px;
}
.formation,
.signup,
.requests,
.record {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid #e6ede8;
}
.track,
.fill {
  height: 6px;
  border-radius: 6px;
  background: #edf2ef;
  margin: 5px 0;
}
.fill {
  background: #198456;
}
.role-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 8px 0;
}
.signup-role,
.signup-option,
.signup-answer,
.response {
  background: #f5f7f5;
  border-radius: 10px;
  padding: 9px 12px;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  border: 1px solid transparent;
  max-width: 100%;
}
.role-list .signup-role {
  width: 100%;
  min-width: 0;
  opacity: 1;
}
.signup-role .line {
  flex-wrap: wrap;
  gap: 2px;
}
.signup-role .sub {
  margin: 2px 0 0;
}
.unavailable,
.withdraw-event {
  color: #607368;
}
.picked {
  background: #e6f4eb;
  color: #116344;
  border-color: #76b595;
}
.answer-row,
.my-request,
.signup-form,
.review,
.apply-event,
.confirm-seat {
  margin-top: 12px;
}
.signup-answer {
  margin-top: 6px;
  width: 100%;
  font-size: 14px;
  height: 84px;
}
.options {
  flex-wrap: wrap;
  margin-top: 6px;
}
.toggle-requests,
.toggle-answers,
.state-label,
.request-member,
.more {
  color: #126b50;
}
.request-member {
  min-width: 0;
  text-align: left;
}
.toggle-answers,
.request-member {
  min-height: 36px;
}
.toggle-answers,
.state-label {
  flex: none;
}
.response {
  white-space: pre-wrap;
}
.response-line {
  margin-bottom: 6px;
}
.toggle-requests,
.refresh-offer,
.withdraw-event,
.more,
.primary,
.secondary {
  width: 100%;
  min-height: 44px;
  font-size: 14px;
  padding: 0;
}
.primary,
.secondary {
  border-radius: 10px;
}
.review-approve,
.review-reject {
  flex: 1;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .selectable:hover,
  .signup-option:hover {
    border-color: #76b595;
  }
  .toggle-answers:hover,
  .withdraw-event:hover,
  .request-member:hover {
    text-decoration: underline;
  }
}
/* #endif */
</style>
