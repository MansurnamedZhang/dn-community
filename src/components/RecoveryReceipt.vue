<script setup lang="ts">
import { ref } from 'vue'
import DnIcon from '@/components/Icon.vue'
import { protectPageDraft } from '@/lib/pageRecovery'
import { keyboardButton } from '@/lib/webLayout'

const props = defineProps<{ code: string }>()
defineEmits<{ done: [] }>()
const copyStatus = ref('')
protectPageDraft(() => !!props.code)

async function copy() {
  try {
    await navigator.clipboard.writeText(props.code)
    copyStatus.value = '已复制，请粘贴到安全的地方。'
  } catch {
    copyStatus.value = '浏览器无法复制，请长按或选中备用码手动复制。'
  }
}
</script>

<template>
  <view class="recovery-receipt">
    <view>忘记密码时，输入这份备用码和新密码就能恢复账号。备用码只能使用一次，请勿转发给他人。</view>
    <view class="issued-code">
      <code class="recovery-code">{{ code }}</code>
      <button v-bind="keyboardButton" class="row recovery-copy" @tap="copy">
        <DnIcon name="copy" color="green" :size="31" aria-hidden="true" />
        复制备用码
      </button>
    </view>
    <view v-if="copyStatus" role="status" class="copy-status">{{ copyStatus }}</view>
    <view class="save-reminder">备用码仅展示这一次，请先保存在密码管理器或其他安全的地方。</view>
    <button v-bind="keyboardButton" class="primary recovery-done" @tap="$emit('done')">我已保存</button>
  </view>
</template>

<style scoped>
.recovery-receipt {
  line-height: 1.65;
  color: #4f655c;
}
.issued-code {
  margin-top: 16px;
  padding: 18px 14px 4px;
  border-radius: 14px;
  background: #edf7f1;
  text-align: center;
}
.recovery-code {
  display: block;
  color: #173e30;
  font: 700 18px/1.6 monospace;
  letter-spacing: 1px;
  overflow-wrap: anywhere;
  -webkit-user-select: all;
  user-select: all;
}
.recovery-copy {
  color: #126b50;
  min-height: 44px;
  font-weight: 600;
  width: fit-content;
  margin: 4px auto 0;
  gap: 6px;
}
.copy-status {
  margin-top: 8px;
  text-align: center;
  color: #126b50;
  font-size: 13px;
}
.save-reminder {
  margin: 16px 0;
  font-weight: 600;
  color: #8c5413;
}
.recovery-done {
  width: 100%;
  font-size: 15px;
  min-height: 44px;
}
</style>
