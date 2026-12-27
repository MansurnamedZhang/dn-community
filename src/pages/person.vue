<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { back, detail, img, phase, state, timeAgo } from '@/lib/store'
import ProfileCard from '@/components/ProfileCard.vue'
import DnIcon from '@/components/Icon.vue'

const id = ref('')
onLoad((query) => {
  id.value = query?.id || ''
})
const user = computed(() => state.members.find((item) => item.id === id.value))
const entries = computed(() => state.entries.filter((item) => item.authorId === id.value))
const kinds = { event: '活动', topic: '话题', note: '动态' }
</script>

<template>
  <view class="page person">
    <template v-if="user">
      <ProfileCard :user="user" :editable="user.id === state.me.id" />
      <view class="section-title heading">
        发布记录
        <text class="hint">{{ entries.length }}</text>
      </view>
      <view v-if="!entries.length" class="panel empty">暂时没有发布内容</view>
      <view v-else class="panel publications">
        <view v-for="item in entries" :key="item.id" class="row publication" @tap="detail(item.id)">
          <image v-if="item.images.length" class="cover" :src="img(item.images[0])" mode="aspectFill" />
          <view class="summary">
            <view class="subject">{{ item.title || item.body }}</view>
            <view class="hint">
              {{ kinds[item.kind] }} · {{ item.category }} · {{ timeAgo(item.createdAt) }}
            </view>
          </view>
          <DnIcon name="chevron-right" color="muted" :size="32" />
        </view>
      </view>
    </template>
    <view v-else-if="phase !== 'init'" class="empty" @tap="back()">暂时无法查看该成员资料，点此返回</view>
  </view>
</template>

<style scoped>
.person {
  padding-top: 24rpx;
  padding-bottom: 64rpx;
}
.heading {
  margin: 42rpx 0 22rpx;
}
.publications {
  padding-top: 0;
  padding-bottom: 0;
}
.publication {
  padding: 30rpx 0;
}
.publication + .publication {
  border-top: 1rpx solid #edf0ed;
}
.cover {
  width: 104rpx;
  height: 104rpx;
  border-radius: 16rpx;
  margin-right: 24rpx;
}
.summary {
  flex: 1;
  min-width: 0;
  margin-right: 18rpx;
}
.subject {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  margin-bottom: 10rpx;
  font-weight: 600;
}
</style>
