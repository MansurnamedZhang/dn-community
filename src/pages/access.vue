<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { onHide, onLoad, onReady, onShow, onUnload } from '@dcloudio/uni-app'
import Gate from '@/components/Gate.vue'
import DnIcon from '@/components/Icon.vue'
import PolicyConsent from '@/components/PolicyConsent.vue'
import {
  hasPriorLogin,
  identityRequest,
  isWeixinClient,
  parseAccessQuery,
  pendingClaim,
  pendingShare,
  type IdentityReply,
} from '@/lib/identity'
import { isShared, phase, state } from '@/lib/store'
import { parseTarget, sharePath, type ShareTarget } from '@/lib/shareTarget'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const entry = ref<ReturnType<typeof parseAccessQuery>>()
const shareTarget = ref<ShareTarget>()
const shareReturn = computed(() => (shareTarget.value ? sharePath(shareTarget.value) : ''))
const shareFailed = ref(false)
let returning = false
const ready = ref(false)
const pairing = computed(() => entry.value?.kind === 'pair')
const member = computed(() => (phase.value === 'ready' && state.me.active ? state.me.id : ''))
const recovering = ref(false)
const busy = ref(false)
const error = ref('')
const kinds = ['常驻', '日常办公', '短期体验', '特邀嘉宾']
const emptyForm = () => ({ name: '', kind: '', bio: '', tags: '', agreed: false, bindWechat: false })
const form = reactive(emptyForm())
watch(form, () => {
  error.value = ''
})
const tags = computed(() => [
  ...new Set(
    form.tags
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
])
const info = ref<IdentityReply>()
const outcomes = {
  approved: ['已确认登录请求', '请回到电脑查看结果。若电脑已退出或撤回同意，请刷新二维码后重新扫码。'],
  refused: ['已拒绝登录', '本次请求已取消，电脑无法再用这个二维码登录。'],
  denied: ['申请未通过', '请联系现场工作人员核实入驻信息。'],
  expired: ['申请已过期', '请重新扫描现场入驻码。'],
  invalid: ['二维码无法使用', '请扫描现场入驻码或电脑登录页上的最新二维码。'],
}
const step = ref<
  'loading' | 'form' | 'pair' | 'processing' | 'pending' | 'joined' | 'failed' | keyof typeof outcomes
>('loading')
const outcome = computed(() =>
  step.value in outcomes ? outcomes[step.value as keyof typeof outcomes] : undefined,
)
let claim = ''
let checkingSince = 0
const slow = ref(false)
let visible = true
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined

onLoad((query) => {
  entry.value = parseAccessQuery(query)
  const target = parseTarget(query?.shareKind, query?.shareId)
  if (entry.value?.kind === 'join') shareTarget.value = target
})
onReady(() => {
  ready.value = true
})
onHide(() => {
  visible = false
  clearTimeout(timer)
})
onShow(() => {
  visible = true
  resume()
})
onUnload(dispose)

function dispose() {
  visible = false
  generation++
  clearTimeout(timer)
}
function home() {
  dispose()
  uni.reLaunch({ url: '/pages/index' })
}
function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

// A different tab can log in and out before its snapshot reaches this page.
// Clear the guest draft at the session transition, even when sync fails.
watch(
  phase,
  (next, previous) => {
    if (previous === 'login') {
      Object.assign(form, emptyForm())
      recovering.value = false
      checkingSince = 0
      slow.value = false
    }
    if ((previous === 'login' && next === 'init') || previous === 'ready') {
      shareTarget.value = undefined
      shareFailed.value = false
    }
  },
  { flush: 'sync' },
)

watch([ready, phase, member], () => {
  if (!ready.value) return
  clearTimeout(timer)
  // venueJoin and venuePoll install the session before their promise resolves.
  if (entry.value?.kind === 'join' && member.value) return returnToShare()
  generation++
  busy.value = false
  error.value = ''
  info.value = undefined
  step.value = 'loading'
  resume()
})

function returnToShare() {
  if (!visible || !ready.value || !shareReturn.value || returning) return
  returning = true
  shareFailed.value = false
  // Resolve the target through the share page, including its fresh membership
  // and content checks. Never take a destination URL from the query string.
  uni.redirectTo({
    url: shareReturn.value,
    fail() {
      returning = false
      shareFailed.value = true
    },
  })
}
function resume() {
  if (!ready.value || !visible) return
  if (member.value && shareReturn.value) return returnToShare()
  if (busy.value) return
  if (!entry.value || !isShared.value) {
    step.value = 'invalid'
    return
  }
  if (pairing.value ? !member.value : phase.value !== 'login') return
  if (step.value === 'loading') {
    claim = pairing.value ? '' : pendingClaim(entry.value.ticket)
    if (claim) {
      shareTarget.value = pendingShare(claim, shareTarget.value) ?? shareTarget.value
      step.value = 'pending'
    } else return void request(pairing.value ? 'pairInspect' : 'venueInspect', { ticket: entry.value.ticket })
  }
  if (step.value === 'pending' || step.value === 'processing') void request('venuePoll', { claim })
  else if (step.value === 'pair' || step.value === 'form') checkExpiry()
}

function checkExpiry() {
  clearTimeout(timer)
  // The venue timer only governs the admission form. Existing members
  // authenticate with a separate code whose expiry is checked by the server.
  if (step.value === 'form' && recovering.value) return false
  const left = Number(info.value?.expiresAt) - Date.now()
  if (!(left > 0)) {
    step.value = 'invalid'
    return false
  }
  if (visible) timer = setTimeout(checkExpiry, Math.min(left, 2_000_000_000))
  return true
}
function recoverAccount() {
  if (busy.value || step.value !== 'form') return
  clearTimeout(timer)
  recovering.value = true
}
function returnToForm() {
  recovering.value = false
  checkExpiry()
}

async function request(op: string, fields: Record<string, unknown>) {
  if (busy.value || !visible) return
  const version = generation
  const current = () => generation === version
  busy.value = true
  error.value = ''
  clearTimeout(timer)
  try {
    const data = await identityRequest(
      op,
      fields,
      current,
      op === 'venueJoin' ? shareTarget.value : undefined,
      op === 'venueJoin' && form.bindWechat,
      op === 'venueJoin' && form.agreed,
    )
    if (!current()) return
    if (op === 'pairDecision') {
      if (data.status !== 'approved' && data.status !== 'denied') throw new Error('请重新核对登录状态')
      step.value = data.status === 'approved' ? 'approved' : 'refused'
    } else if (op === 'pairInspect') {
      info.value = data
      step.value =
        data.status === 'pending' && data.device && /^\d{4}$/.test(data.pin || '') ? 'pair' : 'invalid'
    } else if (op === 'venueInspect') {
      info.value = data
      claim = data.claim || ''
      recovering.value = hasPriorLogin()
      step.value = claim && (data.mode === 'dynamic' || data.mode === 'review') ? 'form' : 'invalid'
    } else if (
      data.status === 'joined' ||
      data.status === 'processing' ||
      data.status === 'pending' ||
      data.status === 'denied' ||
      data.status === 'expired'
    ) {
      step.value = data.status
      if (data.status === 'processing') {
        if (!checkingSince) checkingSince = Date.now()
        slow.value = Date.now() - checkingSince >= 45000
      }
    } else throw new Error('暂时无法确认入驻进度')
  } catch (reason) {
    if (!current()) return
    error.value = reason instanceof Error ? reason.message : '请检查网络后重试'
    if (step.value === 'loading') step.value = 'failed'
  } finally {
    if (current()) {
      busy.value = false
      if ((step.value === 'pending' || step.value === 'processing') && visible && !member.value)
        timer = setTimeout(resume, step.value === 'processing' ? (slow.value ? 15000 : 2000) : 5000)
      if (step.value === 'pair' || step.value === 'form') checkExpiry()
    }
  }
}

function submit() {
  if (busy.value || recovering.value || step.value !== 'form' || phase.value !== 'login' || !checkExpiry())
    return
  const name = form.name.trim()
  const bio = form.bio.trim()
  if (!name || [...name].length > 24) return (error.value = '请填写 1 至 24 个字的昵称')
  if (!form.kind) return (error.value = '请选择你的入驻类型')
  if ([...bio].length > 160) return (error.value = '自我介绍最多 160 个字')
  if (tags.value.length > 6 || tags.value.some((tag) => [...tag].length > 12))
    return (error.value = '最多添加 6 个兴趣标签，每个不超过 12 个字')
  if (!form.agreed) return (error.value = '请先阅读并勾选同意《用户协议》和《隐私政策》，再提交入驻资料。')
  void request('venueJoin', { claim, name, kind: form.kind, bio, tags: tags.value })
}
function decide(approve: boolean) {
  if (busy.value || step.value !== 'pair' || !member.value || !checkExpiry()) return
  void request('pairDecision', { ticket: entry.value?.ticket, approve })
}
function retry() {
  step.value = 'loading'
  resume()
}
function reviewForm() {
  if (busy.value || step.value !== 'processing' || !slow.value || info.value?.claim !== claim) return
  clearTimeout(timer)
  checkingSince = 0
  slow.value = false
  error.value = ''
  if (checkExpiry()) step.value = 'form'
}
</script>

<template>
  <view class="page access-page">
    <view class="between brand">
      <view class="row access-brand">
        <image class="brand-img" src="/static/art/mark.png" />
        <view>
          营里见
          <view class="hint">杭州创营 OPC 社区</view>
        </view>
      </view>
      <text class="tag">{{ pairing ? '电脑登录' : '现场入驻' }}</text>
    </view>
    <view class="panel card">
      <image class="lake" mode="aspectFill" src="/static/art/lake.png" />
      <view class="content">
        <template v-if="!ready || phase === 'init'">
          <view class="empty" role="status">正在核对身份…</view>
        </template>
        <template v-else-if="!entry || !isShared">
          <view class="title">二维码无法使用</view>
          <view class="copy">请使用杭州创营 OPC 社区最新的入驻码或登录码。</view>
        </template>
        <Gate v-else-if="phase === 'offline' || (phase === 'ready' && !member)" embedded />
        <template v-else-if="!member && (pairing || (step === 'form' && recovering))">
          <view class="title">{{ pairing ? '登录后核对电脑' : '回到原来的账号' }}</view>
          <view class="copy">
            {{
              pairing
                ? '登录后还需你亲自确认，电脑才会获得访问权限。'
                : '已经加入过创营？直接登录，保留原有的资料与动态。'
            }}
          </view>
          <Gate embedded />
          <button
            v-if="!pairing"
            role="button"
            tabindex="0"
            class="secondary access-back"
            @keydown="press"
            @tap="returnToForm"
          >
            返回填写入驻资料
          </button>
        </template>
        <view v-else-if="member && shareReturn" class="share-return" role="status">
          <view class="title">{{ shareFailed ? '暂时无法打开分享' : '正在打开分享…' }}</view>
          <button
            v-if="shareFailed"
            role="button"
            tabindex="0"
            class="primary"
            @keydown="press"
            @tap="returnToShare"
          >
            重新打开分享
          </button>
        </view>
        <view v-else-if="member && !pairing" class="venue-joined" role="status">
          <DnIcon name="circle-check" color="green" :size="68" />
          <view class="title">{{ step === 'joined' ? '入驻成功' : '你已是创营成员' }}</view>
          <view class="copy">{{ state.me.name }}，欢迎来到杭州创营 OPC 社区！</view>
          <view v-if="isWeixinClient" class="note">
            在「我的」里确认微信绑定状态，绑定后换设备也能找回账号。
          </view>
          <view v-else class="note">
            现在可以直接使用网页版。以后要用小程序，在网页「我的 →
            在另一台设备登录」生成登录码，在小程序点「已有账号」登录，再到「我的」绑定微信。
          </view>
        </view>
        <view v-else-if="step === 'loading'" class="empty" role="status">正在核验二维码…</view>
        <view v-else-if="step === 'form'" class="venue-form" @keydown="press">
          <view class="title">{{ info?.label || '加入杭州创营 OPC 社区' }}</view>
          <view class="copy">
            {{
              info?.mode === 'review'
                ? '提交资料后，由工作人员审核入驻申请。'
                : '填写资料即可加入，和身边的伙伴打个招呼。'
            }}
          </view>
          <button
            role="button"
            tabindex="0"
            class="row access-recover"
            :disabled="busy"
            @tap="recoverAccount"
          >
            <DnIcon name="user-round" color="green" :size="32" />
            {{ isWeixinClient ? '已有账号？先用微信登录原账号' : '已有账号？直接登录，无需重复入驻' }}
            <DnIcon name="chevron-right" color="green" :size="28" />
          </button>
          <view class="label">昵称</view>
          <input
            v-model="form.name"
            class="field venue-name"
            aria-label="昵称"
            :maxlength="24"
            :disabled="busy"
            placeholder="大家怎么称呼你？"
          />
          <view class="label">
            入驻类型
            <text class="hint">供管理员核对</text>
          </view>
          <view class="kinds" role="group" aria-label="入驻类型">
            <button
              v-for="kind in kinds"
              :key="kind"
              class="venue-kind"
              :class="{ chosen: form.kind === kind }"
              :aria-pressed="form.kind === kind"
              role="button"
              tabindex="0"
              :disabled="busy"
              @tap="form.kind = kind"
            >
              {{ kind }}
            </button>
          </view>
          <view class="label">
            自我介绍
            <text class="hint">选填 · {{ form.bio.length }}/160</text>
          </view>
          <textarea
            v-model="form.bio"
            class="field venue-bio"
            aria-label="自我介绍"
            :maxlength="160"
            :disabled="busy"
            placeholder="最近在做什么？想认识怎样的伙伴？"
          />
          <view class="label">
            兴趣标签
            <text class="hint">选填 · {{ tags.length }}/6</text>
          </view>
          <input
            v-model="form.tags"
            class="field venue-tags"
            aria-label="兴趣标签"
            :maxlength="180"
            :disabled="busy"
            placeholder="用逗号分隔，如摄影，独立开发"
            @confirm="submit"
          />
          <button
            v-if="isWeixinClient && info?.wechatEnabled"
            class="policy-wechat"
            role="checkbox"
            tabindex="0"
            :aria-checked="form.bindWechat"
            :disabled="busy"
            @tap="form.bindWechat = !form.bindWechat"
          >
            <text class="check" :class="{ chosen: form.bindWechat }">{{ form.bindWechat ? '✓' : '' }}</text>
            同时绑定当前微信，用于自动登录和找回账号（选填，可在「我的」解绑）
          </button>
          <PolicyConsent
            join
            :checked="form.agreed"
            :busy="busy"
            @toggle="!busy && (form.agreed = !form.agreed)"
          />
          <view v-if="error" class="access-error" role="alert">{{ error }}</view>
          <button role="button" tabindex="0" class="primary venue-submit" :disabled="busy" @tap="submit">
            {{ busy ? '正在提交…' : info?.mode === 'review' ? '提交入驻申请' : '加入杭州创营 OPC 社区' }}
          </button>
        </view>
        <view v-else-if="step === 'processing'" class="venue-processing" role="status">
          <view class="title">正在确认提交结果</view>
          <view class="copy">
            {{
              slow
                ? '网络响应较慢。进度已保存在本机，可返回首页，稍后点「查看入驻申请」继续。'
                : '请稍等，系统会自动查询，无需重复提交。'
            }}
          </view>
          <view v-if="error" class="access-error">{{ error }}，稍后自动重试。</view>
          <button v-if="slow && info?.claim" class="secondary" :disabled="busy" @tap="reviewForm">
            返回检查资料
          </button>
        </view>
        <view v-else-if="step === 'pending'" class="venue-pending" role="status">
          <DnIcon name="clock-3" color="green" :size="68" />
          <view class="title">申请已提交，等待审核</view>
          <view class="copy">
            {{ shareReturn ? '审核通过后会自动打开原分享。' : '审核通过后本页会自动登录。' }}
            离开后请用同一设备打开社区，点「查看入驻申请」继续。无需重复提交。
          </view>
          <view v-if="error" class="access-error">{{ error }}，稍后自动重试。</view>
        </view>
        <view v-else-if="step === 'pair'" class="pair" @keydown="press">
          <view class="title">确认是你的电脑</view>
          <view class="copy">请核对电脑上显示的设备和 4 位数字。</view>
          <view class="note">
            <view class="pair-pin">{{ info?.pin }}</view>
            <view>设备　{{ info?.device }}</view>
            <view>账号　{{ state.me.name }}</view>
          </view>
          <view class="caution">仅确认你本人发起的登录。若数字不符，或有人发来二维码让你扫码，请拒绝。</view>
          <view v-if="error" class="access-error" role="alert">{{ error }}</view>
          <button
            role="button"
            tabindex="0"
            class="primary pair-approve"
            :disabled="busy"
            @tap="decide(true)"
          >
            确认登录这台电脑
          </button>
          <button
            role="button"
            tabindex="0"
            class="secondary pair-deny"
            :disabled="busy"
            @tap="decide(false)"
          >
            拒绝登录
          </button>
        </view>
        <view v-else-if="step === 'failed'" role="alert">
          <view class="title">暂时无法核验二维码</view>
          <view class="access-error">{{ error }}</view>
          <button class="secondary" role="button" tabindex="0" @keydown="press" @tap="retry">重新核验</button>
        </view>
        <view v-else-if="outcome" class="access-result" role="status">
          <view class="title">{{ outcome[0] }}</view>
          <view class="copy">{{ outcome[1] }}</view>
        </view>
        <button
          v-if="!member && shareReturn && (outcome || step === 'failed')"
          role="button"
          tabindex="0"
          class="primary access-share"
          @keydown="press"
          @tap="returnToShare"
        >
          {{ shareFailed ? '重新打开分享' : '返回分享' }}
        </button>
        <button
          v-if="
            outcome ||
            (member && !pairing && (!shareReturn || shareFailed)) ||
            step === 'failed' ||
            (!member && (step === 'pending' || step === 'processing'))
          "
          role="button"
          tabindex="0"
          class="access-home"
          :class="member ? 'primary' : 'secondary'"
          @keydown="press"
          @tap="home"
        >
          返回社区首页
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.access-page {
  max-width: 500px;
  overflow-wrap: anywhere;
}
.brand {
  font-size: 34rpx;
  font-weight: 700;
  margin-bottom: 28rpx;
}
.brand-img {
  margin-right: 16rpx;
}
.access-brand .hint {
  font-weight: 400;
}
.policy-wechat {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
  color: #405e51;
  font-size: 13px;
  min-height: 44px;
  text-align: left;
}
.check {
  flex: none;
  width: 18px;
  height: 18px;
  line-height: 16px;
  text-align: center;
  border: 1px solid #648273;
  border-radius: 5px;
}
.card {
  padding: 0;
  overflow: hidden;
  border-radius: 32rpx;
  box-shadow: 0 8rpx 36rpx #1f4f3610;
}
.lake {
  display: block;
  width: 100%;
  height: 166rpx;
}
.content {
  padding: 36rpx;
}
.empty {
  color: #405e51;
}
.primary,
.secondary,
.venue-kind,
.access-recover {
  min-height: 44px;
}
.primary,
.secondary {
  border-radius: 20rpx;
}
.copy,
.caution,
.access-error {
  font-size: 27rpx;
  line-height: 1.65;
  margin: 14rpx 0 26rpx;
  color: #405e51;
}
.access-recover,
.note {
  color: #155c43;
  font-size: 26rpx;
  border-radius: 18rpx;
  padding: 22rpx;
  background: #eff6f1;
  line-height: 1.7;
}
.access-recover {
  justify-content: space-between;
  gap: 10rpx;
  text-align: left;
  padding: 18rpx;
  font-weight: 600;
}
.label {
  font-weight: 600;
  margin: 28rpx 0 12rpx;
}
.label .hint {
  font-weight: 400;
  color: #496356;
  margin-left: 16rpx;
}
.field {
  font-size: 16px;
  border: 1px solid #c9d8cf;
  min-height: 46px;
}
.venue-bio {
  height: 150rpx;
}
.kinds {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14rpx;
}
.venue-kind {
  border: 1px solid #c9d8cf;
  display: flex;
  justify-content: center;
  align-items: center;
  line-height: 78rpx;
  border-radius: 16rpx;
}
.chosen {
  background: #eaf6ee;
  color: #126b50;
  border-color: #167450;
  font-weight: 600;
}
.primary,
.secondary,
.caution,
.access-error,
.venue-joined .title,
.venue-pending .title {
  margin-top: 24rpx;
}
.caution {
  color: #865414;
}
.access-error {
  color: #952f24;
  padding: 16rpx 20rpx;
  background: #fff2ef;
  border-radius: 14rpx;
}
.pair-pin {
  font-size: 76rpx;
  letter-spacing: 18rpx;
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;
  padding-left: 18rpx;
  border-bottom: 1px solid #d5e7dc;
  margin-bottom: 20rpx;
}
/* #ifdef H5 */
.access-page .field:focus-within {
  border-color: #167450;
  background: #fff;
  box-shadow: 0 0 0 3px #16745018;
}
.access-page [role='button']:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 2px;
}
@media screen and (max-width: 360px) {
  .access-page {
    padding: 14px 12px calc(24px + env(safe-area-inset-bottom));
  }
  .content {
    padding: 16px;
  }
  .copy,
  .access-recover,
  .note,
  .hint,
  .venue-kind,
  .access-error {
    font-size: 14px;
  }
}
/* #endif */
</style>
