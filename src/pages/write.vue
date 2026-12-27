<template>
  <view v-if="state.me.active" class="page composer">
    <view class="row kinds">
      <view
        v-for="key in kinds"
        :key="key"
        class="kind"
        :class="{ selected: kind === key }"
        @tap="selectKind(key)"
      >
        {{ labels[key] }}
      </view>
    </view>

    <view class="panel">
      <input v-model="title" class="headline" :maxlength="60" :placeholder="titles[kind]" />
      <textarea
        v-model="body"
        class="body"
        :maxlength="2000"
        :placeholder="prompts[kind]"
        :cursor-spacing="48"
      />
      <view class="hint count">{{ body.length }} / 2000</view>
      <view class="row gallery">
        <view v-for="(path, index) in paths" :key="index" class="tile">
          <image class="preview" :src="path" mode="aspectFill" @tap="preview(index)" />
          <view class="discard" @tap="discard(index)">
            <DnIcon name="x" color="white" :size="28" />
          </view>
        </view>
        <view v-if="paths.length < 3" class="tile add-photo" @tap="choose">
          <DnIcon name="image-plus" color="green" :size="44" />
          <text>{{ reading ? '读取中' : '添加图片' }}</text>
        </view>
      </view>
      <view class="hint limits">最多 3 张，单张小于 1.5 MB · JPG / PNG / WebP</view>
      <view class="section-title category-title">选择分类</view>
      <view class="row categories">
        <view
          v-for="item in categories"
          :key="item"
          class="category"
          :class="{ chosen: category === item }"
          @tap="pickCategory(item)"
        >
          {{ item }}
        </view>
      </view>
    </view>

    <view v-if="kind === 'event'" class="panel settings">
      <view class="between">
        <text class="section-title">活动安排</text>
        <text class="hint">北京时间</text>
      </view>
      <view class="row label">
        <DnIcon name="calendar-days" color="green" :size="32" />
        开始时间
      </view>
      <view class="row dates">
        <picker
          class="date"
          mode="date"
          :value="startDay"
          :start="today"
          @change="startDay = $event.detail.value"
        >
          <view class="field between">
            {{ startDay }}
            <DnIcon name="chevron-down" color="muted" :size="28" />
          </view>
        </picker>
        <picker class="time" mode="time" :value="startTime" @change="startTime = $event.detail.value">
          <view class="field between">
            {{ startTime }}
            <DnIcon name="chevron-down" color="muted" :size="28" />
          </view>
        </picker>
      </view>
      <view class="between deadline">
        <text>报名截止</text>
        <view class="row">
          <text class="hint">与开始时间相同</text>
          <switch color="#167450" :checked="sameDeadline" @change="changeDeadline" />
        </view>
      </view>
      <view v-if="!sameDeadline" class="row dates">
        <picker
          class="date"
          mode="date"
          :value="endDay"
          :start="today"
          :end="startDay"
          @change="endDay = $event.detail.value"
        >
          <view class="field between">
            {{ endDay }}
            <DnIcon name="chevron-down" color="muted" :size="28" />
          </view>
        </picker>
        <picker class="time" mode="time" :value="endTime" @change="endTime = $event.detail.value">
          <view class="field between">
            {{ endTime }}
            <DnIcon name="chevron-down" color="muted" :size="28" />
          </view>
        </picker>
      </view>
      <view class="row label">
        <DnIcon name="map-pin" color="green" :size="32" />
        活动地点
      </view>
      <input v-model="location" class="field" :maxlength="80" placeholder="集合地点或线上会议方式" />
      <view class="between capacity">
        <view class="row label">
          <DnIcon name="users" color="green" :size="32" />
          报名名额
        </view>
        <view class="row">
          <input v-model="capacity" class="field quota" type="number" :maxlength="3" placeholder="1–500" />
          <text>人</text>
        </view>
      </view>
      <view class="hint">可设 1–500 人。发起人如要参加，发布后也需报名。</view>
    </view>
    <button class="primary publish" :disabled="busy || reading" :loading="busy" @tap="publish">
      发布{{ labels[kind] }}
    </button>
  </view>
  <view v-else-if="phase !== 'init'" class="empty" @tap="back()">当前无法发布，点此返回</view>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import DnIcon from '@/components/Icon.vue'
import { categories, type Kind } from '@/lib/model'
import { act, back, phase, state, toast } from '@/lib/store'
import { readPhoto, releasePhoto } from '@/lib/photos'

const kinds: Kind[] = ['event', 'topic', 'note']
const labels = { event: '活动', topic: '话题', note: '动态' }
const titles = { event: '活动名称', topic: '话题标题', note: '添加标题（选填）' }
const prompts = {
  event: '介绍一下活动安排和需要准备的物品（选填）',
  topic: '说说你的想法，邀请大家一起讨论…',
  note: '分享今天的进展、灵感或生活瞬间…',
}
const kind = ref<Kind>('event')
const title = ref('')
const body = ref('')
const category = ref<string>('')
let explicitCategory = false
function pickCategory(item: string) {
  explicitCategory = true
  category.value = item
}
const busy = ref(false)

function selectKind(key: Kind) {
  if (busy.value) return
  kind.value = key
  if (!explicitCategory) category.value = key === 'event' ? '兴趣生活' : '日常闲聊'
}

onLoad((query) => {
  const key = query?.kind
  try {
    const value = decodeURIComponent(query?.category || '')
    category.value = categories.find((item) => item === value) || ''
    explicitCategory = !!category.value
  } catch {
    category.value = ''
  }
  selectKind(key === 'topic' || key === 'note' ? key : 'event')
})

const paths = ref<string[]>([])
const images: string[] = []
const reading = ref(false)
let unloaded = false
onUnload(() => {
  unloaded = true
  paths.value.forEach(releasePhoto)
})

function choose() {
  if (busy.value || reading.value || paths.value.length >= 3) return
  uni.chooseImage({
    count: 3 - paths.value.length,
    sizeType: ['compressed'],
    async success({ tempFiles }) {
      reading.value = true
      try {
        const files = Array.isArray(tempFiles) ? tempFiles : [tempFiles]
        for (const file of files.slice(0, 3 - paths.value.length)) {
          const photo = await readPhoto(file)
          if (unloaded) return releasePhoto(photo.path)
          paths.value.push(photo.path)
          images.push(photo.data)
        }
      } catch (error) {
        toast(error instanceof Error ? error.message : '读取失败，请重新选择图片')
      } finally {
        reading.value = false
      }
    },
    fail(error) {
      if (!error.errMsg?.includes('cancel')) toast('无法选择图片，请检查相册权限')
    },
  })
}

function discard(index: number) {
  if (busy.value || reading.value) return
  releasePhoto(paths.value[index])
  paths.value.splice(index, 1)
  images.splice(index, 1)
}

function preview(index: number) {
  uni.previewImage({ urls: paths.value, current: paths.value[index] })
}

// UTC arithmetic keeps the date pickers on Beijing time on overseas devices.
const beijing = Date.now() + 8 * 3600000
const today = new Date(beijing).toISOString().slice(0, 10)
const startDay = ref(new Date(beijing + 86400000).toISOString().slice(0, 10))
const startTime = ref('19:00')
const sameDeadline = ref(true)
const endDay = ref('')
const endTime = ref('')
const location = ref('')
const capacity = ref('8')

function changeDeadline(event: Event) {
  sameDeadline.value = (event as CustomEvent<{ value: boolean }>).detail.value
  if (!sameDeadline.value) {
    endDay.value = startDay.value
    endTime.value = startTime.value
  }
}

function beijingTime(day: string, time: string) {
  return Date.parse(day + 'T' + time + ':00+08:00')
}

async function publish() {
  if (busy.value || reading.value) return
  const post = {
    kind: kind.value,
    category: category.value,
    title: title.value.trim(),
    body: body.value.trim(),
    images,
  }
  if (post.kind !== 'note' && !post.title) return toast('请填写' + titles[post.kind])
  if (post.kind !== 'event' && !post.body) return toast('请填写正文')
  if (post.kind === 'event') {
    const startsAt = beijingTime(startDay.value, startTime.value)
    const deadline = sameDeadline.value ? startsAt : beijingTime(endDay.value, endTime.value)
    if (!(startsAt > Date.now())) return toast('请选择未来的开始时间')
    if (!(deadline > Date.now())) return toast('报名截止时间应晚于现在')
    if (deadline > startsAt) return toast('报名截止不能晚于活动开始')
    if (!location.value.trim()) return toast('请填写活动地点')
    const count = Number(capacity.value)
    if (!Number.isInteger(count) || count < 1 || count > 500) return toast('名额须为 1–500 的整数')
    Object.assign(post, { startsAt, deadline, location: location.value.trim(), capacity: count })
  }
  busy.value = true
  const pages = getCurrentPages()
  const origin = pages[pages.length - 1]
  const result = await act('create', post)
  const stack = getCurrentPages()
  if (unloaded || stack[stack.length - 1] !== origin) {
    busy.value = false
    return
  }
  if (!result) {
    busy.value = false
    return
  }
  if (!result.entryId) return back()
  uni.redirectTo({
    url: '/pages/detail?id=' + encodeURIComponent(result.entryId),
    success: () => toast('发布成功'),
    fail: () => {
      const current = getCurrentPages()
      if (!unloaded && current[current.length - 1] === origin) back()
    },
  })
}
</script>

<style scoped>
.composer {
  padding-top: 24rpx;
  padding-bottom: calc(60rpx + env(safe-area-inset-bottom));
}
.kinds {
  background: #e9ede8;
  border-radius: 22rpx;
  padding: 8rpx;
  margin-bottom: 24rpx;
}
.kind {
  flex: 1;
  text-align: center;
  font-size: 29rpx;
  line-height: 74rpx;
  color: #65706a;
}
.selected {
  background: white;
  color: #167450;
  border-radius: 16rpx;
  font-weight: 700;
  box-shadow: 0 3rpx 8rpx #142d2210;
}
.headline {
  font-size: 36rpx;
  font-weight: 650;
  height: 76rpx;
  padding-bottom: 14rpx;
  border-bottom: 1px solid #edf0ec;
}
.body {
  width: 100%;
  height: 200rpx;
  margin-top: 26rpx;
  line-height: 1.65;
  font-size: 30rpx;
}
.count {
  text-align: right;
}
.gallery {
  gap: 18rpx;
  margin-top: 16rpx;
}
.tile {
  width: 176rpx;
  height: 176rpx;
  position: relative;
}
.preview {
  width: 100%;
  height: 100%;
  border-radius: 18rpx;
}
.discard,
.add-photo {
  display: flex;
  align-items: center;
  justify-content: center;
}
.discard {
  position: absolute;
  right: 4rpx;
  top: 4rpx;
  width: 52rpx;
  height: 52rpx;
  border-radius: 50%;
  background: #172923bd;
}
.add-photo {
  flex-direction: column;
  gap: 10rpx;
  border: 1px dashed #b6cec0;
  background: #f3f8f4;
  border-radius: 18rpx;
  color: #167450;
  font-size: 23rpx;
}
.limits {
  margin-top: 16rpx;
}
.category-title {
  margin: 32rpx 0 20rpx;
}
.categories {
  flex-wrap: wrap;
  gap: 14rpx;
}
.category {
  text-align: center;
  border-radius: 36rpx;
  width: 31.5%;
  background: #f4f5f3;
  color: #526259;
  line-height: 68rpx;
  font-size: 26rpx;
}
.chosen {
  color: #116443;
  background: #e4f2e8;
  font-weight: 600;
}
.settings {
  margin-top: 24rpx;
}
.label {
  gap: 12rpx;
  margin: 30rpx 0 16rpx;
}
.dates {
  gap: 16rpx;
}
.date {
  flex: 1.5;
}
.time {
  flex: 1;
}
.deadline {
  margin: 24rpx 0 16rpx;
}
.deadline switch {
  transform: scale(0.78);
  transform-origin: right;
}
.capacity {
  margin: 28rpx 0 16rpx;
}
.capacity .label {
  margin: 0;
}
.quota {
  width: 156rpx;
  margin-right: 16rpx;
  text-align: center;
}
.publish {
  margin-top: 32rpx;
  width: 100%;
}
/* #ifdef H5 */
.kind,
.category,
.tile {
  cursor: pointer;
}
/* #endif */
</style>
