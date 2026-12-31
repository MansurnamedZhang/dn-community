<script setup lang="ts">
import { computed, ref } from 'vue'
import { detail, eventTime, member, now, state } from '@/lib/store'
import { identityText } from '@/lib/memberBadges'
import type { Entry } from '@/lib/model'
import MemberName from '@/components/MemberName.vue'

const filters = ['全部', '未开始', '已开始', '已取消', '已下架']
const status = ref('全部')
const search = ref('')

function eventStatus(item: Entry) {
  if (item.cancelled) return '已取消'
  return (item.startsAt ?? 0) > now.value ? '未开始' : '已开始'
}

const events = computed(() => state.entries.filter((item) => item.kind === 'event'))
const hiddenCount = computed(() => events.value.filter((item) => item.hidden).length)
const visible = computed(() => {
  const query = search.value.trim().toLowerCase()
  return events.value.filter((item) => {
    if (status.value === '已下架') {
      if (!item.hidden) return false
    } else if (status.value !== '全部' && status.value !== eventStatus(item)) return false
    return (
      !query ||
      item.title.toLowerCase().includes(query) ||
      identityText(member(item.authorId)).toLowerCase().includes(query)
    )
  })
})
</script>

<template>
  <view class="panel admin-events">
    <view class="between">
      <view class="section-title">活动列表</view>
      <text class="event-count">共 {{ events.length }} 场 · 已下架 {{ hiddenCount }} 场</text>
    </view>
    <view class="event-tools">
      <input
        v-model="search"
        class="field event-search"
        aria-label="搜索活动名称或发布者"
        placeholder="搜索活动名称或发布者"
        confirm-type="search"
      />
      <view class="row event-filters">
        <button
          v-for="option in filters"
          :key="option"
          class="event-filter"
          :class="{ active: status === option }"
          role="button"
          tabindex="0"
          :aria-pressed="status === option"
          @tap="status = option"
          @keydown.enter.prevent="status = option"
          @keydown.space.prevent="status = option"
        >
          {{ option }}
        </button>
      </view>
    </view>
    <view v-if="!visible.length" class="empty">
      {{ events.length ? '没有符合条件的活动' : '暂无活动' }}
    </view>
    <view
      v-for="item in visible"
      :key="item.id"
      class="event-row tap"
      role="button"
      tabindex="0"
      @tap="detail(item.id)"
      @keydown.enter.prevent="detail(item.id)"
      @keydown.space.prevent="detail(item.id)"
    >
      <view class="event-main">
        <view class="row event-heading">
          <text class="event-title">{{ item.title }}</text>
          <text v-if="item.hidden" class="tag event-hidden">已下架</text>
          <text class="tag" :class="{ muted: item.cancelled }">{{ eventStatus(item) }}</text>
        </view>
        <view class="row event-meta">
          <text>{{ eventTime(item.startsAt || 0) }}</text>
          <text>已报名 {{ item.attendeeCount ?? item.attendees.length }}/{{ item.capacity }} 人</text>
        </view>
        <view class="row event-host">
          <text class="host-label">发布者</text>
          <MemberName :user="member(item.authorId)" wrap />
          <text v-if="item.proxy" class="tag">代发</text>
          <text
            v-if="item.createdBy && item.createdBy !== item.authorId"
            class="tag"
          >{{ member(item.createdBy).name || '已离开成员' }} 创建</text>
        </view>
        <view v-if="item.hidden" class="event-reason">下架说明：{{ item.hiddenReason || '未填写' }}</view>
      </view>
      <text class="event-action" :class="{ restore: item.hidden && !item.cancelled }">
        {{ item.cancelled ? '查看详情' : item.hidden ? '查看并恢复' : '查看并下架' }}
      </text>
    </view>
  </view>
</template>

<style scoped>
.admin-events {
  grid-column: 1 / -1;
  padding-bottom: 8px;
}
.event-count,
.event-meta,
.event-host,
.event-reason {
  color: #607169;
  font-size: 13px;
}
.event-tools {
  margin: 16px 0 6px;
}
.event-search {
  height: 40px;
  font-size: 14px;
  padding: 0 12px;
  border-radius: 9px;
}
.event-search:focus-within {
  box-shadow: 0 0 0 2px #c4dfd0;
}
.event-filters {
  margin-top: 10px;
  gap: 3px;
}
.event-filter {
  flex: 1;
  min-width: 0;
  line-height: 36px;
  border-radius: 9px;
  font-size: 13px;
  color: #52665c;
}
.event-filter.active,
.event-action.restore {
  color: #126b50;
  background: #dfeee6;
  font-weight: 600;
}
.event-row {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 0;
  border-top: 1px solid #edf0ed;
}
.event-main {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}
.event-heading,
.event-meta {
  gap: 6px 10px;
  flex-wrap: wrap;
}
.event-title {
  font-size: 16px;
  font-weight: 600;
}
.event-heading .tag {
  font-size: 12px;
  padding: 2px 7px;
  border-radius: 6px;
}
.tag.muted {
  background: #eef2ef;
  color: #5d6b64;
}
.tag.event-hidden,
.event-reason {
  color: #a13c32;
  background: #fff1ee;
}
.event-meta {
  margin: 8px 0 4px;
}
.event-host {
  gap: 6px;
}
.host-label {
  flex: none;
}
.event-reason {
  margin-top: 10px;
  padding: 7px 10px;
  border-radius: 8px;
  white-space: pre-wrap;
}
.event-action {
  flex: none;
  align-self: flex-end;
  background: #eef2ef;
  color: #254239;
  font-size: 14px;
  font-weight: 600;
  padding: 0 14px;
  line-height: 36px;
  border-radius: 9px;
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .admin-events .section-title {
    font-size: 18px;
  }
  .event-tools,
  .event-row {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 20px;
  }
  .event-search {
    flex: 1;
    min-width: 0;
  }
  .event-filters {
    margin: 0;
  }
  .event-filter {
    flex: none;
    padding: 0 14px;
    font-size: 14px;
  }
  .event-filter:hover,
  .event-row:hover .event-action {
    background: #e4f2e8;
  }
  .event-action {
    align-self: center;
  }
}
/* #endif */
</style>
