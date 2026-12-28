<template>
  <view class="gate" :class="{ shared: isShared }">
    <view class="row brand">
      <image class="brand-img" src="/static/art/mark.png" />
      杭州创营
      <text class="brand-subtitle">OPC 社区</text>
    </view>
    <view class="panel entrance">
      <image src="/static/art/lake.png" mode="aspectFill" class="gate-image" />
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
        <view class="share-gate-hint">仅社区成员可见。登录或凭邀请码加入后，将自动打开原内容。</view>
      </view>
      <view v-if="phase === 'init'" class="empty">正在打开社区…</view>
      <view v-else-if="phase === 'offline'" class="access">
        <view class="title">暂时连不上社区</view>
        <view class="muted info">
          {{ isShared ? '请检查网络连接，稍后再试。' : '请确认已在本地启动 DN 社区服务。' }}
        </view>
        <button class="primary" @tap="refresh()">重新连接</button>
      </view>
      <view v-else-if="phase === 'ready'" class="access">
        <view class="title">当前成员身份已停用</view>
        <view class="muted info">重新回到创营后，请联系社区管理员恢复身份。</view>
        <button class="primary" @tap="refresh()">刷新成员状态</button>
        <button class="secondary" @tap="logout()">{{ isShared ? '退出登录' : '切换身份' }}</button>
      </view>
      <view v-else class="access">
        <template v-if="isShared">
          <!-- #ifdef H5 -->
          <view v-if="!shareLabel" class="welcome">欢迎来到杭州创营</view>
          <!-- #endif -->
          <view class="row modes">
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
              受邀加入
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
              成员登录
            </button>
          </view>
          <view class="info">
            {{
              returning
                ? '在已登录的网页或小程序中，点「我的」→「在另一台设备登录」生成一次性登录码。请在 10 分钟内输入，原设备保持登录。若已全部退出，请联系管理员。'
                : '首次加入请向管理员领取一次性邀请码。已有账号请选「成员登录」，无需重新注册。'
            }}
          </view>
        </template>
        <template v-else>
          <view class="title">{{ returning ? '重新登录' : '加入杭州创营' }}</view>
          <view class="muted info">
            {{
              returning
                ? '请输入管理员为你签发的一次性登录码。'
                : '向社区管理员领取个人邀请码，用昵称认识身边的伙伴。'
            }}
          </view>
        </template>
        <input
          v-model="code"
          :placeholder="returning ? '一次性登录码' : '一次性邀请码'"
          :aria-label="returning ? '一次性登录码' : '一次性邀请码'"
          class="field gate-code"
          :maxlength="isShared ? 48 : 24"
          @input="clearError"
          @confirm="isShared && returning && enter()"
        />
        <input
          v-if="!returning"
          v-model="name"
          placeholder="你的昵称"
          aria-label="你的昵称"
          class="field gate-name"
          maxlength="24"
          @input="clearError"
          @confirm="isShared && enter()"
        />
        <view v-if="error" class="gate-error" role="alert">{{ error }}</view>
        <button
          class="primary gate-submit"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="enter()"
          @keydown.enter.prevent="enter()"
          @keydown.space.prevent="enter()"
        >
          {{ isShared && busy ? '请稍候…' : returning ? '登录' : '加入社区' }}
        </button>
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
    <InstallGuide v-if="isShared" />
    <!-- #endif -->
  </view>
</template>
<script setup lang="ts">
import { ref } from 'vue'
import { isShared, phase, login, logout, refresh, toast } from '@/lib/store'
// #ifdef H5
import InstallGuide from '@/components/InstallGuide.vue'
// #endif
defineProps<{ shareLabel?: string }>()
const roles = [
  { key: 'member', name: '林沐' },
  { key: 'other', name: '阿川' },
  { key: 'admin', name: '管理员' },
]
const returning = ref(false),
  code = ref(''),
  name = ref(''),
  error = ref(''),
  busy = ref(false)
function clearError() {
  error.value = ''
}
function setMode(loginMode: boolean) {
  if (busy.value || returning.value === loginMode) return
  returning.value = loginMode
  code.value = ''
  clearError()
}
async function enter(demo?: string) {
  if (busy.value) return
  const invite = code.value.trim()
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
  busy.value = true
  try {
    await login(demo ? { demo } : returning.value ? { invite } : { invite, name: nickname })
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
.panel {
  overflow: hidden;
  padding: 0;
}
.gate-image {
  width: 100%;
  height: 226rpx;
  display: block;
}
.access {
  padding: 40rpx;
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
/* #ifdef MP-WEIXIN */
.shared .brand {
  margin-bottom: 28rpx;
}
.shared .gate-image {
  height: 188rpx;
}
.shared .access {
  padding: 32rpx;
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
  color: #167450;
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
}
.gate-error {
  color: #b23c31;
  font-size: 27rpx;
  margin-top: 16rpx;
}
/* #endif */
/* #ifdef H5 */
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
  line-height: 40px;
  font-size: 15px;
  font-weight: 600;
}
.selected {
  background: #fff;
  box-shadow: 0 1px 4px rgba(30, 58, 46, 0.09);
  color: #167450;
}
.shared [role='button']:focus-visible {
  outline: 2px solid #167450;
  outline-offset: 2px;
}
.shared .info {
  color: #586961;
  font-size: 14px;
  padding: 16px 0 2px;
}
.shared .field {
  font-size: 16px;
  height: 48px;
  padding: 0 12px;
  margin-top: 12px;
  border: 1px solid #e7ebe8;
  border-radius: 10px;
}
.shared .field:focus-within {
  background: #fff;
  border-color: #167450;
}
.gate-error {
  color: #b23c31;
  font-size: 14px;
  margin-top: 10px;
}
.shared .primary {
  font-size: 16px;
  min-height: 48px;
  margin-top: 18px;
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
}
@media screen and (min-width: 860px) {
  .gate.shared {
    padding-top: 6vh;
  }
  .shared .access {
    padding: 28px;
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
    background: #1b4737 url('./web/studio-window.webp') center 56% / cover no-repeat;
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
    margin: 40px auto 30px;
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
    color: #61716a;
    padding: 16px 0 4px;
  }
  .gate .field {
    background: #f9fbfa;
    height: 48px;
    margin-top: 14px;
    font-size: 15px;
  }
  .gate .primary {
    margin-top: 22px;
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
    padding-bottom: 40px;
  }
}
/* #endif */
</style>
