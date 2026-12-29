<script setup lang="ts">
import { computed, ref } from 'vue'
import { act, confirm, member, state, toast } from '@/lib/store'

const props = defineProps<{ memberId: string }>()
const blocked = computed(() => state.blockedIds.includes(props.memberId))
const busy = ref(false)

async function toggle() {
  if (busy.value) return
  const owner = state.me.id
  const memberId = props.memberId
  const next = !blocked.value
  busy.value = true
  try {
    const agreed = await confirm(
      next ? '拉黑该成员？' : '解除拉黑？',
      '「' +
        member(memberId).name +
        '」' +
        (next
          ? '与你将无法私聊、私聊分享或交换微信，已有微信交换也会结束。共同活动群不受影响。可在消息页解除。'
          : '将从你的黑名单移除。原有微信交换不会恢复。'),
    )
    if (!agreed || owner !== state.me.id || memberId !== props.memberId || blocked.value === next) return
    if (await act('blockMember', { memberId, blocked: next })) toast(next ? '已拉黑' : '已解除拉黑')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button
    class="chat-block"
    role="button"
    tabindex="0"
    :disabled="busy"
    @tap="toggle"
    @keydown.enter.stop.prevent="toggle"
    @keydown.space.stop.prevent="toggle"
  >
    {{ blocked ? '解除拉黑' : '拉黑' }}
  </button>
</template>

<style scoped>
.chat-block {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  padding: 0 16rpx;
  margin: 0;
  border-radius: 16rpx;
  color: #126b50;
  background: #eff7f2;
  font-size: 25rpx;
  white-space: nowrap;
}
/* #ifdef H5 */
@media (min-width: 960px) {
  .chat-block {
    padding: 0 16px;
    font-size: 14px;
    border-radius: 9px;
  }
  .chat-block:hover {
    background: #e0f0e7;
  }
}
/* #endif */
</style>
