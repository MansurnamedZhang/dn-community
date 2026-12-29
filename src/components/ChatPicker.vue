<script setup lang="ts">
import { computed, ref } from 'vue'
import { state } from '@/lib/store'
import { badgeLabel } from '@/lib/memberBadges'
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import DnIcon from '@/components/Icon.vue'

const emit = defineEmits<{ select: [id: string]; close: [] }>()
const query = ref('')
const people = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return state.members.filter(
    (user) =>
      user.active &&
      user.id !== state.me.id &&
      !state.unavailableDirectIds.includes(user.id) &&
      (!keyword ||
        [user.name, badgeLabel(user), ...user.tags].some((text) => text.toLowerCase().includes(keyword))),
  )
})
</script>

<template>
  <view class="panel chat-picker" @keydown.esc="emit('close')">
    <view class="search-wrap">
      <view class="row search">
        <DnIcon name="search" color="muted" :size="34" />
        <input
          class="search-input"
          v-model="query"
          focus
          placeholder="搜索成员昵称、身份或标签"
          aria-label="搜索成员昵称、身份或标签"
          confirm-type="search"
        />
        <button
          v-if="query"
          class="row clear"
          aria-label="清空搜索"
          role="button"
          tabindex="0"
          @tap="query = ''"
          @keydown.enter.prevent="query = ''"
          @keydown.space.prevent="query = ''"
        >
          <DnIcon name="x" color="muted" :size="32" />
        </button>
      </view>
    </view>
    <view v-if="!people.length" class="empty">
      {{ query.trim() ? '没有找到成员，换个昵称、身份或标签试试' : '暂时没有其他成员' }}
    </view>
    <button
      v-for="person in people"
      :key="person.id"
      class="row chat-person"
      role="button"
      tabindex="0"
      @tap="emit('select', person.id)"
      @keydown.enter.prevent="emit('select', person.id)"
      @keydown.space.prevent="emit('select', person.id)"
    >
      <Avatar :user="person" :size="76" />
      <view class="identity">
        <view class="cut name"><MemberName :user="person" /></view>
        <view v-if="person.tags.length" class="cut hint">{{ person.tags.join(' · ') }}</view>
      </view>
      <DnIcon name="message-circle" color="green" :size="36" />
    </button>
  </view>
</template>

<style scoped>
.chat-picker {
  padding: 0;
  overflow: hidden;
}
.search-wrap {
  padding: 24rpx 28rpx 6rpx;
}
.search {
  padding: 0 20rpx;
  min-height: 76rpx;
  gap: 14rpx;
  border-radius: 18rpx;
  background: #f3f6f4;
}
.clear {
  height: 72rpx;
}
.search-input,
.identity {
  min-width: 0;
  flex: 1;
}
.chat-person {
  padding: 24rpx 28rpx;
  text-align: left;
  gap: 20rpx;
  width: 100%;
  border-radius: 0;
}
.chat-person + .chat-person {
  border-top: 1rpx solid #edf0ed;
}
.name {
  font-weight: 600;
}
.hint {
  margin-top: 4rpx;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .chat-person {
    padding: 14px 18px;
    gap: 14px;
  }
  .chat-person:hover {
    background: #f5faf7;
  }
  .search:focus-within {
    box-shadow: inset 0 0 0 1px #78bb9d;
  }
}
/* #endif */
</style>
