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
  type IdentityReply,
} from '@/lib/identity'
import { isShared, phase, state } from '@/lib/store'
// #ifdef MP-WEIXIN
import { confirm } from '@/lib/store'
// #endif
import type { ShareTarget } from '@/lib/shareTarget'
// #ifdef H5
import { pendingShare } from '@/lib/identity'
import { protectPageDraft } from '@/lib/pageRecovery'
import { parseTarget, sharePath } from '@/lib/shareTarget'
import { keyboardButton } from '@/lib/webLayout'
// #endif

const entry = ref<ReturnType<typeof parseAccessQuery>>()
// #ifdef H5
const shareTarget = ref<ShareTarget>()
const shareReturn = computed(() => (shareTarget.value ? sharePath(shareTarget.value) : ''))
const shareFailed = ref(false)
let returning = false
// #endif
const ready = ref(false)
const pairing = computed(() => entry.value?.kind === 'pair')
const onsite = computed(() => entry.value?.kind === 'join' && isShared.value)
const member = computed(() => (phase.value === 'ready' && state.me.active ? state.me.id : ''))
const recovering = ref(false)
// #ifdef H5
const detailsOpen = ref(false)
// #endif
const busy = ref(false)
const loginBusy = ref(false)
const error = ref('')
const kinds = [
  { name: '常驻', art: 35 },
  { name: '日常办公', art: 38 },
  { name: '短期体验', art: 39 },
  { name: '特邀嘉宾', art: 32 },
]
const emptyForm = () => ({
  name: '',
  kind: '',
  agreed: false,
  bindWechat: false,
  // #ifdef H5
  bio: '',
  tags: '',
  // #endif
})
const form = reactive(emptyForm())
watch(form, () => {
  error.value = ''
})
// #ifdef H5
const tags = computed(() => [
  ...new Set(
    form.tags
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
])
// #endif
const info = ref<IdentityReply>()
const outcomes = {
  approved: [
    '已确认登录请求',
    '请回到显示二维码的设备查看结果。若已退出或撤回同意，请刷新二维码后重新扫码。',
  ],
  refused: ['已拒绝登录', '本次请求已取消，另一台设备无法再用这个二维码登录。'],
  denied: ['申请未通过', '请联系现场工作人员核实入驻信息。'],
  expired: ['申请已过期', '请重新扫描现场入驻码。'],
  pairExpired: ['登录二维码已过期', '请在另一台设备上刷新二维码后重新扫码。'],
  invalid: ['二维码无法使用', '请扫描现场入驻码或另一台设备登录页上的最新二维码。'],
}
const step = ref<
  'loading' | 'form' | 'pair' | 'processing' | 'pending' | 'joined' | 'failed' | keyof typeof outcomes
>('loading')
const choosing = computed(() => phase.value === 'login' && !pairing.value && step.value === 'form')
// #ifdef H5
// Collapsed details, account login and a slow submission can all hide the editable draft.
protectPageDraft(() => (choosing.value || step.value === 'processing') && Object.values(form).some(Boolean))
// #endif
const needsReview = computed(() => info.value?.mode === 'review')
const outcome = computed(() =>
  step.value in outcomes ? outcomes[step.value as keyof typeof outcomes] : undefined,
)
const showMemberHome = computed(() => {
  // #ifdef H5
  if (shareReturn.value && !shareFailed.value) return false
  // #endif
  return member.value && !pairing.value
})
let claim = ''
let checkingSince = 0
const slow = ref(false)
let visible = true
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined

onLoad((query) => {
  entry.value = parseAccessQuery(query)
  // #ifdef H5
  const target = parseTarget(query?.shareKind, query?.shareId)
  if (entry.value?.kind === 'join') shareTarget.value = target
  // #endif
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
      loginBusy.value = false
      // #ifdef H5
      detailsOpen.value = false
      // #endif
      checkingSince = 0
      slow.value = false
    }
    // #ifdef H5
    if ((previous === 'login' && next === 'init') || previous === 'ready') {
      shareTarget.value = undefined
      shareFailed.value = false
    }
    // #endif
  },
  { flush: 'sync' },
)

watch([ready, phase, member], () => {
  if (!ready.value) return
  clearTimeout(timer)
  // venueJoin and venuePoll install the session before their promise resolves.
  if (entry.value?.kind === 'join' && member.value) {
    // #ifdef H5
    returnToShare()
    // #endif
    return
  }
  generation++
  busy.value = false
  error.value = ''
  info.value = undefined
  step.value = 'loading'
  resume()
})

// #ifdef H5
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
// #endif
function resume() {
  if (!ready.value || !visible) return
  // #ifdef H5
  if (member.value && shareReturn.value) return returnToShare()
  // #endif
  if (busy.value) return
  if (!entry.value || !isShared.value) {
    step.value = 'invalid'
    return
  }
  if (pairing.value ? !member.value : phase.value !== 'login') return
  if (step.value === 'loading') {
    claim = pairing.value ? '' : pendingClaim(entry.value.ticket)
    if (claim) {
      // #ifdef H5
      shareTarget.value = pendingShare(claim, shareTarget.value) ?? shareTarget.value
      // #endif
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
    step.value = pairing.value ? 'pairExpired' : 'invalid'
    return false
  }
  if (visible) timer = setTimeout(checkExpiry, Math.min(left, 2_000_000_000))
  return true
}
function recoverAccount() {
  if (busy.value || loginBusy.value || !choosing.value || recovering.value) return
  clearTimeout(timer)
  recovering.value = true
}
function returnToForm() {
  if (busy.value || loginBusy.value || !choosing.value || !recovering.value) return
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
    let destination: ShareTarget | undefined
    // #ifdef H5
    if (op === 'venueJoin') destination = shareTarget.value
    // #endif
    const data = await identityRequest(
      op,
      fields,
      current,
      destination,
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
      // A paper QR is an application entry, even on a device previously used by a member.
      recovering.value = data.mode === 'dynamic' && hasPriorLogin()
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
  if (!name || [...name].length > 24) return (error.value = '请填写 1 至 24 个字的昵称')
  if (!form.kind) return (error.value = '请选择你的入驻类型')
  const fields = { claim, name, kind: form.kind }
  // #ifdef H5
  const bio = form.bio.trim()
  if ([...bio].length > 160) {
    detailsOpen.value = true
    return (error.value = '自我介绍最多 160 个字')
  }
  if (tags.value.length > 6 || tags.value.some((tag) => [...tag].length > 12)) {
    detailsOpen.value = true
    return (error.value = '最多添加 6 个兴趣标签，每个不超过 12 个字')
  }
  Object.assign(fields, { bio, tags: tags.value })
  // #endif
  if (!form.agreed) return (error.value = '请先阅读并勾选同意《用户协议》和《隐私政策》，再提交入驻资料。')
  void request('venueJoin', fields)
}
async function decide(approve: boolean) {
  if (busy.value || step.value !== 'pair' || !member.value || !checkExpiry()) return
  // #ifdef MP-WEIXIN
  if (approve) {
    const version = generation
    const owner = member.value
    busy.value = true
    const accepted = await confirm(
      '设备和数字都一致？',
      '请确认是你本人在「' + info.value?.device + '」发起登录，且网页显示的数字为 ' + info.value?.pin + '。',
    )
    if (version !== generation) return
    busy.value = false
    if (!accepted || !visible || owner !== member.value || step.value !== 'pair' || !checkExpiry()) return
  }
  // #endif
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
  <view class="page access-page" :class="{ onsite }">
    <view v-if="!onsite" class="between brand">
      <view class="row access-brand">
        <image class="brand-img" src="/static/art/mark.png" />
        <view>
          营里见
          <view class="hint">杭州创营 OPC 社区</view>
        </view>
      </view>
      <text class="tag">{{ pairing ? '扫码登录' : '现场入驻' }}</text>
    </view>
    <view class="panel card" :class="{ enrolling: choosing }">
      <view v-if="onsite" class="venue-banner">
        <image class="venue-art" mode="aspectFill" src="/static/posters/tea.jpg" aria-hidden="true" />
        <!-- #ifdef H5 -->
        <view class="row venue-brand">
          <image class="brand-img" src="/static/art/mark.png" aria-hidden="true" />
          营里见
        </view>
        <!-- #endif -->
        <view class="venue-caption">
          <view class="venue-welcome">杭州创营 OPC 社区</view>
          <view v-if="info?.label && !member" class="row venue-place">
            <view class="place-icon"><DnIcon name="map-pin" color="white" :size="28" /></view>
            <text>{{ info.label }}</text>
          </view>
        </view>
      </view>
      <image v-else class="lake" mode="aspectFill" src="/static/art/lake.png" />
      <view class="content">
        <view
          v-if="choosing"
          class="between venue-modes"
          role="group"
          aria-label="选择入驻或登录"
          @keydown="press"
        >
          <button
            role="button"
            tabindex="0"
            class="row access-back"
            :class="{ selected: !recovering }"
            :aria-pressed="!recovering"
            :disabled="busy || loginBusy"
            @tap="returnToForm"
          >
            填写入驻资料
            <DnIcon v-if="recovering" name="chevron-right" color="green" :size="28" />
          </button>
          <button
            role="button"
            tabindex="0"
            class="row access-recover"
            :class="{ selected: recovering }"
            :aria-pressed="recovering"
            :disabled="busy || loginBusy"
            @tap="recoverAccount"
          >
            已有账号登录
            <DnIcon v-if="!recovering" name="chevron-right" color="green" :size="28" />
          </button>
        </view>
        <template v-if="!ready || phase === 'init'">
          <view class="empty" role="status">正在核对身份…</view>
        </template>
        <template v-else-if="!entry || !isShared">
          <view class="title">二维码无法使用</view>
          <view class="copy">请使用杭州创营 OPC 社区最新的入驻码或登录码。</view>
        </template>
        <Gate
          v-else-if="phase === 'offline' || phase === 'confirm' || (phase === 'ready' && !member)"
          embedded
        />
        <template v-else-if="!member && (pairing || (step === 'form' && recovering))">
          <view v-if="pairing" class="title">登录后核对另一台设备</view>
          <view class="copy">
            <!-- #ifdef H5 -->
            {{
              pairing
                ? '请先登录原账号，再核对设备和 4 位数字。只有你确认后，另一台设备才能登录。'
                : '登录原账号，保留已有的资料、报名和消息。'
            }}
            <!-- #endif -->
            <!-- #ifdef MP-WEIXIN -->
            {{
              pairing
                ? '登录后还要核对设备和 4 位数字。只有你确认后，另一台设备才能登录。'
                : '请登录原账号，无需重复入驻。'
            }}
            <!-- #endif -->
          </view>
          <Gate embedded @login-busy="loginBusy = $event" />
        </template>
        <!-- #ifdef H5 -->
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
        <!-- #endif -->
        <view v-else-if="member && !pairing" class="venue-joined" role="status">
          <DnIcon name="circle-check" color="green" :size="68" />
          <view class="title">{{ step === 'joined' ? '入驻成功' : '你已是创营成员' }}</view>
          <view class="copy">{{ state.me.name }}，欢迎来到杭州创营 OPC 社区！</view>
          <!-- #ifdef MP-WEIXIN -->
          <view class="note">
            返回首页生成登录码，在网页「已有账号 → 12
            位登录码」中输入。你也可以在「账号与隐私」里绑定微信，方便换机后登录。
          </view>
          <!-- #endif -->
          <!-- #ifdef H5 -->
          <view class="note">
            建议在「我的 → 账号与安全」设置登录名和密码，妥善保存备用恢复码，方便换机登录或找回账号。
          </view>
          <!-- #endif -->
        </view>
        <view v-else-if="step === 'loading'" class="empty" role="status">正在核验二维码…</view>
        <view v-else-if="step === 'form'" class="venue-form" @keydown="press">
          <view class="venue-guide">
            {{ needsReview ? '无需邀请码，提交后由管理员审核。' : '无需邀请码，提交资料即可加入社区。' }}
          </view>
          <view class="label">昵称</view>
          <view class="nickname">
            <input
              v-model="form.name"
              class="field venue-name"
              aria-label="昵称"
              :maxlength="24"
              :disabled="busy"
              placeholder="大家怎么称呼你？"
            />
            <view class="row nickname-icon" aria-hidden="true">
              <DnIcon name="user-round" color="muted" :size="36" />
            </view>
          </view>
          <view class="label">入驻类型</view>
          <view class="kinds" role="group" aria-label="入驻类型">
            <button
              v-for="kind in kinds"
              :key="kind.name"
              class="venue-kind"
              :class="{ chosen: form.kind === kind.name }"
              :aria-pressed="form.kind === kind.name"
              role="button"
              tabindex="0"
              :disabled="busy"
              @tap="form.kind = kind.name"
            >
              <image class="kind-art" :src="'/static/art/avatar-' + kind.art + '.png'" aria-hidden="true" />
              {{ kind.name }}
              <view v-if="form.kind === kind.name" class="kind-check" aria-hidden="true">
                <DnIcon name="check" color="white" :size="22" />
              </view>
            </button>
          </view>
          <!-- #ifdef H5 -->
          <button
            v-if="needsReview"
            role="button"
            tabindex="0"
            class="between venue-more"
            :aria-expanded="detailsOpen"
            :disabled="busy"
            @tap="detailsOpen = !detailsOpen"
          >
            <text>自我介绍与兴趣标签</text>
            <view class="row hint">
              {{ form.bio.trim() || tags.length ? '已填写' : '选填' }}
              <view class="more-arrow" :class="{ open: detailsOpen }">
                <DnIcon name="chevron-down" color="muted" :size="30" />
              </view>
            </view>
          </button>
          <view v-if="!needsReview || detailsOpen" class="venue-details">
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
          </view>
          <!-- #endif -->
          <button
            v-if="isWeixinClient && info?.wechatEnabled"
            class="policy-wechat"
            role="checkbox"
            tabindex="0"
            :aria-checked="form.bindWechat"
            :disabled="busy"
            @tap="form.bindWechat = !form.bindWechat"
          >
            <view class="check" :class="{ chosen: form.bindWechat }">
              <DnIcon v-if="form.bindWechat" name="check" color="white" :size="24" />
            </view>
            <view>
              绑定当前微信（选填）
              <view class="wechat-note">用于自动登录和找回账号，可在首页「账号与隐私」解绑</view>
            </view>
          </button>
          <PolicyConsent
            join
            :checked="form.agreed"
            :busy="busy"
            @toggle="!busy && (form.agreed = !form.agreed)"
          />
          <view v-if="error" class="access-error" role="alert">{{ error }}</view>
          <button role="button" tabindex="0" class="primary venue-submit" :disabled="busy" @tap="submit">
            {{ busy ? '正在提交…' : needsReview ? '提交入驻申请' : '加入杭州创营 OPC 社区' }}
            <DnIcon v-if="!busy" name="arrow-right" color="white" :size="36" />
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
          <view class="pending-clock"><DnIcon name="clock-3" color="green" :size="62" /></view>
          <view class="title">申请已提交，等待审核</view>
          <!-- #ifdef H5 -->
          <view class="copy">
            {{ shareReturn ? '审核通过后会自动打开原分享。' : '审核通过后本页会自动登录。' }}
          </view>
          <view class="note">
            离开后请用原设备和浏览器打开申请时的网址，点「查看入驻申请」继续。无需重复提交。
          </view>
          <!-- #endif -->
          <!-- #ifdef MP-WEIXIN -->
          <view class="copy">审核通过后本页会自动登录。</view>
          <view class="note">离开后请用同一设备打开小程序，在首页点「查看入驻申请」继续。无需重复提交。</view>
          <!-- #endif -->
          <view v-if="error" class="access-error">{{ error }}，稍后自动重试。</view>
        </view>
        <view v-else-if="step === 'pair'" class="pair" @keydown="press">
          <view class="title">允许另一台设备登录？</view>
          <view class="copy">请核对另一台设备登录页上显示的设备类型和 4 位数字。</view>
          <view class="note">
            <view class="pair-pin">{{ info?.pin }}</view>
            <view>待登录设备　{{ info?.device }}</view>
            <view>登录账号　{{ state.me.name }}</view>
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
            允许另一台设备登录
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
        <!-- #ifdef H5 -->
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
        <!-- #endif -->
        <button
          v-if="
            outcome ||
            showMemberHome ||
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
          <!-- #ifdef H5 -->
          返回社区首页
          <!-- #endif -->
          <!-- #ifdef MP-WEIXIN -->
          返回小程序首页
          <!-- #endif -->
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
  gap: 8px;
  margin-top: 8px;
  color: #284a3f;
  font-size: 13px;
  min-height: 44px;
  text-align: left;
}
.wechat-note {
  color: #60736a;
  font-size: 12px;
}
.check {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 1px solid #648273;
  border-radius: 5px;
}
.check.chosen {
  background: #126b50;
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
.access-page.onsite {
  padding: 0;
  background: white;
  min-height: 100vh;
}
.onsite .card {
  border: 0;
  border-radius: 0;
  box-shadow: none;
}
.venue-banner {
  position: relative;
  min-height: 350rpx;
  background: #30644c;
  color: white;
}
.venue-art {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
}
.venue-caption {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  min-height: inherit;
  padding: 50rpx 44rpx 82rpx;
  background: linear-gradient(25deg, rgba(5, 39, 29, 0.88), rgba(6, 42, 32, 0.54) 37%, transparent 67%);
}
.venue-welcome {
  font-size: 44rpx;
  line-height: 1.35;
  font-weight: 700;
  text-shadow: 0 1px 6px #102e2033;
}
.venue-place {
  gap: 8rpx;
  align-items: flex-start;
  margin-top: 8rpx;
  font-size: max(13px, 26rpx);
  line-height: 1.45;
  text-shadow: 0 1px 4px #0b3026a6;
}
.place-icon {
  flex: none;
  margin-top: 4rpx;
}
.onsite .content {
  position: relative;
  margin-top: -44rpx;
  padding: 40rpx 44rpx calc(48rpx + env(safe-area-inset-bottom));
  border-radius: 44rpx 44rpx 0 0;
  background: white;
}
.onsite .enrolling .content {
  padding-top: 24rpx;
}
.venue-modes {
  gap: 10rpx;
}
.access-back,
.access-recover {
  min-height: 44px;
  color: #126b50;
  font-size: max(13px, 26rpx);
  font-weight: 500;
  line-height: 1.35;
  gap: 4rpx;
}
.venue-modes .selected {
  order: -1;
  font-size: max(19px, 42rpx);
  color: #162d25;
  font-weight: 700;
  cursor: default;
}
.enrolling .copy,
.venue-guide {
  margin-top: -4rpx;
  font-size: max(13px, 27rpx);
  color: #617269;
  line-height: 1.5;
}
.venue-pending {
  padding-top: 10rpx;
  text-align: center;
}
.pending-clock {
  display: flex;
  justify-content: center;
  align-items: center;
  margin: auto;
  width: 118rpx;
  height: 118rpx;
  background: #e7f6ee;
  border-radius: 50%;
}
.venue-pending .note {
  text-align: left;
  background: #f4f7f5;
  color: #4d6258;
}
.empty {
  color: #405e51;
}
.primary,
.secondary,
.venue-kind,
.venue-more {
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
.note {
  color: #155c43;
  font-size: 26rpx;
  border-radius: 18rpx;
  padding: 22rpx;
  background: #eff6f1;
  line-height: 1.7;
}
.label {
  font-size: max(14px, 29rpx);
  font-weight: 650;
  margin: 32rpx 0 14rpx;
}
.label .hint {
  font-weight: 400;
  color: #496356;
  margin-left: 16rpx;
}
.field {
  font-size: 16px;
  border: 1px solid transparent;
  border-radius: 24rpx;
  background: #f4f6f5;
  min-height: 46px;
}
.nickname {
  position: relative;
}
.nickname-icon {
  position: absolute;
  top: 0;
  left: 28rpx;
  bottom: 0;
  pointer-events: none;
}
.venue-name {
  padding: 0 28rpx 0 84rpx;
  height: 96rpx;
}
.venue-more {
  margin-top: 20rpx;
  min-height: 94rpx;
  font-size: max(14px, 28rpx);
  color: #34483f;
  border-radius: 0;
  border-bottom: 1px solid #edf0ee;
}
.more-arrow {
  display: flex;
  margin-left: 10rpx;
}
.more-arrow.open {
  transform: rotate(180deg);
}
.venue-bio {
  height: 150rpx;
}
.kinds {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18rpx;
}
.venue-kind {
  position: relative;
  border: 1px solid transparent;
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 0 20rpx;
  min-height: max(48px, 110rpx);
  border-radius: 24rpx;
  font-size: max(14px, 28rpx);
  font-weight: 500;
  color: #273d34;
  background: #f4f6f5;
}
.kind-art {
  width: 64rpx;
  height: 64rpx;
  flex: none;
  border-radius: 50%;
}
.chosen {
  background: #ebf8f0;
  color: #126b50;
  border-color: #14805b;
  font-weight: 600;
}
.kind-check {
  position: absolute;
  right: 16rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32rpx;
  height: 32rpx;
  border-radius: 50%;
  background: #137651;
}
.primary,
.secondary,
.caution,
.access-error,
.venue-joined .title,
.venue-pending .title {
  margin-top: 24rpx;
}
.venue-submit,
.onsite .access-home {
  margin-top: 20rpx;
  min-height: max(46px, 98rpx);
  border-radius: 64rpx;
  background: #116e50;
  color: #fff;
  font-size: max(16px, 32rpx);
  gap: 16rpx;
}
@media (max-width: 360px) {
  .onsite .content {
    padding-left: 18px;
    padding-right: 18px;
  }
  .venue-kind {
    gap: 8px;
    padding: 0 9px;
  }
  .kind-check {
    right: 7px;
  }
}
@media (max-height: 670px) and (max-width: 500px) {
  .venue-banner {
    min-height: 284rpx;
  }
  .venue-caption {
    padding-top: 32rpx;
    padding-bottom: 70rpx;
  }
  .onsite .enrolling .content {
    padding-top: 12rpx;
  }
  .label {
    margin: 22rpx 0 10rpx;
  }
  .venue-more,
  .venue-submit {
    margin-top: 10rpx;
  }
}
@media (max-height: 600px) and (max-width: 360px) {
  .venue-kind {
    min-height: 44px;
  }
  .kinds {
    row-gap: 6px;
  }
  .venue-more,
  .venue-submit {
    margin-top: 0;
  }
  .venue-caption {
    padding-top: 18rpx;
  }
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
.access-page.onsite {
  min-height: calc(100vh - var(--window-top, 0px));
}
.venue-brand {
  display: none;
}
.venue-kind,
.venue-submit {
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease;
}
@media (hover: hover) {
  .venue-kind:not(.chosen):hover {
    background: #edf4ef;
    border-color: #d6e6dc;
  }
  .venue-modes [role='button']:not(.selected):hover,
  .venue-more:hover {
    color: #0b573e;
  }
}
@media screen and (min-width: 560px) {
  .access-page.onsite {
    display: flex;
    align-items: center;
    padding: 36px 0;
    background: transparent;
  }
  .onsite .card {
    width: 100%;
    border-radius: 26px;
    box-shadow: 0 14px 54px #173f2d12;
  }
}
@media screen and (min-width: 960px) {
  .access-page.onsite {
    max-width: min(1000px, 93vw);
  }
  .onsite .card {
    display: grid;
    grid-template-columns: 47% 53%;
    min-height: 634px;
  }
  .venue-brand {
    position: absolute;
    z-index: 1;
    top: 30px;
    left: 34px;
    display: flex;
    font-size: 20px;
    font-weight: 700;
    text-shadow: 0 1px 6px #173d2daa;
  }
  .venue-brand .brand-img {
    width: 36px;
    height: 36px;
    margin-right: 10px;
  }
  .venue-caption {
    height: 100%;
    padding: 36px;
    background: linear-gradient(175deg, #12332aa3, transparent 23%, transparent 62%, #0b3428ed);
  }
  .venue-welcome {
    font-size: 30px;
  }
  .venue-place {
    font-size: 15px;
    margin-top: 9px;
  }
  .onsite .card .content {
    align-self: center;
    min-width: 0;
    margin: 0;
    padding: 44px clamp(36px, 4vw, 54px);
    border-radius: 0;
  }
  .venue-modes .selected {
    font-size: 25px;
  }
  .venue-guide,
  .enrolling .copy {
    margin: 4px 0 26px;
    font-size: 15px;
  }
  .access-back,
  .access-recover {
    font-size: 14px;
  }
  .label {
    margin: 21px 0 9px;
  }
  .venue-kind {
    min-height: 58px;
    font-size: 15px;
    gap: 12px;
    padding-left: 14px;
  }
  .venue-submit {
    margin-top: 18px;
  }
}
.access-page .field:focus-within {
  border-color: #167450;
  background: #fff;
  box-shadow: 0 0 0 3px #16745018;
}
.access-page [role='button']:focus-visible {
  outline: 2px solid #167450;
  outline-offset: -2px;
}
@media screen and (max-width: 360px) {
  .access-page:not(.onsite) {
    padding: 14px 12px calc(24px + env(safe-area-inset-bottom));
  }
  .content {
    padding: 16px;
  }
  .venue-more .hint {
    font-size: 12px;
  }
  .copy,
  .note,
  .hint,
  .venue-kind,
  .access-error {
    font-size: 14px;
  }
}
/* #endif */
</style>
