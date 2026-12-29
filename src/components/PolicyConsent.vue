<script setup lang="ts">
import { go } from '@/lib/store'

defineProps<{ join?: boolean; checked?: boolean; busy?: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
function open(doc: 'terms' | 'privacy' | 'account') {
  go('/pages/legal?doc=' + doc)
}
</script>

<template>
  <view class="policy-links">
    <button
      v-if="join"
      class="policy-consent"
      role="checkbox"
      tabindex="0"
      :aria-checked="!!checked"
      aria-label="我已阅读并同意用户协议和隐私政策"
      :disabled="busy"
      @tap="emit('toggle')"
      @keydown.enter.stop.prevent="emit('toggle')"
      @keydown.space.stop.prevent="emit('toggle')"
    >
      <text class="box" :class="{ selected: checked }">{{ checked ? '✓' : '' }}</text>
      已阅读并同意
    </button>
    <button
      class="policy-terms"
      role="button"
      tabindex="0"
      :disabled="busy"
      @tap="open('terms')"
      @keydown.enter.stop.prevent="open('terms')"
      @keydown.space.stop.prevent="open('terms')"
    >
      《用户协议》
    </button>
    <button
      class="policy-privacy"
      role="button"
      tabindex="0"
      :disabled="busy"
      @tap="open('privacy')"
      @keydown.enter.stop.prevent="open('privacy')"
      @keydown.space.stop.prevent="open('privacy')"
    >
      《隐私政策》
    </button>
    <button
      v-if="!join"
      class="policy-account"
      role="button"
      tabindex="0"
      :disabled="busy"
      @tap="open('account')"
      @keydown.enter.stop.prevent="open('account')"
      @keydown.space.stop.prevent="open('account')"
    >
      注销说明
    </button>
  </view>
</template>

<style scoped>
.policy-links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin-top: 10px;
  font-size: 13px;
  color: #106346;
}
.policy-consent,
.policy-terms,
.policy-privacy,
.policy-account {
  min-height: 40px;
  line-height: 40px;
}
.policy-consent {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #405e51;
}
.box {
  width: 18px;
  height: 18px;
  border: 1px solid #648273;
  border-radius: 5px;
  line-height: 16px;
  font-weight: bold;
}
.selected {
  background: #126b50;
  border-color: #126b50;
  color: white;
}
@media (max-width: 360px) {
  .policy-links {
    font-size: 12px;
  }
  .policy-consent {
    gap: 4px;
  }
}
</style>
