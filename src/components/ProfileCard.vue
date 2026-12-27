<script setup lang="ts">
import type { Member } from '@/lib/model'
import { go } from '@/lib/store'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'

defineProps<{ user: Member; editable?: boolean }>()
</script>

<template>
  <view class="panel profile">
    <view class="row">
      <Avatar :user="user" :size="112" />
      <view class="identity">
        <view class="section-title">{{ user.name }}</view>
        <view class="hint role">
          {{ !user.active ? '已离开社区' : user.role === 'admin' ? '社区管理员' : '社区成员' }}
        </view>
      </view>
      <button v-if="editable" class="row edit" @tap="go('/pages/edit')">
        <DnIcon name="pencil" color="green" :size="26" />
        编辑资料
      </button>
    </view>
    <view v-if="user.bio" class="bio">{{ user.bio }}</view>
    <view v-if="user.tags.length" class="row interests">
      <text v-for="tag in user.tags" :key="tag" class="tag">{{ tag }}</text>
    </view>
    <view v-if="user.offer || user.seek" class="exchange">
      <view v-if="user.offer" class="line">
        <text class="label">能提供</text>
        <text class="value">{{ user.offer }}</text>
      </view>
      <view v-if="user.seek" class="line">
        <text class="label">在寻找</text>
        <text class="value">{{ user.seek }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.profile {
  word-break: break-all;
}
.identity {
  flex: 1;
  min-width: 0;
  margin: 0 20rpx 0 24rpx;
}
.role {
  margin-top: 6rpx;
}
.edit {
  flex-shrink: 0;
  gap: 10rpx;
  margin: 0;
  padding: 0 20rpx;
  border-radius: 40rpx;
  font-size: 24rpx;
  line-height: 64rpx;
  color: #167450;
  background: #e4f2e8;
}
.bio,
.exchange {
  margin-top: 26rpx;
  font-size: 28rpx;
  line-height: 1.65;
  white-space: pre-wrap;
}
.interests {
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 20rpx;
}
.exchange {
  padding-top: 24rpx;
  border-top: 1rpx solid #edf0ed;
}
.line {
  display: flex;
}
.line + .line {
  margin-top: 14rpx;
}
.label {
  flex-shrink: 0;
  margin-right: 24rpx;
  color: #167450;
  font-weight: 600;
}
.value {
  flex: 1;
  min-width: 0;
}
</style>
