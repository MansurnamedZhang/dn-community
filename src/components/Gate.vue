<template>
  <view class="gate" :class="{ shared: isShared, embedded }">
    <!-- #ifdef H5 -->
    <img
      v-if="!embedded && desktop && phase === 'login'"
      class="gate-studio"
      alt=""
      fetchpriority="high"
      :srcset="studioFailed ? undefined : studioSet"
      :src="studioFailed ? studioOriginal : studio"
      @error="studioFailed = true"
    />
    <!-- #endif -->
    <!-- #ifdef MP-WEIXIN -->
    <view v-if="isShared && !embedded" :style="{ height: brandTop + 'px' }" />
    <!-- #endif -->
    <view v-if="!embedded && !photoBrand" class="row brand">
      <image class="brand-img" src="/static/art/mark.png" />
      营里见
      <!-- #ifdef H5 -->
      <button
        v-if="shareLabel"
        class="share-exit"
        :disabled="busy"
        role="button"
        tabindex="0"
        @tap="!busy && emit('leaveShare')"
        @keydown.enter.prevent="!busy && emit('leaveShare')"
        @keydown.space.prevent="!busy && emit('leaveShare')"
      >
        返回社区
      </button>
      <text v-else class="brand-subtitle">杭州创营 OPC 社区</text>
      <!-- #endif -->
      <!-- #ifdef MP-WEIXIN -->
      <text class="brand-subtitle">成员身份服务</text>
      <!-- #endif -->
    </view>
    <view class="panel entrance">
      <view v-if="!embedded && mobileGate" class="gate-image">
        <!-- #ifdef H5 -->
        <img
          v-if="phase === 'login'"
          class="gate-lake"
          alt=""
          fetchpriority="high"
          :src="isShared && !lakeFailed ? studioLarge : lake"
          @error="lakeFailed = true"
        />
        <image v-if="photoBrand" class="brand-img photo-brand" src="/static/art/mark.png" alt="营里见" />
        <!-- #endif -->
        <!-- #ifdef MP-WEIXIN -->
        <image v-if="phase === 'login'" class="gate-lake" :src="lake" mode="aspectFill" />
        <!-- #endif -->
      </view>
      <!-- #ifdef H5 -->
      <view v-if="shareLabel && phase === 'login'" class="share-intro">
        <view class="share-head">
          朋友分享了{{
            shareLabel === '活动'
              ? '一场活动'
              : shareLabel === '小橱窗'
                ? '一条橱窗信息'
                : shareLabel === '话题'
                  ? '一个话题'
                  : '一条动态'
          }}
        </view>
        <view class="share-gate-hint">仅社区成员可见。登录或加入社区后，将自动打开原内容。</view>
      </view>
      <!-- #endif -->
      <view v-if="phase === 'init'" class="empty gate-sync" role="status">
        {{ isShared ? '正在同步本机登录状态…' : '正在打开社区…' }}
      </view>
      <view v-else-if="phase === 'offline'" class="access gate-offline" role="alert">
        <view class="title">暂时连不上社区</view>
        <view class="muted info">
          {{
            isShared
              ? '本机已有登录记录。请检查网络后重试，继续使用当前账号。'
              : '请确认已在本地启动 DN营里见服务。'
          }}
        </view>
        <button
          class="primary gate-retry"
          role="button"
          tabindex="0"
          @tap="refresh()"
          @keydown.enter.prevent="refresh()"
          @keydown.space.prevent="refresh()"
        >
          {{ isShared ? '重试并使用当前账号' : '重新连接' }}
        </button>
      </view>
      <view v-else-if="phase === 'ready'" class="access">
        <view class="title">当前成员身份已停用</view>
        <view class="muted info">重新回到创营后，请联系社区管理员恢复身份。</view>
        <button class="primary" @tap="refresh()">刷新成员状态</button>
        <button class="secondary" @tap="logout()">{{ isShared ? '退出登录' : '切换身份' }}</button>
        <PolicyConsent />
      </view>
      <!-- #ifdef H5 -->
      <view v-else-if="legacyMember" class="access legacy-access">
        <view class="title">继续使用「{{ legacyMember }}」？</view>
        <view class="info">登录方式已更新。确认后会在此浏览器登录原账号，你的报名、帖子和消息都会保留。</view>
        <view class="other-device-tip">请只在本人的设备上确认。之前生成但未使用的设备登录码将失效。</view>
        <button class="primary legacy-confirm" v-bind="keyboardButton" :disabled="busy" @tap="resumeAccount">
          {{ busy ? '正在确认…' : '确认本人并登录' }}
        </button>
        <button class="secondary legacy-exit" v-bind="keyboardButton" :disabled="busy" @tap="logout()">
          退出并切换账号
        </button>
        <PolicyConsent />
      </view>
      <view v-else-if="isShared && pairing && !embedded" class="access">
        <BrowserLogin :desktop="desktop" @close="pairing = false" />
        <PolicyConsent />
      </view>
      <!-- #endif -->
      <view v-else class="access">
        <template v-if="isShared">
          <!-- #ifdef H5 -->
          <view v-if="mobilePassword" class="welcome login-mode" role="heading" aria-level="1">欢迎回来</view>
          <view v-else-if="!shareLabel && !embedded" class="welcome">
            {{ returning ? '欢迎回到营里见' : '欢迎来到营里见' }}
          </view>
          <!-- #endif -->
          <view v-if="applications.length" class="pending-list">
            <button
              v-for="(application, index) in applications"
              :key="application.path"
              class="between pending-application"
              role="button"
              tabindex="0"
              :disabled="busy"
              @tap="openApplication(application.path)"
              @keydown.enter.prevent="openApplication(application.path)"
              @keydown.space.prevent="openApplication(application.path)"
            >
              <text class="application-title">
                查看入驻申请{{ applications.length > 1 ? ' ' + (index + 1) + '/' + applications.length : '' }}
                <text v-if="application.label" class="application-label">{{ application.label }}</text>
              </text>
              <DnIcon name="arrow-right" color="green" :size="34" aria-hidden="true" />
            </button>
          </view>
          <view v-if="!embedded && !mobilePassword" class="row modes">
            <button
              class="join-mode"
              role="button"
              tabindex="0"
              :aria-pressed="!returning"
              :class="{ selected: !returning }"
              :disabled="busy"
              @tap="setMode(false)"
              @keydown.enter.prevent="setMode(false)"
              @keydown.space.prevent="setMode(false)"
            >
              首次入驻
            </button>
            <button
              class="login-mode"
              role="button"
              tabindex="0"
              :aria-pressed="returning"
              :class="{ selected: returning }"
              :disabled="busy"
              @tap="setMode(true)"
              @keydown.enter.prevent="setMode(true)"
              @keydown.space.prevent="setMode(true)"
            >
              已有账号
            </button>
          </view>
          <!-- #ifdef H5 -->
          <WebLogin
            v-if="showWebLogin"
            :key="webMethod"
            :mobile="!desktop && !embedded"
            :recovering="webMethod === 'recover'"
            :busy="busy"
            :authenticate="authenticate"
            @forgot="setWebMethod('recover')"
          />
          <view v-else-if="returning" class="info login-help">
            在已登录设备的「我的 → 登录其他设备 → 12 位码」生成，或由社区负责人核实身份后补发。 10
            分钟内有效，请勿转发。
          </view>
          <view v-else class="info onsite">
            请向社区管理员领取邀请码，或用手机扫描前台入驻码。动态码可直接加入，纸质码需工作人员审核。
          </view>
          <!-- #endif -->
          <!-- #ifdef MP-WEIXIN -->
          <button v-if="!returning" class="primary gate-scan" :disabled="busy" @tap="scan">
            <view class="scan-symbol" aria-hidden="true" />
            扫码入驻
          </button>
          <view v-if="!returning" class="method-hint">
            前台动态码可直接加入，纸质码需提交申请，等待审核。
          </view>
          <button
            :class="returning ? 'primary' : 'quick-wechat'"
            class="gate-wechat"
            :disabled="busy"
            @tap="useWechat"
          >
            {{ returning ? '微信登录' : '已有账号？微信登录' }}
          </button>
          <view class="method-hint">
            微信登录会核验已绑定的微信身份，并在本机自动恢复登录。也可只用登录码。
          </view>
          <view class="method-divider">
            {{ returning ? '或使用登录码' : '或使用邀请码' }}
          </view>
          <view v-if="returning" class="info login-help">
            <view class="other-device-tip">
              在已登录的网页点「我的 → 登录其他设备 → 12 位码」取码。若已全部退出，请联系管理员。
            </view>
          </view>
          <!-- #endif -->
        </template>
        <template v-else>
          <view class="title">{{ returning ? '重新登录' : '加入杭州创营 OPC 社区' }}</view>
          <view class="muted info">
            {{
              returning
                ? '请输入管理员为你签发的一次性登录码。'
                : '向社区管理员领取个人邀请码，用昵称认识身边的伙伴。'
            }}
          </view>
        </template>
        <template v-if="!showWebLogin">
          <input
            v-model="code"
            :placeholder="returning ? loginCodeLabel : '一次性邀请码'"
            :aria-label="returning ? loginCodeLabel : '一次性邀请码'"
            class="field gate-code"
            :disabled="busy"
            :maxlength="isShared ? 48 : 24"
            :class="{ 'login-code': returning && isShared }"
            @input="clearError"
            @confirm="isShared && returning && enter()"
          />
          <input
            v-if="!returning"
            v-model="name"
            placeholder="你的昵称"
            aria-label="你的昵称"
            class="field gate-name"
            :disabled="busy"
            maxlength="24"
            @input="clearError"
            @confirm="isShared && enter()"
          />
          <PolicyConsent :join="!returning" :checked="agreed" :busy="busy" @toggle="toggleConsent" />
          <view v-if="error" class="gate-error" role="alert">{{ error }}</view>
          <button
            class="gate-submit"
            :class="codeSubmitClass"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="enter()"
            @keydown.enter.prevent="enter()"
            @keydown.space.prevent="enter()"
          >
            {{
              isShared && busy
                ? '正在核对身份…'
                : returning
                  ? isShared
                    ? '使用登录码登录'
                    : '登录'
                  : '加入社区'
            }}
          </button>
        </template>
        <!-- #ifdef H5 -->
        <template v-if="isShared">
          <view v-if="returning && webMethod === 'password' && !mobilePassword" class="mobile-login-tip">
            {{ embedded ? '可使用已有的 12 位登录码。' : '手机已登录？用 6 位码登录这台设备。' }}
          </view>
          <view class="web-options" :class="{ 'mobile-options': mobilePassword }">
            <button
              v-if="returning && webMethod !== 'password'"
              class="web-password-mode"
              v-bind="keyboardButton"
              :disabled="busy"
              @tap="setWebMethod('password')"
            >
              返回密码登录
            </button>
            <button
              v-if="!embedded && webMethod !== 'recover'"
              class="row pair-start"
              v-bind="keyboardButton"
              :disabled="busy"
              @tap="pairing = true"
            >
              <WebIcon v-if="mobilePassword" name="grip" :size="24" />
              <WebIcon v-else name="monitor-smartphone" :size="18" />
              6 位码登录
            </button>
            <button
              v-if="mobilePassword"
              class="row join-mode"
              v-bind="keyboardButton"
              :disabled="busy"
              @tap="setMode(false)"
            >
              <WebIcon name="user-round-plus" :size="22" />
              邀请码入驻
            </button>
            <button
              v-if="webMethod !== 'code'"
              class="web-code-mode"
              :class="{ 'mobile-login-tip': mobilePassword }"
              v-bind="keyboardButton"
              :disabled="busy"
              @tap="setWebMethod('code')"
            >
              {{ webMethod === 'recover' ? '使用负责人补发的 12 位登录码' : '12 位登录码' }}
            </button>
          </view>
          <PolicyConsent v-if="showWebLogin" :busy="busy" />
        </template>
        <!-- #endif -->
        <template v-if="!isShared">
          <button class="switch-mode" @tap="setMode(!returning)">
            {{ returning ? '首次加入，使用邀请码' : '已有账号，使用登录码' }}
          </button>
          <view class="divider hint">本地体验账号</view>
          <view class="row choices">
            <button v-for="u in roles" :key="u.key" class="secondary" :disabled="busy" @tap="enter(u.key)">
              {{ u.name }}
            </button>
          </view>
        </template>
      </view>
    </view>
    <!-- #ifdef H5 -->
    <InstallGuide v-if="isShared && !embedded" />
    <!-- #endif -->
  </view>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { acceptPolicy, isShared, now, phase, login, logout, refresh, toast } from '@/lib/store'
import { hasPriorLogin, openAccess, pendingPaths } from '@/lib/identity'
import type { ShareTarget } from '@/lib/shareTarget'
import DnIcon from '@/components/Icon.vue'
import PolicyConsent from '@/components/PolicyConsent.vue'
// #ifdef MP-WEIXIN
import { scanAccess, wechatLogin } from '@/lib/identity'
// The home screen uses a custom navigation bar. Align its logo with the native capsule.
const brandTop = Math.max(24, uni.getMenuButtonBoundingClientRect()?.top || 48)
// #endif
// #ifdef H5
import InstallGuide from '@/components/InstallGuide.vue'
import BrowserLogin from '@/components/BrowserLogin.vue'
import WebLogin from '@/components/WebLogin.vue'
import { recoverWeb, signInWeb } from '@/lib/webAccount'
import { legacyMember, confirmLegacyAccount } from '@/lib/store'
import WebIcon from '@/components/web/WebIcon.vue'
import { initWebInstall } from '@/lib/webInstall'
import { protectPageDraft } from '@/lib/pageRecovery'
import { keyboardButton, useDesktop } from '@/lib/webLayout'
import studio from './web/studio-window-560.webp'
import studioLarge from './web/studio-window-1080.webp'
import studioOriginal from './web/studio-window.webp'
const studioSet = studio + ' 1x, ' + studioLarge + ' 2x'
const studioFailed = ref(false)
const lakeFailed = ref(false)
const desktop = useDesktop()
const pairing = ref(false)
type WebMethod = 'password' | 'code' | 'recover'
const webMethod = ref<WebMethod>('password')
function setWebMethod(method: WebMethod) {
  if (busy.value) return
  setMode(true)
  code.value = ''
  clearError()
  webMethod.value = method
}
async function authenticate(identifier: string, password: string) {
  if (busy.value || phase.value !== 'login' || !showWebLogin.value) return
  busy.value = true
  try {
    if (webMethod.value === 'recover') {
      await recoverWeb(identifier, password)
      uni.showModal({
        title: '密码已重置',
        content: '原备用恢复码已失效。请到「我的 → 账号与安全」领取新的备用恢复码，并妥善保存。',
        showCancel: false,
        confirmColor: '#126b50',
      })
    } else {
      await signInWeb(identifier, password)
    }
  } finally {
    busy.value = false
  }
}
async function resumeAccount() {
  if (busy.value) return
  busy.value = true
  try {
    await confirmLegacyAccount()
  } finally {
    busy.value = false
  }
}
// #endif
const lake = '/static/art/lake.png'
const mobileGate = computed(() => {
  // #ifdef H5
  return !desktop.value && !pairing.value
  // #endif
  // #ifdef MP-WEIXIN
  return true
  // #endif
})
const props = defineProps<{ shareLabel?: string; shareTarget?: ShareTarget; embedded?: boolean }>()
const photoBrand = computed(() => {
  // #ifdef H5
  return isShared.value && mobileGate.value && phase.value === 'login' && !props.shareLabel
  // #endif
  // #ifdef MP-WEIXIN
  return false
  // #endif
})
const mobilePassword = computed(() => {
  // #ifdef H5
  return photoBrand.value && !props.embedded && returning.value && webMethod.value === 'password'
  // #endif
  // #ifdef MP-WEIXIN
  return false
  // #endif
})
const loginCodeLabel = computed(() => (isShared.value ? '12 位登录码' : '一次性登录码'))
const emit = defineEmits<{ leaveShare: []; loginBusy: [busy: boolean] }>()
const codeSubmitClass = computed(() => {
  // #ifdef MP-WEIXIN
  if (isShared.value) return 'secondary'
  // #endif
  return 'primary'
})
const showWebLogin = computed(() => {
  // #ifdef H5
  return isShared.value && returning.value && webMethod.value !== 'code'
  // #endif
  // #ifdef MP-WEIXIN
  return false
  // #endif
})
const applications = ref<ReturnType<typeof pendingPaths>>([])
function updateApplications() {
  applications.value = isShared.value && !props.embedded && phase.value === 'login' ? pendingPaths() : []
}
watch([phase, now], updateApplications, { immediate: true })
onShow(updateApplications)
function openApplication(path: string) {
  if (busy.value || phase.value !== 'login') return
  updateApplications()
  if (applications.value.some((item) => item.path === path)) openAccess(path, props.shareTarget)
  else toast('申请记录已过期，请重新扫码')
}
const roles = [
  { key: 'member', name: '林沐' },
  { key: 'other', name: '阿川' },
  { key: 'admin', name: '管理员' },
]
// A home-screen launch may have separate storage from Safari or WeChat.
// Prefer sign-in there so an existing member need not register a second time.
let preferLogin = Boolean(props.embedded || (isShared.value && hasPriorLogin()))
// #ifdef H5
if (typeof window !== 'undefined' && isShared.value) {
  const { apk, standalone } = initWebInstall().state
  if (apk || (standalone && !applications.value.length)) preferLogin = true
}
// #endif
const returning = ref(preferLogin),
  agreed = ref(false),
  code = ref(''),
  name = ref(''),
  error = ref(''),
  busy = ref(false)
// Keep the venue form unavailable until this login attempt has settled.
if (props.embedded) watch(busy, (value) => emit('loginBusy', value), { flush: 'sync' })
// #ifdef H5
// The six-digit panel temporarily replaces the form without clearing its values.
protectPageDraft(() => phase.value === 'login' && !!(name.value || code.value))
// A long, expanded install guide can otherwise leave the new form's back button above the viewport.
if (!props.embedded && isShared.value && typeof window !== 'undefined') {
  watch(
    [returning, webMethod, pairing],
    () => {
      if (!desktop.value && phase.value === 'login') window.scrollTo(0, 0)
    },
    { flush: 'post' },
  )
}
// #endif
// On an expired session the prior-login flag may only be set after Gate mounts.
// Read it when entering login, never on a clock tick or an application refresh.
watch(phase, (next) => {
  if (next !== 'login') {
    code.value = ''
    name.value = ''
    agreed.value = false
    clearError()
    // #ifdef H5
    pairing.value = false
    webMethod.value = 'password'
    // #endif
  }
  if (next === 'login' && isShared.value && hasPriorLogin()) setMode(true)
})
function clearError() {
  error.value = ''
}
function toggleConsent() {
  if (busy.value) return
  agreed.value = !agreed.value
  clearError()
}
function setMode(loginMode: boolean) {
  if (props.embedded || busy.value || returning.value === loginMode) return
  returning.value = loginMode
  // #ifdef H5
  webMethod.value = 'password'
  // #endif
  agreed.value = false
  code.value = ''
  clearError()
}
// #ifdef MP-WEIXIN
async function scan() {
  if (busy.value) return
  busy.value = true
  clearError()
  try {
    await scanAccess(props.shareTarget)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '扫码失败，请重试。'
  } finally {
    busy.value = false
  }
}
async function useWechat() {
  if (busy.value) return
  setMode(true)
  busy.value = true
  clearError()
  try {
    if (!(await wechatLogin())) error.value = '此微信还未绑定。请用一次性登录码登录，再到小程序首页绑定微信。'
  } catch (reason) {
    error.value = (reason instanceof Error ? reason.message : '微信登录暂不可用') + '，也可以使用登录码。'
  } finally {
    busy.value = false
  }
}
// #endif
async function enter(demo?: string) {
  if (busy.value || phase.value !== 'login') return
  // A manual paste may contain groups separated by blanks or hyphens.
  const invite = code.value.trim().replace(/[\s-]/g, '')
  const nickname = name.value.trim()
  if (isShared.value) {
    if (demo) return
    if (!/^[a-f0-9]{12}$/i.test(invite) && (returning.value || !/^[a-f0-9]{24}$/i.test(invite))) {
      error.value = returning.value
        ? '请输入 12 位登录码，限数字和字母 A–F。'
        : '请输入 12 位邀请码，限数字和字母 A–F。'
      return
    }
    if (!returning.value && !nickname) {
      error.value = '请填写你的昵称。'
      return
    }
  } else if (!demo && ((!returning.value && !nickname) || !invite))
    return toast(returning.value ? '请填写登录码' : '请填写邀请码和昵称')
  const joining = !demo && !returning.value
  if (joining && !agreed.value) {
    error.value = '请先阅读并勾选同意《用户协议》和《隐私政策》，再加入社区。'
    return
  }
  busy.value = true
  clearError()
  try {
    const success = await login(
      demo ? { demo } : returning.value ? { invite } : { invite, name: nickname },
      isShared.value ? (message) => (error.value = message) : undefined,
    )
    if (joining && success) acceptPolicy()
  } finally {
    busy.value = false
  }
}
</script>
<style scoped>
.share-intro {
  padding: 30rpx 32rpx 0;
}
.share-head {
  font-size: 34rpx;
  font-weight: 650;
  color: #17392d;
}
.share-gate-hint {
  font-size: 25rpx;
  line-height: 1.65;
  margin-top: 10rpx;
  color: #587166;
}
.gate {
  max-width: 490px;
  padding: 110rpx 34rpx 60rpx;
  margin: auto;
}
.brand {
  margin: 0 0 44rpx;
  font-size: 36rpx;
  font-weight: 750;
  gap: 15rpx;
}
.brand-subtitle {
  font-weight: 500;
  color: #47715f;
  font-size: 24rpx;
}
.share-exit {
  margin-left: auto;
  min-height: 44px;
  padding: 0 12px;
  color: #105b43;
  font-size: 15px;
  font-weight: 600;
  background: #e7f2eb;
  border-radius: 12px;
}
.panel {
  overflow: hidden;
  padding: 0;
}
.gate-image {
  width: 100%;
  height: 226rpx;
  background: linear-gradient(125deg, #d5e9dc, #edf3dd 55%, #c6e1d4);
}
.gate-lake {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.access {
  padding: 40rpx;
}
.gate-sync {
  color: #27553f;
  font-weight: 600;
}
.gate-offline .info {
  color: #405e51;
  line-height: 1.65;
}
.info {
  padding: 18rpx 0 24rpx;
}
.field,
.secondary,
.primary {
  margin-top: 20rpx;
}
.switch-mode {
  margin-top: 22rpx;
  font-size: 26rpx;
  color: #167450;
}
.divider {
  margin-top: 44rpx;
  border-top: 1px solid #e7ebe8;
  padding-top: 30rpx;
}
.choices {
  gap: 16rpx;
}
.choices .secondary {
  padding: 0;
  flex: 1;
  min-height: 76rpx;
  font-size: 26rpx;
}
.method-divider {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
  color: #455e51;
  margin: 18px 0 4px;
}
.method-divider::before,
.method-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: #e2eae4;
}
.shared .gate-submit.secondary {
  color: #0e5d43;
  background: #e8f3ec;
  border: 1px solid #c3ddce;
}
.pending-list {
  max-height: 180px;
  overflow-y: auto;
  margin-bottom: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pending-application {
  flex-shrink: 0;
  width: 100%;
  min-height: 46px;
  padding: 0 14px;
  border-radius: 10px;
  background: #e8f3ec;
  color: #126b50;
  font-size: 15px;
  font-weight: 600;
  gap: 8px;
}
.application-title {
  min-width: 0;
  text-align: left;
  padding: 9px 0;
}
.application-label {
  display: block;
  word-break: break-all;
  font-size: 13px;
  font-weight: 400;
  color: #42634e;
}
/* #ifdef MP-WEIXIN */
.gate.shared {
  padding-top: 0;
}
.shared .brand {
  margin-bottom: 28rpx;
}
.shared .gate-image {
  height: 188rpx;
}
.shared .access {
  padding: 32rpx;
}
.shared .primary,
.shared .secondary {
  border-radius: 20rpx;
}
.shared .join-mode,
.shared .login-mode,
.shared .quick-wechat,
.shared .primary,
.shared .secondary {
  min-height: 44px;
}
.shared .gate-scan,
.shared .gate-wechat.primary {
  margin-top: 30rpx;
  background: #126b50;
  font-size: 32rpx;
}
.scan-symbol {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36rpx;
  height: 36rpx;
  border: 3rpx solid white;
  border-radius: 9rpx;
}
.scan-symbol::before {
  content: '';
  width: 42rpx;
  flex: none;
  height: 3rpx;
  background: white;
  box-shadow:
    0 -4rpx 0 #126b50,
    0 4rpx 0 #126b50;
}
.quick-wechat {
  line-height: 84rpx;
  color: #126b50;
  font-size: 28rpx;
  font-weight: 600;
}
.method-hint {
  font-size: 25rpx;
  color: #526a5d;
  text-align: center;
  margin-top: 14rpx;
}
.method-divider {
  font-size: 26rpx;
  margin-top: 28rpx;
}
.modes {
  padding: 8rpx;
  border-radius: 24rpx;
  background: #eef2ee;
}
.join-mode,
.login-mode {
  flex: 1;
  border-radius: 18rpx;
  color: #50635b;
  line-height: 84rpx;
  font-size: 30rpx;
  font-weight: 600;
}
.selected {
  background: #fff;
  box-shadow: 0 2rpx 8rpx rgba(30, 58, 46, 0.09);
  color: #0e5d43;
}
.shared .info {
  color: #586961;
  font-size: 27rpx;
  line-height: 1.6;
  padding: 24rpx 0 4rpx;
}
.shared .field {
  font-size: 30rpx;
  padding: 0 24rpx;
  min-height: 44px;
  border: 1px solid #c9d8cf;
}
.gate-error {
  color: #b23c31;
  font-size: 27rpx;
  margin-top: 16rpx;
}
/* #endif */
/* #ifdef H5 */
.web-options {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0 16px;
  margin-top: 6px;
}
.web-options button {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  font-size: 14px;
  color: #126b50;
  font-weight: 600;
}
.web-options button:hover {
  text-decoration: underline;
}
.web-options + .policy-links {
  margin-top: 0;
  justify-content: center;
}
.shared .primary,
.shared .secondary,
.shared .gate-submit {
  min-height: 48px;
  border-radius: 11px;
  font-size: 16px;
  margin-top: 14px;
}
.shared .share-intro {
  padding: 18px 20px 0;
}
.shared .share-head {
  font-size: 19px;
}
.shared .share-gate-hint {
  font-size: 14px;
  margin-top: 6px;
}
.welcome {
  display: none;
}
.gate.shared {
  padding: calc(28px + env(safe-area-inset-top)) 16px calc(24px + env(safe-area-inset-bottom));
}
.shared .brand {
  margin-bottom: 18px;
  font-size: 19px;
  gap: 9px;
}
.shared .brand-img {
  width: 36px;
  height: 36px;
  border-radius: 10px;
}
.shared .brand-subtitle {
  color: #43745d;
  background: #e7efe8;
  padding: 2px 7px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 5px;
}
.shared .panel {
  border-radius: 18px;
  box-shadow: 0 4px 18px rgba(30, 58, 46, 0.05);
}
.shared .gate-image {
  height: 136px;
  height: min(35.5vw, 178px);
}
.shared .access {
  padding: 20px;
}
.modes {
  padding: 4px;
  border-radius: 12px;
  background: #eef2ee;
}
.join-mode,
.login-mode {
  flex: 1;
  border-radius: 9px;
  color: #50635b;
  line-height: 44px;
  font-size: 15px;
  font-weight: 600;
}
.selected {
  background: #fff;
  box-shadow:
    inset 0 0 0 1px #bbd8ca,
    0 1px 4px #1e3a2e12;
  color: #0e5d43;
}
.shared [role='button']:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 2px;
}
.shared .info {
  color: #405e51;
  font-size: 14px;
  line-height: 1.65;
  padding: 8px 0 2px;
}
.shared .field {
  font-size: 16px;
  height: 48px;
  padding: 0 12px;
  margin-top: 12px;
  border: 1px solid #c9d8cf;
  border-radius: 10px;
}
.legacy-access {
  overflow-wrap: anywhere;
}
.shared .login-code {
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
}
.mobile-login-tip {
  margin-top: 14px;
  color: #50685c;
  font-size: 13px;
  line-height: 1.6;
  text-align: center;
}
.other-device-tip {
  color: #50685c;
  font-size: 13px;
}
.shared .field:focus-within {
  background: #fff;
  border-color: #167450;
  box-shadow: 0 0 0 3px #16745018;
}
.gate-error {
  color: #952f24;
  font-size: 14px;
  line-height: 1.6;
  margin-top: 10px;
}
@media screen and (max-height: 650px) {
  .gate.shared {
    padding-top: calc(12px + env(safe-area-inset-top));
  }
  .shared .brand {
    margin-bottom: 12px;
  }
  .shared .access {
    padding: 16px;
  }
  .shared .gate-image {
    height: 84px;
  }
}
@media screen and (min-width: 860px) {
  .gate.shared {
    padding-top: 6vh;
  }
  .shared .access {
    padding: 28px;
  }
}
@media screen and (max-width: 959.98px) {
  .gate.shared:not(.embedded) {
    --gate-gutter: clamp(18px, 6.25vw, 30px);
    --gate-action-height: clamp(48px, 12.8vw, 54px);
    max-width: none;
    min-height: 100vh;
    min-height: 100svh;
    padding: 0 0 calc(16px + env(safe-area-inset-bottom));
    background: #fff;
    color: #172d23;
  }
  .shared .brand,
  .shared .share-intro,
  .shared .access,
  .shared :deep(.install-guide) {
    width: 100%;
    max-width: 500px;
    margin: 0 auto;
    padding: 0 var(--gate-gutter);
  }
  .shared .brand {
    padding-top: calc(18px + env(safe-area-inset-top));
    padding-bottom: 16px;
  }
  .shared .entrance {
    border-radius: 0;
    box-shadow: none;
  }
  .shared .gate-image {
    position: relative;
    height: min(60vw, 300px);
    height: clamp(132px, min(60vw, 27svh), 300px);
  }
  .shared .gate-lake {
    object-position: 50% 57%;
  }
  .shared .photo-brand {
    position: absolute;
    left: max(8vw, calc(50% - 224px));
    top: 27%;
    width: clamp(54px, 17vw, 80px);
    height: clamp(54px, 17vw, 80px);
    border-radius: 26%;
    box-shadow: 0 3px 14px rgb(15 47 34 / 14%);
  }
  .shared .share-intro,
  .shared .access {
    padding-top: clamp(18px, 5.6vw, 26px);
  }
  .shared .welcome.login-mode {
    display: block;
    color: #172d23;
    font-size: clamp(27px, 8vw, 34px);
    font-weight: 700;
    line-height: 1.35;
    margin-bottom: clamp(18px, 5.6vw, 26px);
  }
  .shared .field {
    border-radius: 11px;
    background: #f9fbfa;
  }
  .shared .primary {
    min-height: var(--gate-action-height);
    background: #126b50;
    border-radius: 12px;
    font-size: 17px;
  }
  .shared .mobile-options {
    margin-top: 0;
  }
  .mobile-options .pair-start,
  .mobile-options .join-mode {
    flex: 0 0 100%;
    justify-content: center;
    gap: 11px;
    margin-top: 14px;
    min-height: var(--gate-action-height);
    border-radius: 12px;
    background: #e8f2ec;
    color: #105d45;
    font-size: 17px;
    line-height: 1.4;
    text-decoration: none;
  }
  .mobile-options .pair-start {
    margin-top: 18px;
  }
  .mobile-options .web-code-mode {
    margin-top: 4px;
    padding: 0 16px;
  }
  .shared .access :deep(.policy-links) {
    justify-content: center;
    gap: 0 4px;
  }
  .shared :deep(.install-guide) {
    padding-top: 8px;
  }
}
@media screen and (min-width: 960px) {
  .gate,
  .gate.shared {
    position: relative;
    display: grid;
    grid-template-columns: 51% 49%;
    grid-template-rows: 1fr auto 1fr;
    width: min(1072px, 92vw);
    max-width: none;
    min-height: min(684px, 82vh);
    margin: max(28px, calc((100vh - min(684px, 82vh)) / 2)) auto 28px;
    padding: 0;
    border: 1px solid #e2eae4;
    border-radius: 24px;
    background: white;
    box-shadow: 0 18px 66px #234c3610;
    overflow: hidden;
  }
  .gate::before {
    content: '';
    position: absolute;
    inset: 0 49% 0 0;
    background: #1b4737;
  }
  .gate-studio {
    position: absolute;
    inset: 0 auto 0 0;
    width: 51%;
    height: 100%;
    object-fit: cover;
    object-position: center 56%;
  }
  .gate .brand,
  .gate .entrance,
  .gate :deep(.install-guide) {
    grid-column: 2;
    margin: 0 auto;
    width: calc(100% - 104px);
    max-width: 376px;
    min-width: 0;
  }
  .gate .brand,
  .gate.shared .brand {
    align-self: end;
    gap: 10px;
    font-size: 21px;
    margin: 30px auto 20px;
  }
  .gate .brand-img,
  .gate.shared .brand-img {
    height: 40px;
    width: 40px;
    border-radius: 12px;
  }
  .gate .entrance,
  .gate.shared .entrance {
    overflow: visible;
    border-radius: 0;
    box-shadow: none;
    margin-bottom: 24px;
  }
  .gate .gate-image {
    display: none;
  }
  .shared .share-intro {
    padding: 0 0 18px;
  }
  .gate .welcome {
    display: block;
    font-size: 25px;
    color: #172d23;
    font-weight: 680;
    margin: 0 0 20px;
  }
  .gate .access {
    padding: 0;
  }
  .gate .modes {
    background: #f1f5f2;
  }
  .gate .info {
    font-size: 14px;
    line-height: 1.8;
    color: #405e51;
    padding: 8px 0 4px;
  }
  .gate .field {
    background: #f9fbfa;
    height: 48px;
    margin-top: 14px;
    font-size: 15px;
  }
  .gate .primary {
    margin-top: 16px;
    height: 48px;
    background: #126b50;
    border-radius: 11px;
    font-size: 16px;
  }
  .gate .primary:hover {
    background: #0d563f;
  }
  .gate :deep(.install-guide) {
    align-self: start;
    padding-bottom: 24px;
  }
}
/* #endif */
.gate.embedded {
  display: block;
  width: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  border: none;
  box-shadow: none;
}
.gate.embedded::before {
  display: none;
}
.gate.embedded .entrance {
  width: 100%;
  max-width: none;
  margin: 0 auto;
  border: 0;
  box-shadow: none;
}
.gate.embedded .access {
  padding: 0;
}
.embedded .gate-code {
  border-color: transparent;
  border-radius: 24rpx;
  background: #f4f6f5;
}
.embedded .gate-submit,
.embedded .gate-wechat {
  border-radius: 64rpx;
}
.embedded .method-divider,
.embedded .gate-wechat.primary {
  margin-top: 0;
}
/* #ifdef MP-WEIXIN */
.embedded .method-divider {
  margin-top: 28rpx;
}
/* #endif */
</style>
