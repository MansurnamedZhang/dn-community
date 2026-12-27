<template>
  <view class="member-desk">
    <view class="between heading">
      <view class="row">
        <text class="title">成员广场</text>
        <text class="count">{{ members.length }} 位成员</text>
      </view>
      <button v-bind="keyboardButton" class="row edit" @tap="go('/pages/edit')">
        <WebIcon name="pencil" :size="16" />
        编辑我的资料
      </button>
    </view>
    <view class="panel filters">
      <view class="row top">
        <view class="row find">
          <WebIcon name="search" :size="18" />
          <input v-model="query" aria-label="查找社区伙伴" placeholder="搜索昵称、技能、兴趣或需求" />
          <button v-bind="keyboardButton" v-if="query" aria-label="清空成员搜索" @tap="query = ''">
            <WebIcon name="x" :size="16" />
          </button>
        </view>
        <view class="row switch">
          <button
            v-bind="keyboardButton"
            v-for="(label, i) in ['全部成员', '能提供帮助', '正在寻找']"
            :key="label"
            :aria-pressed="mode === i"
            :class="{ current: mode === i }"
            @tap="mode = i"
          >
            {{ label }}
          </button>
        </view>
      </view>
      <view class="row interests" v-if="tags.length">
        <button v-bind="keyboardButton" :class="{ active: !tag }" @tap="tag = ''">全部兴趣</button>
        <button
          v-bind="keyboardButton"
          v-for="item in tags"
          :key="item"
          :class="{ active: tag === item }"
          @tap="tag = tag === item ? '' : item"
        >
          {{ item }}
        </button>
      </view>
    </view>
    <view class="people">
      <view v-for="user in results.slice(0, limit)" :key="user.id" class="panel user">
        <button v-bind="keyboardButton" class="row identity" @tap="person(user.id)">
          <Avatar :user="user" :size="100" />
          <view class="main">
            <view class="row">
              <text class="cut name">{{ user.name }}</text>
              <WebIcon v-if="user.role === 'admin'" name="badge-check" color="#126b50" :size="17" />
            </view>
            <view class="cut bio">{{ user.bio || '杭州创营成员' }}</view>
          </view>
          <WebIcon name="arrow-up-right" :size="18" color="#84938a" />
        </button>
        <view class="row tags" v-if="user.tags.length">
          <button v-bind="keyboardButton" v-for="t in user.tags" :key="t" @tap="tag = t">{{ t }}</button>
        </view>
        <view class="notes">
          <view v-if="user.offer" class="note">
            <text>可提供</text>
            {{ user.offer }}
          </view>
          <view v-if="user.seek" class="note">
            <text>在寻找</text>
            {{ user.seek }}
          </view>
          <view v-if="!user.offer && !user.seek" class="bio">还没有填写合作意向</view>
        </view>
      </view>
    </view>
    <button v-bind="keyboardButton" class="more" v-if="results.length > limit" @tap="limit += 24">
      查看更多成员
    </button>
    <view class="empty panel" v-if="!results.length">
      没有匹配的伙伴
      <button v-bind="keyboardButton" class="more" @tap="clearFilters">清除筛选</button>
    </view>
  </view>
</template>
<script setup lang="ts">
import { keyboardButton } from '@/lib/webLayout'
import { computed, ref, watch } from 'vue'
import { state, person, go } from '@/lib/store'
import { memberMatches } from '@/lib/webPeople'
import Avatar from '../Avatar.vue'
import WebIcon from './WebIcon.vue'
const members = computed(() => state.members.filter((u) => u.active))
const query = ref(''),
  tag = ref(''),
  mode = ref(0),
  limit = ref(24)
function clearFilters() {
  query.value = ''
  tag.value = ''
  mode.value = 0
}
watch([query, tag, mode], () => {
  limit.value = 24
})
const tags = computed(() => {
  const popularity = new Map<string, number>()
  for (const m of members.value) for (const t of m.tags) popularity.set(t, (popularity.get(t) || 0) + 1)
  const top = Array.from(popularity.keys())
    .sort((a, b) => popularity.get(b)! - popularity.get(a)!)
    .slice(0, 8)
  if (tag.value && !top.includes(tag.value)) top.push(tag.value)
  return top
})
const results = computed(() =>
  members.value.filter(
    (u) =>
      (!tag.value || u.tags.includes(tag.value)) &&
      (!mode.value || (mode.value === 1 ? u.offer : u.seek)) &&
      memberMatches(u, query.value),
  ),
)
</script>
<style scoped>
.heading {
  margin: 0 0 22px;
}
.title {
  font-size: 26px;
}
.count {
  font-size: 14px;
  color: #72827a;
  margin-left: 14px;
}
.edit,
.more {
  gap: 7px;
  color: #126b50;
  font-size: 14px;
  font-weight: 600;
}
.filters {
  padding: 20px 24px;
  margin-bottom: 18px;
}
.top {
  justify-content: space-between;
  gap: 15px;
}
.find {
  flex: 1;
  max-width: 430px;
  gap: 10px;
  background: #f6f8f7;
  border: 1px solid #e7ebe8;
  min-height: 42px;
  padding: 0 13px;
  border-radius: 10px;
  color: #718378;
}
.find:focus-within {
  border-color: #328865;
}
.find input {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  color: #192d26;
  background: transparent;
}
.switch {
  padding: 3px;
  background: #f4f6f5;
  border-radius: 10px;
}
.switch button,
.interests button {
  font-size: 14px;
  color: #63776b;
  padding: 6px 13px;
  border-radius: 8px;
}
.switch button.current {
  background: white;
  color: #13694e;
  box-shadow: 0 1px 5px #00291611;
  font-weight: 600;
}
.interests,
.tags {
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}
.interests button {
  font-size: 13px;
  padding: 4px 10px;
}
.interests .active,
.interests button:hover,
.tags button {
  background: #eaf4ee;
  color: #126b50;
}
.people {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
}
.user {
  display: flex;
  flex-direction: column;
  padding: 22px;
  min-width: 0;
}
.user:hover {
  border-color: #b5d1c1;
}
.identity {
  gap: 12px;
  text-align: left;
  width: 100%;
}
.main {
  flex: 1;
  min-width: 0;
}
.name {
  font-size: 17px;
  font-weight: 650;
  margin-right: 4px;
}
.bio {
  font-size: 13px;
  color: #72827a;
  margin-top: 4px;
}
.tags button {
  padding: 3px 9px;
  font-size: 12px;
}
.tags button:hover {
  background: #d7ebdf;
}
.notes {
  border-top: 1px solid #eef2ef;
  padding-top: 6px;
  margin-top: 17px;
}
.note {
  display: flex;
  gap: 11px;
  color: #364c41;
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
  margin-top: 7px;
}
.note text {
  color: #75837b;
  flex: none;
}
.more {
  margin: 20px auto;
}
@media (max-width: 719px) {
  .title {
    font-size: 21px;
  }
  .count {
    font-size: 12px;
    margin-left: 8px;
  }
  .edit {
    font-size: 13px;
  }
  .top {
    flex-direction: column;
    align-items: stretch;
  }
  .filters,
  .user {
    padding: 16px;
  }
  .switch button {
    flex: 1;
    min-width: 0;
    font-size: 13px;
    padding: 7px 0;
  }
  .find {
    max-width: none;
  }
  .interests {
    gap: 5px;
  }
  .people {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 370px) {
  .count {
    display: none;
  }
}
</style>
