<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { identityRequest, wechatBinding } from '@/lib/identity'
import { confirm, state, toast } from '@/lib/store'

const owner = state.me.id
const bound = ref(false)
const enabled = ref(false)
const busy = ref(false)
const error = ref('')
let disposed = false
onBeforeUnmount(() => (disposed = true))
const current = () => !disposed && state.me.active && state.me.id === owner

async function refresh() {
  if (busy.value || !current()) return
  busy.value = true
  error.value = ''
  try {
    const profile = await identityRequest('profile')
    if (!current()) return
    bound.value = Boolean(profile.bound)
    enabled.value = Boolean(profile.wechatEnabled)
  } catch {
    error.value = '暂时无法获取微信绑定状态。'
  } finally {
    busy.value = false
  }
}
onMounted(refresh)

async function change() {
  if (busy.value || !current()) return
  busy.value = true
  const bind = !bound.value
  try {
    const accepted = await confirm(
      bind ? '绑定当前微信？' : '解除微信绑定？',
      bind
        ? '绑定后，可用当前微信登录「' + state.me.name + '」。请确认这是你本人的微信。'
        : '解绑后，此微信将不能直接登录「' + state.me.name + '」。请保留一台已登录设备，以便生成登录码。',
    )
    if (!accepted || !current()) return
    await wechatBinding(bind)
    if (!current()) return
    bound.value = bind
    toast(bind ? '微信已绑定' : '微信已解绑')
  } catch (reason) {
    if (current()) {
      error.value = reason instanceof Error ? reason.message : '操作未完成，请重新查看绑定状态。'
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <view class="binding">
    <view class="between">
      <view class="row binding-title">
        微信登录
        <text v-if="bound && !error" class="tag">已绑定</text>
      </view>
      <button v-if="error" class="binding-action wechat-retry" :disabled="busy" @tap="refresh">
        刷新状态
      </button>
      <button
        v-else-if="enabled || bound"
        class="binding-action"
        :class="bound ? 'wechat-unbind' : 'wechat-bind'"
        :disabled="busy"
        @tap="change"
      >
        {{ bound ? '解除绑定' : '绑定微信' }}
      </button>
    </view>
    <view class="binding-info">
      {{
        error ||
        (busy
          ? '正在处理…'
          : !enabled
            ? '微信登录暂不可用。换机前可在上方生成一次性登录码。'
            : bound
              ? '下次打开小程序，可用已绑定的微信登录原账号。'
              : '绑定后，在新手机上用同一个微信就能找回原账号。')
      }}
    </view>
  </view>
</template>

<style scoped>
.binding {
  padding-bottom: 24rpx;
  border-bottom: 1px solid #e6ede8;
}
.binding-title {
  min-height: max(44px, 88rpx);
  font-size: max(15px, 30rpx);
  font-weight: 650;
  gap: 14rpx;
}
.binding-info {
  color: #586961;
  font-size: max(13px, 27rpx);
  line-height: 1.6;
}
.binding-action {
  color: #126b50;
  font-size: max(14px, 28rpx);
  font-weight: 600;
  line-height: max(44px, 88rpx);
}
.wechat-unbind {
  color: #54675d;
}
</style>
