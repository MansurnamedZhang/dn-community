<script setup lang="ts">
import type { Member } from '@/lib/model'
import { go, openChat, state } from '@/lib/store'
import Avatar from '@/components/Avatar.vue'
import DnIcon from '@/components/Icon.vue'
// #ifdef H5
import { useDesktop } from '@/lib/webLayout'
import WebIcon from '@/components/web/WebIcon.vue'

const desktop = useDesktop()
// #endif

defineProps<{ user: Member; editable?: boolean }>()
</script>

<template>
  <view class="panel profile">
    <view class="row profile-head">
      <Avatar :user="user" :size="112" />
      <view class="identity">
        <view class="section-title">{{ user.name }}</view>
        <view class="hint role" :class="{ admin: user.active && user.role === 'admin' }">
          <!-- #ifdef H5 -->
          <WebIcon v-if="desktop && user.active && user.role === 'admin'" name="badge-check" :size="15" />
          <!-- #endif -->
          {{ !user.active ? '已离开社区' : user.role === 'admin' ? '社区管理员' : '社区成员' }}
        </view>
      </view>
      <button v-if="editable" class="row edit" @tap="go('/pages/edit')">
        <DnIcon name="pencil" color="green" :size="26" />
        编辑资料
      </button>
      <button
        v-else-if="user.active && user.id !== state.me.id"
        class="row edit direct-chat"
        role="button"
        tabindex="0"
        @tap="openChat('direct', user.id)"
        @keydown.enter.prevent="openChat('direct', user.id)"
      >
        <DnIcon name="message-circle" color="green" :size="28" />
        发私聊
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
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .profile {
    display: flex;
    flex-direction: column;
    padding: 26px 22px 22px;
    word-break: normal;
    overflow-wrap: anywhere;
  }
  .profile-head {
    flex-direction: column;
    text-align: center;
  }
  .profile-head :deep(.picture) {
    width: 78px !important;
    height: 78px !important;
    box-shadow: 0 0 0 4px #eff6f2;
  }
  .identity {
    width: 100%;
    margin: 15px 0 0;
  }
  .identity .section-title {
    font-size: 20px;
  }
  .role {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-top: 5px;
    font-size: 13px;
  }
  .role.admin {
    color: #126b50;
    font-weight: 500;
  }
  .edit {
    margin-top: 16px;
    justify-content: center;
    width: 100%;
    gap: 7px;
    line-height: 36px;
    font-size: 14px;
    color: #126b50;
    background: #edf6f1;
    border-radius: 9px;
    font-weight: 600;
  }
  .edit:hover {
    background: #e1f1e8;
  }
  .bio,
  .exchange {
    font-size: 14px;
    color: #465a51;
    line-height: 1.75;
    margin-top: 18px;
  }
  .interests {
    margin-top: 14px;
    gap: 7px;
  }
  .interests .tag {
    max-width: 100%;
    padding: 4px 9px;
    background: #f1f5f3;
    color: #466254;
  }
  .exchange {
    padding-top: 16px;
  }
  .line {
    flex-direction: column;
    gap: 4px;
  }
  .line + .line {
    margin-top: 14px;
  }
  .label {
    color: #126b50;
    font-size: 13px;
  }
}
/* #endif */
</style>
