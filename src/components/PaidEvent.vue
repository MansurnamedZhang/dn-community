<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Entry, EventPayment } from '@/lib/model'
import { advancedSignup } from '@/lib/events'
import { paymentLabels as labels, priceLabel } from '@/lib/money'
import { confirm, eventTime, member, now, person, state, toast } from '@/lib/store'
import MemberName from '@/components/MemberName.vue'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ entry: Entry; canJoin: boolean; started: boolean; busy: boolean }>()
const emit = defineEmits<{ payment: [type: string, params: Record<string, unknown>, success: string] }>()
const owner = computed(() => props.entry.authorId === state.me.id)
const joined = computed(() => props.entry.attendees.includes(state.me.id))
const note = computed(() => (owner.value || joined.value ? props.entry.payNote : ''))
const price = computed(() => priceLabel(props.entry.feeFen || 0))
const payments = computed(() => props.entry.payments || [])
const mine = computed(
  () =>
    payments.value
      .filter((item) => item.memberId === state.me.id)
      .sort((a, b) => b.createdAt - a.createdAt)[0],
)
const canRegister = computed(
  () => !props.entry.hidden && props.canJoin && (!mine.value || mine.value.status === 'refunded'),
)
const refundUntil = computed(() => mine.value?.refundUntil ?? props.entry.startsAt ?? 0)
const refundOpen = computed(() => now.value < refundUntil.value)

const expanded = ref(false)
const priority = { refund_requested: 0, reported_exit: 1, reported: 1, pending: 2, paid: 3, refunded: 4 }
const records = computed(() =>
  owner.value && expanded.value
    ? [...payments.value].sort((a, b) => priority[a.status] - priority[b.status] || b.updatedAt - a.updatedAt)
    : [],
)
const summary = computed(() => {
  const count = (status: EventPayment['status']) => payments.value.filter((p) => p.status === status).length
  return `待核实 ${count('reported') + count('reported_exit')} · 待退款 ${count('refund_requested')} · 已收款 ${count('paid')}`
})

function copyNote() {
  if (note.value) uni.setClipboardData({ data: note.value, fail: () => toast('请长按收款说明手动复制') })
}

function onKeydown(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

const confirming = ref(false)
const disabled = computed(() => props.busy || confirming.value)
async function submit(
  type: string,
  params: Record<string, unknown>,
  title: string,
  message: string,
  success: string,
) {
  if (disabled.value) return
  confirming.value = true
  try {
    if (await confirm(title, message)) emit('payment', type, params, success)
  } finally {
    confirming.value = false
  }
}

function join() {
  if (!canRegister.value) return
  return submit(
    'join',
    { entryId: props.entry.id, version: props.entry.eventVersion ?? 0, agreeFeeFen: props.entry.feeFen },
    `确认报名 · ${price.value}`,
    `每人应付 ${price.value}。报名即保留名额，请按收款说明转账或线下付款，由发起人确认。平台不会扣款。`,
    '报名成功，请线下付款',
  )
}

type PaymentAction =
  | 'leave'
  | 'reportPayment'
  | 'requestRefund'
  | 'resetPayment'
  | 'confirmPayment'
  | 'confirmRefund'
function update(action: PaymentAction, payment?: EventPayment) {
  if (!payment) return
  const paymentId = payment.id
  const entryId = props.entry.id
  const closed =
    props.entry.cancelled ||
    !props.entry.attendees.includes(payment.memberId) ||
    payment.status === 'reported_exit'
  const name = member(payment.memberId).name
  const amount = price.value
  const prompts = {
    leave: [
      '确认未付款并退出？',
      props.entry.hidden
        ? '退出后立即释放名额，活动下架期间无法重新报名。如已付款，请先联系发起人核实。'
        : '退出后立即释放名额，截止后无法重新报名。如已付款，请先联系发起人核实。',
      '已退出报名',
    ],
    reportPayment: [
      '已完成转账？',
      `请确认已向发起人支付 ${amount}。提交后会提醒发起人核实到账，请勿重复付款。`,
      '已提醒发起人核实',
    ],
    requestRefund: [
      '申请退出并退款？',
      `发起人需线下退还 ${amount}，确认退款后才会释放名额。平台不会自动退款。`,
      '已申请退出，等待退款',
    ],
    resetPayment: [
      '核实未收到款项？',
      `请先与${name}核对。确认未到账后，${closed ? '将清除该笔未付款记录。' : '该笔将恢复为待付款，名额继续保留。'}`,
      closed ? '已清除未付款记录' : '已恢复为待付款',
    ],
    confirmPayment: [
      '确认收款？',
      `请核对已实际收到${name}支付的 ${amount}。${closed ? '报名已取消，确认后还需线下退款。' : '确认后将记为已收款。'}`,
      closed ? '已记账，请线下退款' : '已确认收款',
    ],
    confirmRefund: [
      '确认已线下退款？',
      `请核对已向${name}实际退还 ${amount}。确认后将释放名额，平台不会转账。`,
      '已确认退款',
    ],
  } as const
  const params = { entryId, paymentId, expectedStatus: payment.status, expectedUpdatedAt: payment.updatedAt }
  const [title, message, success] = prompts[action]
  return submit(action, params, title, message, success)
}
</script>

<template>
  <view class="paid-event" @keydown="onKeydown">
    <view class="between fee-line">
      <view>
        <text class="amount">{{ price }}</text>
        / 人
      </view>
      <text class="payment-status">{{ mine ? labels[mine.status] : '线下收款' }}</text>
    </view>
    <view v-if="entry.cancelled" class="explain">
      活动已取消，请勿付款。已转账的款项由发起人核实后线下退款。
    </view>
    <view v-else-if="!joined && mine && mine.status !== 'refunded'" class="explain">
      上次报名已取消，请联系发起人核实款项。处理完成后才能重新报名。
    </view>
    <view v-else-if="mine && mine.status === 'refund_requested'" class="explain">
      已申请退出。发起人线下退款并确认后释放名额。
    </view>
    <view v-else-if="mine && mine.status === 'reported_exit'" class="explain">
      正在退出，等待发起人核实转账并处理退款。请勿重复付款。
    </view>
    <view v-else-if="mine && mine.status === 'reported'" class="explain">
      名额已保留，等待发起人确认到账。请勿重复付款。
    </view>
    <view v-else-if="mine && mine.status === 'paid'" class="explain">
      发起人已确认收款。
      <text v-if="refundOpen">如需退出，请在北京时间 {{ eventTime(refundUntil) }} 前申请退款。</text>
      <text v-else-if="refundUntil">退款申请已于北京时间 {{ eventTime(refundUntil) }} 截止。</text>
    </view>
    <view v-else-if="joined" class="explain">名额已保留。请转账或线下付款，发起人核实后确认收款。</view>
    <view v-else-if="!entry.hidden && advancedSignup(entry)" class="explain">
      报名成功后再向发起人转账或线下付款，平台不会扣款。
    </view>
    <view v-else-if="!entry.hidden" class="explain">
      报名即保留名额，报名后向发起人转账或线下付款。平台不会扣款。
    </view>
    <view v-if="note" class="instructions">
      <view class="between">
        <text>收款说明</text>
        <button class="copy-note" role="button" tabindex="0" @tap="copyNote">复制说明</button>
      </view>
      <text class="pay-note" user-select>{{ note }}</text>
    </view>
    <button
      v-if="canRegister"
      class="primary join"
      role="button"
      tabindex="0"
      :disabled="disabled"
      @tap="join"
    >
      立即报名 · {{ price }}
    </button>
    <template v-else-if="joined && mine && !entry.cancelled">
      <template v-if="mine.status === 'pending'">
        <button
          class="primary report-payment"
          role="button"
          tabindex="0"
          :disabled="disabled"
          @tap="update('reportPayment', mine)"
        >
          我已转账
        </button>
        <button
          v-if="!started"
          class="leave-event"
          role="button"
          tabindex="0"
          :disabled="disabled"
          @tap="update('leave', mine)"
        >
          未付款，退出报名
        </button>
      </template>
      <button
        v-else-if="mine.status === 'paid' && refundOpen"
        class="secondary request-refund"
        role="button"
        tabindex="0"
        :disabled="disabled"
        @tap="update('requestRefund', mine)"
      >
        申请退出
      </button>
    </template>

    <view v-if="owner && payments.length" class="management">
      <button
        class="between toggle-payments"
        role="button"
        tabindex="0"
        :aria-expanded="expanded"
        @tap="expanded = !expanded"
      >
        <text>收退款管理 · {{ payments.length }} 笔</text>
        <text>{{ expanded ? '收起' : '展开' }}</text>
      </button>
      <view class="explain">{{ summary }}</view>
      <view v-for="record in records" :key="record.id" class="payment-row">
        <view class="between fee-line">
          <button class="row payer" role="button" tabindex="0" @tap="person(record.memberId)">
            <view class="payer-name"><MemberName :user="member(record.memberId)" /></view>
            <text v-if="record.memberId === state.me.id" class="self">（我）</text>
          </button>
          <text class="payment-status">{{ labels[record.status] }}</text>
        </view>
        <view class="explain">{{ price }} · {{ eventTime(record.updatedAt) }} 更新</view>
        <view
          v-if="
            record.status === 'reported' ||
            record.status === 'reported_exit' ||
            (record.status === 'pending' && !entry.cancelled)
          "
          class="row payment-actions"
        >
          <button
            v-if="record.status === 'reported' || record.status === 'reported_exit'"
            class="secondary reset-payment"
            role="button"
            tabindex="0"
            :disabled="disabled"
            @tap="update('resetPayment', record)"
          >
            未收到款
          </button>
          <button
            class="primary confirm-payment"
            role="button"
            tabindex="0"
            :disabled="disabled"
            @tap="update('confirmPayment', record)"
          >
            确认收款
          </button>
        </view>
        <button
          v-else-if="record.status === 'refund_requested'"
          class="primary confirm-refund"
          role="button"
          tabindex="0"
          :disabled="disabled"
          @tap="update('confirmRefund', record)"
        >
          确认已线下退款
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.paid-event,
.management,
.payment-row {
  margin-top: 1em;
  padding-top: 0.85em;
  border-top: 1px solid #e5ece7;
}
.fee-line {
  gap: 0.6em;
  flex-wrap: wrap;
  font-weight: 600;
}
.amount {
  font-size: 1.45em;
  color: #126b50;
}
.payment-status,
.copy-note,
.payer,
.toggle-payments {
  color: #126b50;
  font-weight: 600;
}
.explain,
.copy-note,
.leave-event {
  font-size: 0.92em;
}
.explain,
.leave-event {
  margin-top: 0.4em;
  color: #52665c;
  line-height: 1.6;
}
.instructions {
  margin-top: 0.8em;
  padding: 0 0.9em 0.8em;
  border-radius: 12px;
  background: #eef6f1;
}
.pay-note {
  display: block;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-all;
  user-select: text;
  -webkit-user-select: text;
}
.copy-note,
.toggle-payments,
.leave-event {
  min-height: 44px;
  line-height: 44px;
}
.toggle-payments,
.leave-event,
.primary,
.secondary {
  width: 100%;
}
.primary,
.secondary {
  margin-top: 0.8em;
  padding: 0 0.75em;
}
.payer {
  min-width: 0;
  max-width: 100%;
  text-align: left;
}
.payer-name {
  min-width: 0;
}
.self {
  flex-shrink: 0;
}
.payment-actions {
  gap: 0.6em;
}
.payment-actions .reset-payment,
.payment-actions .confirm-payment {
  flex: 1;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .paid-event {
    font-size: 14px;
  }
  .primary,
  .secondary {
    min-height: 44px;
    font-size: 15px;
    border-radius: 10px;
  }
  .leave-event:hover,
  .payer:hover,
  .toggle-payments:hover,
  .copy-note:hover {
    text-decoration: underline;
  }
}
/* #endif */
</style>
