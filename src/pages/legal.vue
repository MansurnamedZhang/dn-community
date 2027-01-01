<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { back, closeAccount, confirm, go, phase, policyAccepted, state, withdrawPolicy } from '@/lib/store'
import { policies } from '@/lib/policy'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const doc = ref<keyof typeof policies>('privacy')
const policy = computed(() => policies[doc.value])
const member = computed(() => (phase.value === 'ready' && state.me.active ? state.me.id : ''))
const closing = ref('')
const phrase = ref('')
const error = ref('')
const busy = ref(false)

onLoad((query) => {
  if (query?.doc === 'terms' || query?.doc === 'account') doc.value = query.doc
  uni.setNavigationBarTitle({ title: policy.value.title })
})

function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

// #ifdef MP-WEIXIN
function platformPrivacy() {
  const platform = uni as unknown as { openPrivacyContract?: (o: { fail: () => void }) => void }
  const unavailable = () => uni.showToast({ title: '暂时无法打开微信隐私指引，请稍后重试', icon: 'none' })
  if (!platform.openPrivacyContract) return unavailable()
  platform.openPrivacyContract({ fail: unavailable })
}
// #endif

async function withdraw() {
  if (busy.value) return
  const owner = member.value
  busy.value = true
  try {
    const ok = await confirm(
      '撤回本机同意？',
      '将停止本机自动登录，清除同意记录和待审核申请回执，并退出登录。其他设备的登录和微信绑定仍保留。请先确保可以找回账号。',
    )
    if (ok && owner === member.value) withdrawPolicy()
  } finally {
    busy.value = false
  }
}

function cancel() {
  closing.value = ''
  phrase.value = ''
  error.value = ''
}
watch(member, cancel, { flush: 'sync' })

async function submit() {
  if (busy.value || !closing.value || closing.value !== member.value) return
  if (phrase.value !== '确认注销') {
    error.value = '请完整输入「确认注销」四个字。'
    return
  }
  busy.value = true
  try {
    await closeAccount()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <view class="page legal-page" @keydown="press">
    <!-- #ifdef H5 -->
    <view class="between legal-bar">
      <button class="legal-back" role="button" tabindex="0" :disabled="busy" @tap="back">‹ 返回</button>
      <view class="row legal-name">
        <image class="legal-mark" src="/static/art/mark.png" />
        营里见
      </view>
    </view>
    <!-- #endif -->
    <view class="panel document">
      <view class="between">
        <view class="title">{{ policy.title }}</view>
        <!-- #ifdef H5 -->
        <text class="tag">网页版</text>
        <!-- #endif -->
        <!-- #ifdef MP-WEIXIN -->
        <text class="tag">网页与小程序</text>
        <!-- #endif -->
      </view>
      <view class="intro">{{ policy.intro }}</view>
      <view v-for="(section, index) in policy.sections" :key="index" class="section">
        <view class="section-title">{{ section[0] }}</view>
        <text v-for="(line, i) in section.slice(1)" :key="i" class="paragraph" user-select>{{ line }}</text>
      </view>
      <view class="section">
        <view class="section-title">联系我们</view>
        <view class="paragraph">
          如需咨询、投诉或申请处理个人信息，请联系杭州创营 OPC
          社区前台，或在网页「消息」中发起私聊，选择带有「管理员」标识的成员。
        </view>
      </view>
      <view v-if="doc === 'account'" class="actions">
        <view v-if="!member" class="muted">
          <!-- #ifdef H5 -->
          请先登录要注销的账号，再从「我的」进入「注销账号」。如无法登录，请联系社区前台。
          <!-- #endif -->
          <!-- #ifdef MP-WEIXIN -->
          请先登录要注销的账号，再从小程序首页或网页「我的」进入「注销账号」。如无法登录，请联系社区前台。
          <!-- #endif -->
        </view>
        <button
          v-else-if="!closing"
          class="secondary danger close-start"
          role="button"
          tabindex="0"
          @tap="closing = member"
        >
          申请注销账号
        </button>
        <template v-else>
          <view class="warning">即将注销「{{ state.me.name }}」，此操作无法撤销。</view>
          <view>请在下方输入「确认注销」四个字后再提交。</view>
          <input
            v-model="phrase"
            class="field close-phrase"
            aria-label="输入确认注销"
            placeholder="确认注销"
            :disabled="busy"
            :maxlength="24"
            focus
            @input="error = ''"
          />
          <view v-if="error" class="warning" role="alert">{{ error }}</view>
          <view class="row decisions">
            <button class="secondary close-cancel" role="button" tabindex="0" :disabled="busy" @tap="cancel">
              取消
            </button>
            <button
              class="secondary danger close-submit"
              role="button"
              tabindex="0"
              :disabled="busy"
              @tap="submit"
            >
              {{ busy ? '注销中…' : '确认注销' }}
            </button>
          </view>
        </template>
      </view>
      <view v-else class="actions">
        <!-- #ifdef MP-WEIXIN -->
        <button v-if="doc === 'privacy'" class="secondary" @tap="platformPrivacy">
          打开微信隐私保护指引
        </button>
        <!-- #endif -->
        <button
          v-if="doc === 'privacy' && policyAccepted"
          class="secondary policy-withdraw"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="withdraw"
        >
          撤回本机同意并退出
        </button>
        <button
          class="secondary policy-account"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="go('/pages/legal?doc=account')"
        >
          查看注销说明
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.legal-page {
  max-width: 724px;
  padding: 12px 14px calc(30px + env(safe-area-inset-bottom));
  font-size: 15px;
  line-height: 1.8;
  color: #354b41;
  overflow-wrap: anywhere;
}
.legal-name {
  gap: 7px;
  color: #18382b;
  font-size: 16px;
  font-weight: 700;
}
.legal-mark {
  width: 28px;
  height: 28px;
  border-radius: 8px;
}
.legal-bar {
  margin-bottom: 8px;
  color: #486557;
  font-size: 14px;
  padding: 0 4px;
}
.legal-back {
  color: #126b50;
  font-weight: 600;
  min-height: 48px;
  min-width: 48px;
}
.document {
  padding: 22px 18px;
}
.intro {
  padding: 14px;
  margin-top: 16px;
  border-radius: 12px;
  background: #eff6f1;
  color: #155c43;
}
.section {
  margin-top: 24px;
}
.section-title {
  color: #172d23;
  font-size: 17px;
}
.paragraph {
  display: block;
  margin-top: 8px;
}
.actions {
  padding-top: 16px;
  margin-top: 24px;
  border-top: 1px solid #e5ece7;
}
.secondary,
.close-phrase {
  margin-top: 10px;
  min-height: 46px;
  border-radius: 12px;
}
.close-phrase {
  border: 1px solid #dbded9;
  font-size: 16px;
}
.warning,
.danger {
  color: #9a342a;
  font-weight: 600;
}
.danger {
  background: #fff1ef;
}
.decisions {
  gap: 12px;
}
.close-cancel,
.close-submit {
  flex: 1;
  padding: 0 6px;
}
/* #ifdef H5 */
@media screen and (min-width: 700px) {
  .document {
    padding: 36px 44px;
  }
  .legal-page {
    padding-top: 24px;
    font-size: 16px;
  }
}
/* #endif */
</style>
