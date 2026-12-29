<script setup lang="ts">
import { computed } from 'vue'
import type { Member } from '@/lib/model'
import { badgeLabel } from '@/lib/memberBadges'

const props = defineProps<{
  user: Pick<Member, 'name' | 'role' | 'active' | 'badge'>
  wrap?: boolean
  stacked?: boolean
}>()
const label = computed(() => badgeLabel(props.user))
</script>

<template>
  <view class="member-name" :class="{ wrap, stacked }">
    <text class="nickname-text">{{ user.name }}</text>
    <view
      v-if="label"
      class="member-badge"
      :class="user.role === 'admin' ? 'badge-admin' : user.badge?.tone"
      :aria-label="'身份马甲 ' + label"
    >
      <view v-if="user.role === 'admin'" class="verified" aria-hidden="true" />
      <text>{{ label }}</text>
    </view>
  </view>
</template>

<style scoped>
.member-name {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
  text-align: inherit;
}
.nickname-text {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.member-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  flex: none;
  max-width: 70%;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
  line-height: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-all;
  text-align: center;
}
.badge-admin {
  gap: 3px;
  color: #116448;
  background: #def3e9;
}
.verified {
  flex: none;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #167450;
  position: relative;
}
.verified::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 2px;
  width: 3px;
  height: 5px;
  transform: rotate(45deg);
  border: solid #fff;
  border-width: 0 1.5px 1.5px 0;
}
.blue {
  color: #255b94;
  background: #e9f3ff;
}
.amber {
  color: #905016;
  background: #fff2da;
}
.violet {
  color: #6b46a0;
  background: #f2edff;
}
.rose {
  color: #a63c63;
  background: #fcebf1;
}
.wrap {
  flex-wrap: wrap;
}
.wrap .nickname-text {
  white-space: normal;
  word-break: break-all;
}
.stacked {
  flex-direction: column;
  gap: 3px;
}
.stacked .member-badge,
.wrap .member-badge {
  max-width: 100%;
}
.stacked .member-badge {
  padding: 1px 3px;
  font-size: 10px;
  line-height: 14px;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .member-name {
    gap: 7px;
  }
  .member-badge {
    font-size: 12px;
    padding: 2px 7px;
    line-height: 16px;
  }
}
/* #endif */
</style>
