<script setup lang="ts">
import { ref } from 'vue'
import { isShared, state } from '@/lib/store'
import { keyboardButton } from '@/lib/webLayout'
import WebIcon from './web/WebIcon.vue'
import DnIcon from './Icon.vue'

defineEmits<{ account: [] }>()
const hidden = ref(false)
const key = 'dn-account-hint:' + state.me.id
try {
  hidden.value = sessionStorage.getItem(key) === '1'
} catch {
  /* Private browsers may have session storage disabled. */
}
function dismiss() {
  hidden.value = true
  try {
    sessionStorage.setItem(key, '1')
  } catch {
    /* Keep the in-memory dismissal. */
  }
}
</script>

<template>
  <view v-if="isShared && !state.me.webLoginSet && !hidden" class="account-hint row">
    <button v-bind="keyboardButton" class="row account-hint-open" @tap="$emit('account')">
      <DnIcon name="shield-check" color="green" :size="42" aria-hidden="true" />
      <view class="hint-body">
        <view class="hint-title">给当前账号设置密码</view>
        <view class="hint-desc">换手机后也能找回原来的报名和消息</view>
      </view>
      <text class="hint-action">去设置</text>
    </button>
    <button class="hint-dismiss row" aria-label="暂时关闭账号设置提示" v-bind="keyboardButton" @tap="dismiss">
      <WebIcon name="x" :size="15" color="#668578" />
    </button>
  </view>
</template>
<style scoped>
.account-hint {
  background: #e7f3ec;
  border: 1px solid #d8eade;
  border-radius: 14px;
  margin: 12px 0;
  overflow: hidden;
}
.account-hint-open {
  flex: 1;
  min-width: 0;
  padding: 13px 0 13px 14px;
  gap: 10px;
  color: #185c46;
  text-align: left;
  line-height: 1.45;
}
.hint-body {
  flex: 1;
  min-width: 0;
}
.hint-title {
  font-size: 14px;
  font-weight: 650;
}
.hint-desc {
  font-size: 12px;
  color: #456a5a;
  margin-top: 2px;
}
.hint-action {
  font-size: 13px;
  white-space: nowrap;
  font-weight: 650;
}
.hint-dismiss {
  width: 38px;
  min-height: 44px;
  justify-content: center;
  padding: 0;
}
@media (max-width: 380px) {
  .hint-desc {
    display: none;
  }
  .account-hint-open {
    padding-left: 10px;
    gap: 6px;
  }
  .hint-title {
    font-size: 13px;
  }
}
@media (min-width: 900px) {
  .account-hint-open {
    padding: 14px 6px 14px 18px;
    gap: 14px;
  }
  .hint-body {
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
  }
  .hint-title {
    font-size: 15px;
  }
  .hint-desc,
  .hint-action {
    font-size: 14px;
  }
}
</style>
