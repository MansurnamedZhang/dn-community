<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { back, detail, phase, state, timeAgo } from '@/lib/store'
import ProfileCard from '@/components/ProfileCard.vue'
import ChatBlockButton from '@/components/ChatBlockButton.vue'
import ListingCard from '@/components/ListingCard.vue'
import ShareSheet from '@/components/ShareSheet.vue'
import { usePageShare } from '@/lib/share'
const { sharing, closeShare, shareMessage } = usePageShare()
// #ifdef MP-WEIXIN
import { onShareAppMessage } from '@dcloudio/uni-app'
onShareAppMessage(shareMessage)
// #endif
import SmartCover from '@/components/SmartCover.vue'
import { priceLabel } from '@/lib/money'
import DnIcon from '@/components/Icon.vue'
// #ifdef H5
import { useDesktop } from '@/lib/webLayout'
import PageBar from '@/components/web/PageBar.vue'
import WebIcon from '@/components/web/WebIcon.vue'

const desktop = useDesktop()
const icons = { event: 'calendar-days', topic: 'messages-square', note: 'image' }
const selected = ref('全部')
// #endif

const id = ref('')
onLoad((query) => {
  id.value = query?.id || ''
})
const user = computed(() => state.members.find((item) => item.id === id.value))
const listings = computed(() =>
  state.listings.filter((e) => e.authorId === id.value && e.status === 'active'),
)
const entries = computed(() => state.entries.filter((item) => item.authorId === id.value && !item.hidden))
const kinds = { event: '活动', topic: '话题', note: '动态' }
const publications = computed(() => {
  // #ifdef H5
  if (desktop.value && selected.value !== '全部')
    return entries.value.filter((item) => kinds[item.kind] === selected.value)
  // #endif
  return entries.value
})
</script>

<template>
  <!-- #ifdef H5 -->
  <PageBar title="成员主页" />
  <!-- #endif -->
  <view class="page person">
    <template v-if="user">
      <view>
        <ProfileCard :user="user" :editable="user.id === state.me.id" />
        <view
          v-if="
            state.me.active && user.id !== state.me.id && (user.active || state.blockedIds.includes(user.id))
          "
          class="profile-safety row"
        >
          <text v-if="state.blockedIds.includes(user.id)" class="hint">已拉黑，双方无法私聊</text>
          <ChatBlockButton :member-id="user.id" />
        </view>
      </view>
      <view class="activity">
        <template v-if="listings.length">
          <view class="section-title heading">
            小橱窗
            <text class="hint">{{ listings.length }}</text>
          </view>
          <view class="member-listings">
            <ListingCard
              v-for="(listing, i) in listings"
              :key="listing.id"
              :item="listing"
              :mine="false"
              :eager="i < 3"
            />
          </view>
        </template>
        <view class="between">
          <view class="section-title heading">
            发布记录
            <text class="hint">{{ publications.length }}</text>
          </view>
          <!-- #ifdef H5 -->
          <view v-if="desktop && entries.length" class="row filters">
            <button
              v-for="label in ['全部', ...Object.values(kinds)]"
              :key="label"
              role="button"
              tabindex="0"
              :class="{ selected: label === selected }"
              :aria-pressed="label === selected"
              @tap="selected = label"
              @keydown.enter.prevent="selected = label"
              @keydown.space.prevent="selected = label"
            >
              {{ label }}
            </button>
          </view>
          <!-- #endif -->
        </view>
        <view v-if="!publications.length" class="panel empty">
          <!-- #ifdef H5 -->
          <view v-if="desktop" class="row placeholder"><WebIcon name="inbox" :size="24" /></view>
          <!-- #endif -->
          暂时没有发布内容
        </view>
        <view v-else class="panel publications">
          <view
            v-for="(item, i) in publications"
            :key="item.id"
            class="row publication"
            @tap="detail(item.id)"
          >
            <view v-if="item.images.length" class="cover">
              <SmartCover :src="item.images[0]" :eager="!listings.length && i < 3" />
            </view>
            <!-- #ifdef H5 -->
            <view v-else-if="desktop" class="row fallback" :class="item.kind">
              <WebIcon :name="icons[item.kind]" :size="22" />
            </view>
            <!-- #endif -->
            <view class="summary">
              <view class="subject">{{ item.title || item.body || '图片分享' }}</view>
              <view class="hint">
                {{ kinds[item.kind] }} · {{ item.category }} · {{ timeAgo(item.createdAt) }}
                <text v-if="item.feeFen">· {{ priceLabel(item.feeFen) }}/人</text>
              </view>
            </view>
            <DnIcon name="chevron-right" color="muted" :size="32" />
          </view>
        </view>
      </view>
    </template>
    <view v-else-if="phase !== 'init'" class="empty" @tap="back()">暂时无法查看该成员资料，点此返回</view>
  </view>
  <ShareSheet v-if="sharing" :target="sharing" @close="closeShare" />
</template>

<style scoped>
.member-listings {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20rpx;
  margin-bottom: 38rpx;
}
/* #ifdef H5 */
@media (min-width: 1024px) {
  .member-listings {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }
}
/* #endif */
.person {
  padding-top: 24rpx;
  padding-bottom: 64rpx;
}
.profile-safety {
  margin-top: 14rpx;
  gap: 16rpx;
  justify-content: flex-end;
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
  overflow: hidden;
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
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .person {
    width: min(1120px, 100% - 64px);
    max-width: none;
    padding: 28px 0 64px;
    display: grid;
    grid-template-columns: minmax(280px, 31%) minmax(0, 1fr);
    gap: 24px;
    align-items: start;
  }
  .person > .empty {
    grid-column: 1 / -1;
    cursor: pointer;
  }
  .heading {
    margin: 0;
    font-size: 20px;
  }
  .heading .hint {
    font-size: 15px;
    font-weight: 500;
    margin-left: 4px;
  }
  .activity > .between {
    min-height: 36px;
    margin: 0 0 18px;
  }
  .filters {
    gap: 4px;
  }
  .filters button {
    padding: 0 14px;
    line-height: 34px;
    border-radius: 9px;
    color: #607169;
    font-size: 14px;
  }
  .filters .selected,
  .filters button:hover {
    color: #126b50;
    background: #e4f1ea;
  }
  .filters .selected {
    font-weight: 600;
  }
  .publications {
    padding: 0;
    overflow: hidden;
  }
  .publication {
    padding: 20px 24px;
    cursor: pointer;
  }
  .publication:hover {
    background: #f5faf7;
  }
  .subject {
    font-size: 16px;
    margin: 0 0 6px;
  }
  .cover,
  .fallback,
  .placeholder {
    width: 54px;
    height: 54px;
    border-radius: 12px;
    flex-shrink: 0;
    margin-right: 16px;
    justify-content: center;
    background: #ecf5ef;
    color: #126b50;
  }
  .fallback.topic {
    color: #735da0;
    background: #f4f0fc;
  }
  .fallback.note {
    color: #b0742f;
    background: #fcf4e6;
  }
  .activity .empty {
    padding: 82px 24px;
  }
  .placeholder {
    margin: 0 auto 14px;
    border-radius: 50%;
  }
}
/* #endif */
</style>
