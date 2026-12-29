<template>
  <view class="listing-card">
    <button class="panel listing-main" role="button" tabindex="0" @tap="open">
      <view class="cover" :class="{ service: item.category === '服务', used: item.category === '闲置' }">
        <view v-if="cover && failed !== cover" class="listing-image">
          <SmartCover :src="cover" :eager="eager" @error="failed = $event" />
        </view>
        <view v-else class="listing-placeholder" aria-hidden="true">
          <view class="motif">
            <DnIcon :name="symbol" color="green" :size="58" />
          </view>
        </view>
        <text class="category">{{ item.category }}</text>
        <text v-if="mine" class="listing-status" :class="{ closed: item.status !== 'active' }">
          {{ status }}
        </text>
      </view>
      <view class="info">
        <view class="listing-title">{{ item.title }}</view>
        <view class="listing-price">{{ priceLabel(item.priceFen) }}</view>
        <view class="row author" :class="{ shareable: item.status === 'active' }">
          <Avatar :user="author" :size="38" />
          <view class="cut"><MemberName :user="author" :stacked="true" /></view>
        </view>
      </view>
    </button>
    <view v-if="item.status === 'active'" class="listing-share">
      <ShareTrigger :item="item" icon-only />
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Listing } from '@/lib/model'
import { priceLabel } from '@/lib/money'
import { go, member } from '@/lib/store'
import ShareTrigger from '@/components/ShareTrigger.vue'
import MemberName from '@/components/MemberName.vue'
import Avatar from './Avatar.vue'
import DnIcon from './Icon.vue'
import SmartCover from './SmartCover.vue'

const props = defineProps<{ item: Listing; mine: boolean; eager?: boolean }>()
const author = computed(() => member(props.item.authorId))
const cover = computed(() => props.item.images[0])
const failed = ref('')
watch(cover, () => {
  failed.value = ''
})
const symbol = computed(
  () => ({ 产品: 'megaphone', 服务: 'messages-square', 闲置: 'arrow-up-right' })[props.item.category],
)
const status = computed(() => {
  if (props.item.status === 'hidden') return '已下架'
  if (props.item.status === 'sold') return props.item.category === '服务' ? '已结束' : '已售'
  return '在售'
})
function open() {
  go('/pages/listing?id=' + encodeURIComponent(props.item.id))
}
</script>

<style scoped>
.listing-card {
  position: relative;
  min-width: 0;
  height: 100%;
}
.panel.listing-main {
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0;
  border-radius: 14px;
  text-align: left;
  height: 100%;
}
.cover {
  width: 100%;
  height: 0;
  padding-top: 76%;
  position: relative;
  overflow: hidden;
  background: #e3f1e6;
}
.service {
  background: #dfeeed;
}
.used {
  background: #f4ead7;
}
.listing-image,
.listing-placeholder {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
}
.listing-placeholder,
.motif {
  display: flex;
  align-items: center;
  justify-content: center;
}
.listing-placeholder {
  background:
    radial-gradient(circle at 0 115%, #ffffff70 0%, #ffffff70 33%, transparent 34%),
    radial-gradient(circle at 100% -20%, #fff5 0%, #fff5 36%, transparent 37%);
}
.motif {
  margin-top: 12px;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: #ffffffb8;
}
.category,
.listing-status {
  position: absolute;
  top: 8px;
  left: 8px;
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11px;
  font-weight: 600;
  color: #284b3c;
  background: #fffffff2;
}
.listing-status {
  left: auto;
  right: 8px;
  color: white;
  background: #126b50;
}
.closed {
  background: #46544f;
}
.info {
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 10px 12px 13px;
}
.listing-title {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
  white-space: normal;
  height: 42px;
  line-height: 21px;
  font-size: 14px;
  font-weight: 600;
}
.listing-price {
  color: #126b50;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.35;
  word-break: break-all;
  margin: 7px 0 10px;
}
.author {
  margin-top: auto;
  min-height: 22px;
  gap: 6px;
  font-size: 12px;
  color: #61736a;
}
.author.shareable {
  padding-right: 34px;
}
.listing-share {
  position: absolute;
  right: 6px;
  bottom: 7px;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .panel.listing-main:hover {
    border-color: #a5c6b5;
    box-shadow: 0 4px 14px #163e2810;
  }
  .category,
  .listing-status {
    top: 12px;
    font-size: 12px;
    padding: 3px 8px;
  }
  .category {
    left: 12px;
  }
  .listing-status {
    right: 12px;
  }
  .motif {
    width: 68px;
    height: 68px;
  }
  .info {
    padding: 14px 16px 16px;
  }
  .listing-title {
    font-size: 16px;
    line-height: 24px;
    height: 48px;
  }
  .listing-price {
    font-size: 20px;
    margin: 8px 0 12px;
  }
  .author {
    font-size: 13px;
    gap: 8px;
  }
  .listing-share {
    right: 10px;
    bottom: 10px;
  }
}
/* #endif */
</style>
