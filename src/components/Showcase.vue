<template>
  <view v-if="phase === 'ready' && state.me.active" class="page showcase" @keydown="press">
    <view class="between heading">
      <view class="row scopes">
        <button
          class="showcase-all"
          :class="{ current: !mine }"
          role="button"
          tabindex="0"
          :aria-pressed="!mine"
          @tap="switchScope(false)"
        >
          小橱窗
        </button>
        <button
          class="showcase-mine"
          :class="{ current: mine }"
          role="button"
          tabindex="0"
          :aria-pressed="mine"
          @tap="switchScope(true)"
        >
          我的橱窗
        </button>
      </view>
      <button class="primary listing-create" role="button" tabindex="0" @tap="create">
        <DnIcon name="plus" color="white" :size="32" />
        发布
      </button>
    </view>

    <view class="filters">
      <view class="row listing-search">
        <DnIcon name="search" color="muted" :size="34" />
        <input
          class="listing-query"
          v-model="query"
          :maxlength="80"
          aria-label="搜索橱窗"
          placeholder="搜索标题、介绍或发布人"
          confirm-type="search"
        />
        <button
          v-if="query"
          class="clear-query"
          role="button"
          tabindex="0"
          aria-label="清空搜索"
          @tap="query = ''"
        >
          <DnIcon name="x" color="muted" :size="30" />
        </button>
      </view>
      <view class="row categories">
        <button
          v-for="name in categories"
          :key="name"
          class="listing-filter"
          :class="{ selected: category === name }"
          role="button"
          tabindex="0"
          :aria-pressed="category === name"
          @tap="category = name"
        >
          {{ name }}
        </button>
      </view>
    </view>

    <view v-if="results.length" class="listing-grid">
      <ListingCard
        v-for="(item, i) in results.slice(0, limit)"
        :key="item.id"
        :item="item"
        :mine="mine"
        :eager="i < 4"
      />
    </view>
    <view v-else class="panel listing-empty">
      <view class="storefront" aria-hidden="true"><view class="awning" /></view>
      <view class="empty-title">
        {{ filtered ? '没有找到匹配的内容' : mine ? '你的橱窗还是空的' : '还没有人上架' }}
      </view>
      <view class="empty-description">
        {{ filtered ? '换个关键词，或看看其他分类。' : '把做好的产品、擅长的服务或闲置好物分享给社区伙伴。' }}
      </view>
      <button v-if="filtered" class="secondary reset-filters" role="button" tabindex="0" @tap="reset">
        清除筛选
      </button>
      <button v-else class="primary empty-create" role="button" tabindex="0" @tap="create">发布第一件</button>
    </view>
    <button v-if="results.length > limit" class="more" role="button" tabindex="0" @tap="limit += 24">
      查看更多
    </button>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { listingCategories } from '@/lib/model'
import { identityText } from '@/lib/memberBadges'
import { go, member, phase, state } from '@/lib/store'
import DnIcon from './Icon.vue'
import ListingCard from './ListingCard.vue'
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ initialMine?: boolean }>()
const categories = ['全部', ...listingCategories]
const mine = ref(!!props.initialMine)
const category = ref('全部')
const query = ref('')
const limit = ref(24)
const filtered = computed(() => category.value !== '全部' || !!query.value.trim())
const results = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return state.listings.filter((item) => {
    if (mine.value ? item.authorId !== state.me.id : item.status !== 'active') return false
    if (category.value !== '全部' && item.category !== category.value) return false
    return (
      !keyword ||
      [item.title, item.body, identityText(member(item.authorId))].some((value) =>
        value.toLowerCase().includes(keyword),
      )
    )
  })
})

function create() {
  go('/pages/write?kind=listing')
}
function reset() {
  category.value = '全部'
  query.value = ''
  limit.value = 24
}
function switchScope(value: boolean) {
  if (value === mine.value) return
  mine.value = value
  reset()
}
watch(
  () => props.initialMine,
  (value) => switchScope(!!value),
)
watch(
  () => state.me.id,
  () => {
    mine.value = false
    reset()
  },
)
watch([query, category], () => {
  limit.value = 24
})
function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
</script>

<style scoped>
.showcase {
  color: #192d26;
}
.heading {
  margin-bottom: 18px;
}
.scopes {
  gap: 18px;
}
.showcase-all,
.showcase-mine {
  padding: 7px 0;
  font-size: 16px;
  font-weight: 600;
  color: #64776e;
}
.scopes .current {
  color: #172e24;
  font-size: 20px;
  font-weight: 700;
}
.listing-create {
  font-size: 14px;
  gap: 4px;
  min-height: 38px;
  padding: 0 16px;
}
.listing-search {
  height: 42px;
  padding: 0 12px;
  background: #fff;
  border: 1px solid #e0e8e3;
  border-radius: 12px;
  gap: 9px;
}
.listing-query {
  flex: 1;
  min-width: 0;
  height: 100%;
  font-size: 14px;
}
.clear-query {
  padding: 10px;
  margin-right: -8px;
}
.categories {
  margin: 14px 0 16px;
  gap: 6px;
}
.listing-filter {
  color: #51635b;
  padding: 6px 14px;
  font-size: 14px;
  border-radius: 18px;
}
.listing-filter.selected {
  color: #126b50;
  background: #e1efe6;
  font-weight: 600;
}
.listing-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.listing-empty {
  text-align: center;
  padding: 64px 20px;
}
.storefront {
  position: relative;
  margin: 12px auto 24px;
  border-radius: 4px 4px 8px 8px;
  width: 66px;
  height: 50px;
  background: #d7e9dc;
  border-bottom: 4px solid #8cbea0;
}
.storefront::before,
.storefront::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 10px;
  width: 16px;
  height: 23px;
  background: #fff;
  border-radius: 3px 3px 0 0;
}
.storefront::after {
  bottom: 9px;
  left: 32px;
  width: 24px;
  height: 14px;
  border-radius: 3px;
}
.awning {
  position: absolute;
  top: -8px;
  left: -7px;
  height: 20px;
  width: 80px;
  border-radius: 9px 9px 5px 5px;
  background: repeating-linear-gradient(90deg, #267759 0, #267759 16px, #9ecdb0 16px, #9ecdb0 32px);
}
.empty-title {
  font-size: 18px;
  font-weight: 600;
}
.empty-description {
  font-size: 14px;
  max-width: 260px;
  margin: 8px auto 22px;
  line-height: 1.7;
  color: #64776e;
}
.listing-empty .reset-filters,
.listing-empty .empty-create {
  width: 126px;
  min-height: 40px;
  margin: auto;
  padding: 0;
  font-size: 14px;
}
.more {
  margin: 20px auto 0;
  padding: 10px 22px;
  font-size: 14px;
  color: #126b50;
}
/* #ifdef H5 */
.listing-search:focus-within {
  border-color: #328865;
}
.listing-filter:hover,
.showcase-all:hover,
.showcase-mine:hover {
  color: #126b50;
}
@media screen and (min-width: 960px) {
  .page.showcase {
    padding: 0;
    max-width: none;
  }
  .heading {
    margin-bottom: 22px;
  }
  .scopes {
    gap: 24px;
  }
  .showcase-all,
  .showcase-mine {
    padding: 0;
  }
  .scopes .current {
    font-size: 26px;
  }
  .listing-create {
    padding: 0 22px;
    border-radius: 10px;
  }
  .filters {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    margin-bottom: 20px;
  }
  .listing-search {
    order: 1;
    width: 330px;
  }
  .categories {
    margin: 0;
  }
  .listing-filter {
    padding: 7px 18px;
  }
  .listing-grid {
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    gap: 18px;
  }
  .listing-empty {
    padding: 100px 20px;
  }
}
/* #endif */
</style>
