<template>
  <!-- #ifdef H5 -->
  <PageBar :title="pageTitle" />
  <!-- #endif -->
  <view v-if="state.me.active && (!isEdit || editing)" class="page composer">
    <view class="writing">
      <view v-if="!isEdit" class="row kinds">
        <view
          v-for="key in kinds"
          :key="key"
          class="kind"
          :class="['kind-' + key, { selected: kind === key }]"
          role="button"
          tabindex="0"
          :aria-pressed="kind === key"
          @tap="selectKind(key)"
          @keydown.enter.space.prevent="selectKind(key)"
        >
          <!-- #ifdef H5 -->
          <WebIcon class="desktop" :name="kindIcons[key]" :size="18" />
          <!-- #endif -->
          {{ labels[key] }}
        </view>
      </view>
      <view v-else-if="editingEvent" class="panel event-edit-info">
        <view class="section-title">编辑活动</view>
        <view v-if="editingEvent.hidden" class="event-edit-hidden">
          活动已下架，保存修改会提醒管理员复核，不会自动恢复上架。
          <text v-if="editingEvent.hiddenReason">下架说明：{{ editingEvent.hiddenReason }}</text>
        </view>
        <view v-if="occupied">保存修改后，其他已报名成员会收到活动变更提醒。</view>
      </view>

      <view class="panel editor">
        <view v-if="kind === 'topic'" class="topic-picker" role="group" aria-label="话题用途">
          <view class="section-title">话题用途</view>
          <view class="row topic-options">
            <button
              v-for="type in topicTypes"
              :key="type"
              class="topic-option"
              :class="['topic-type-' + type, { chosen: topicType === type }]"
              role="button"
              tabindex="0"
              :aria-pressed="topicType === type"
              :disabled="busy"
              @tap="topicType = type"
              @keydown.enter.space.prevent="!busy && (topicType = type)"
            >
              <!-- #ifdef H5 -->
              <WebIcon class="desktop" :name="topicIcons[type]" :size="16" />
              <!-- #endif -->
              {{ topicTypeLabels[type] }}
            </button>
          </view>
          <view class="row topic-guide" aria-live="polite">
            <text v-if="initialStatus" class="tag topic-start">{{ initialStatus }}</text>
            <text>{{ topicCopy[topicType].guide }}</text>
          </view>
        </view>
        <view class="title-row">
          <input
            v-model="title"
            class="headline"
            :maxlength="60"
            :aria-label="titles[kind]"
            :placeholder="titleHint"
          />
          <!-- #ifdef H5 -->
          <text class="desktop hint">{{ title.length }} / 60</text>
          <!-- #endif -->
        </view>
        <textarea
          v-model="body"
          class="body"
          :maxlength="2000"
          :placeholder="bodyHint"
          aria-label="正文"
          :cursor-spacing="48"
        />
        <view class="hint count">{{ body.length }} / 2000</view>
        <!-- #ifdef H5 -->
        <view v-photo-drop class="uploads" :class="{ dragging }">
          <view class="desktop between photo-heading">
            <text class="section-title">图片</text>
            <text class="hint">{{ paths.length }} / 3</text>
          </view>
          <!-- #endif -->
          <view class="row gallery">
            <view v-for="(path, index) in paths" :key="index" class="tile">
              <image
                v-if="canShow(path)"
                class="preview"
                :src="path"
                mode="aspectFill"
                webp
                @tap="preview(index)"
              />
              <view v-else class="preview unavailable"><text>保留原图</text></view>
              <view class="discard" @tap="discard(index)">
                <DnIcon name="x" color="white" :size="28" />
              </view>
            </view>
            <view v-if="paths.length < 3" class="tile add-photo" @tap="choose">
              <DnIcon name="image-plus" color="green" :size="44" />
              <text>{{ reading ? '读取中' : '添加图片' }}</text>
            </view>
            <!-- #ifdef H5 -->
            <text v-if="!paths.length" class="desktop hint drop-hint">也可将图片拖到这里</text>
            <!-- #endif -->
          </view>
          <view class="hint limits">最多 3 张，单张小于 1.5 MB · JPG / PNG / WebP</view>
          <!-- #ifdef H5 -->
        </view>
        <!-- #endif -->
        <view class="section-title category-title">{{ kind === 'listing' ? '橱窗分类' : '选择分类' }}</view>
        <view class="row categories">
          <view
            v-for="item in categoryOptions"
            :key="item"
            class="category"
            :class="{ chosen: selectedCategory === item }"
            role="button"
            tabindex="0"
            :aria-pressed="selectedCategory === item"
            @tap="pickCategory(item)"
            @keydown.enter.space.prevent="pickCategory(item)"
          >
            {{ item }}
          </view>
        </view>
      </view>
    </view>

    <view class="publish-sidebar" :class="{ 'long-form': kind === 'event' && pricing.paid }">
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
        <view
          v-if="editingEvent && !sameDeadline && editingEvent.deadline && editingEvent.deadline <= now"
          class="hint privacy"
        >
          原报名截止时间已过。可以保留原时间，或改为未来的时间。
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
        <view v-if="editingEvent" class="hint event-occupied">
          已占用 {{ occupied }} 个名额，可设 {{ Math.max(1, occupied) }}–500 人。
        </view>
        <view v-else class="hint">可设 1–500 人。发起人如要参加，发布后也需报名。</view>
      </view>
      <view v-if="kind === 'event' || kind === 'listing'" class="panel pricing">
        <view class="section-title">{{ kind === 'event' ? '活动费用' : '价格与联系' }}</view>
        <view v-if="kind === 'event'" class="row choices">
          <button
            class="choice fee-free"
            :class="{ chosen: !pricing.paid }"
            :disabled="feeLocked"
            @tap="!feeLocked && (pricing.paid = false)"
          >
            免费
          </button>
          <button
            class="choice fee-paid"
            :class="{ chosen: pricing.paid }"
            :disabled="feeLocked"
            @tap="!feeLocked && (pricing.paid = true)"
          >
            付费
          </button>
        </view>
        <view v-else class="row choices">
          <button
            v-for="option in priceOptions"
            :key="option.key"
            class="choice"
            :class="['price-' + option.key, { chosen: priceMode === option.key }]"
            @tap="priceMode = option.key"
          >
            {{ option.label }}
          </button>
        </view>
        <view v-if="feeLocked" class="hint fee-locked" aria-live="polite">
          已有报名或收款记录，费用和收款说明已锁定，保存时将保留原设置。
        </view>
        <template v-if="kind === 'event' && pricing.paid">
          <view class="label">每人费用（元）</view>
          <input
            v-model="pricing.fee"
            :disabled="feeLocked"
            class="field fee-input"
            :type="moneyInput"
            inputmode="decimal"
            placeholder="0.01–999999.99"
            :cursor-spacing="48"
          />
          <view class="between label">
            <text>收款说明</text>
            <text class="hint">{{ pricing.payNote.length }} / 200</text>
          </view>
          <textarea
            v-model="pricing.payNote"
            :disabled="feeLocked"
            class="field pay-note"
            :maxlength="200"
            placeholder="例如，活动当天到场后微信转账给发起人"
            :cursor-spacing="48"
          />
          <view class="hint privacy">
            说明仅向报名成功的成员展示。发起人自行通过微信转账或线下收款，社区不扣款。
          </view>
        </template>
        <template v-if="kind === 'listing'">
          <template v-if="priceMode === 'fixed'">
            <view class="label">标价（元）</view>
            <input
              v-model="price"
              class="field price-input"
              :type="moneyInput"
              inputmode="decimal"
              placeholder="0.01–999999.99"
              :cursor-spacing="48"
            />
          </template>
          <view class="between label">
            <text>联系方式</text>
            <text class="hint">{{ contact.length }} / 100</text>
          </view>
          <input
            v-model="contact"
            class="field listing-contact"
            :maxlength="100"
            placeholder="微信号、电话或其他联系方法"
            :cursor-spacing="48"
          />
          <view class="hint privacy">仅在册成员可按需查看联系方式，请勿写在名称、描述或图片中。</view>
        </template>
      </view>
      <!-- #ifdef H5 -->
      <view v-else class="desktop panel draft-card">
        <view class="between">
          <text class="section-title">发布预览</text>
          <text v-if="kind === 'topic'" class="hint">
            {{ topicTypeLabels[topicType] }}{{ initialStatus ? ' · ' + initialStatus : '' }}
          </text>
        </view>
        <view class="row preview-author">
          <Avatar :user="state.me" :size="72" />
          <view class="cut"><MemberName :user="state.me" /></view>
          <text class="tag">{{ category }}</text>
        </view>
        <view
          v-if="title.trim() || kind === 'topic'"
          class="draft-title"
          :class="{ placeholder: !title.trim() }"
        >
          {{ title.trim() || titleHint }}
        </view>
        <view class="draft-body" :class="{ placeholder: !body.trim() }">
          {{ body.trim() || bodyHint }}
        </view>
        <view v-if="visiblePaths.length" class="row preview-images">
          <image v-for="path in visiblePaths" :key="path" :src="path" mode="aspectFill" class="thumbnail" />
        </view>
      </view>
      <!-- #endif -->
      <view v-if="eventConflict && !busy" class="event-edit-conflict" role="alert">
        活动信息或上下架状态已变更。请先复制需要保留的草稿，再返回重新编辑。
      </view>
      <button
        class="primary publish"
        role="button"
        tabindex="0"
        :disabled="busy || reading || eventConflict"
        :loading="busy"
        @tap="publish"
        @keydown.enter.space.prevent="publish"
      >
        <!-- #ifdef H5 -->
        <WebIcon v-if="!busy" class="desktop" :name="isEdit ? 'check' : 'send'" :size="17" />
        <!-- #endif -->
        {{ isEdit ? '保存修改' : '发布' + labels[kind] }}
      </button>
    </view>
  </view>
  <view v-else-if="phase !== 'init'" class="empty" @tap="back()">{{ unavailableMessage }}，点此返回</view>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import DnIcon from '@/components/Icon.vue'
import { categories, listingCategories, type Entry, type Kind, type TopicType } from '@/lib/model'
import { topicStatusLabels, topicStatuses, topicTypeLabels, topicTypes } from '@/lib/topics'
import { formatYuan, parseFen } from '@/lib/money'
import {
  act,
  back,
  clock,
  eventPhotoDraft,
  img,
  listingPhotoDraft,
  now,
  phase,
  state,
  toast,
} from '@/lib/store'
import { readPhoto, releasePhoto } from '@/lib/photos'
// #ifdef H5
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import PageBar from '@/components/web/PageBar.vue'
import WebIcon from '@/components/web/WebIcon.vue'
const kindIcons = { event: 'calendar-days', topic: 'messages-square', note: 'notebook-pen', listing: 'tag' }
const topicIcons = {
  discussion: 'message-circle',
  feedback: 'flag',
  help: 'heart-handshake',
  recruit: 'users',
}
// #endif

type WriteKind = Kind | 'listing'
const kinds: WriteKind[] = ['event', 'topic', 'note', 'listing']
const labels = { event: '活动', topic: '话题', note: '动态', listing: '小橱窗' }
const titles = {
  event: '活动名称',
  topic: '话题标题',
  note: '添加标题（选填）',
  listing: '产品、服务或闲置物品名称',
}
const prompts = {
  event: '介绍一下活动安排和需要准备的物品（选填）',
  note: '分享今天的进展、灵感或生活瞬间…',
  listing: '介绍产品、服务或闲置物品，以及交付方式…',
}
const kind = ref<WriteKind>('event')
const topicType = ref<TopicType>('discussion')
const topicCopy = {
  discussion: {
    title: '话题标题',
    body: '说说你的想法，邀请大家一起讨论…',
    guide: '邀请大家一起讨论，分享观点和经验。',
  },
  feedback: {
    title: '例：二楼会议室投影没有信号',
    body: '什么时间、在哪儿遇到了什么问题？可以附图说明，请留意遮挡个人信息。',
    guide: '管理员会收到提醒，进度更新后会通知你。',
  },
  help: {
    title: '例：园区里哪里能打印文件？',
    body: '说说需要什么帮助，以及希望什么时候得到答复。',
    guide: '你或管理员可标记为「已解决」。',
  },
  recruit: {
    title: '例：找两位周末徒步搭子',
    body: '写下时间、地点、想找几位伙伴，以及怎样加入。可让感兴趣的成员评论或私聊你。',
    guide: '你或管理员可结束招募。',
  },
}
const titleHint = computed(() =>
  kind.value === 'topic' ? topicCopy[topicType.value].title : titles[kind.value],
)
const bodyHint = computed(() =>
  kind.value === 'topic' ? topicCopy[topicType.value].body : prompts[kind.value],
)
const initialStatus = computed(() => {
  const status = topicStatuses[topicType.value][0]
  return status && topicStatusLabels[status]
})
const title = ref('')
const body = ref('')
const category = ref<string>('')
const listingCategory = ref<string>(listingCategories[0])
const categoryOptions = computed(() => (kind.value === 'listing' ? listingCategories : categories))
const selectedCategory = computed(() => (kind.value === 'listing' ? listingCategory.value : category.value))
let explicitCategory = false
function pickCategory(item: string) {
  if (kind.value === 'listing') {
    listingCategory.value = item
    return
  }
  explicitCategory = true
  category.value = item
}
const busy = ref(false)
// 网页保留输入原文供 parseFen 校验，避免浏览器自动改写金额。
let moneyInput = 'text'
// #ifdef MP-WEIXIN
moneyInput = 'digit'
// #endif
function eventPricing(item?: Entry) {
  return {
    paid: !!item?.feeFen,
    fee: item?.feeFen ? formatYuan(item.feeFen) : '',
    payNote: item?.payNote || '',
  }
}
const feeDraft = reactive(eventPricing())
const priceOptions = [
  { key: 'fixed', label: '标价' },
  { key: 'free', label: '免费' },
  { key: 'negotiable', label: '面议' },
] as const
const priceMode = ref<(typeof priceOptions)[number]['key']>('fixed')
const price = ref('')
const contact = ref('')
// A malformed edit link must never open a blank publication form.
const editId = ref<string | null>(null)
const isEdit = computed(() => editId.value !== null)
const pageTitle = computed(() => (isEdit.value ? '编辑' + labels[kind.value] : '发布'))
const unavailableMessage = computed(() => {
  if (!isEdit.value) return '当前无法发布'
  if (kind.value === 'listing') return '该橱窗内容不存在或无权编辑'
  return '仅发起人可编辑尚未开始且未取消的活动'
})
const editingEvent = computed(() => {
  if (!editId.value || kind.value !== 'event' || !state.me.active) return
  return state.entries.find(
    (item) =>
      item.id === editId.value &&
      item.kind === 'event' &&
      item.authorId === state.me.id &&
      !item.cancelled &&
      (item.startsAt ?? 0) > Math.max(now.value, Date.now()),
  )
})
const editing = computed(() => {
  if (!editId.value || !state.me.active) return
  if (kind.value === 'listing')
    return state.listings.find((item) => item.id === editId.value && item.authorId === state.me.id)
  return editingEvent.value
})
const original = ref<{ version: number; hidden?: boolean }>()
const eventConflict = computed(() => {
  const event = editingEvent.value
  if (!event || !original.value) return false
  return (event.eventVersion ?? 0) !== original.value.version || !!event.hidden !== original.value.hidden
})
const occupied = computed(() => editingEvent.value?.attendees.length ?? 0)
const feeLocked = computed(
  () => occupied.value > 0 || !!editingEvent.value?.feeLocked || !!editingEvent.value?.payments?.length,
)
// A registration can arrive while the author is typing. Show the locked terms
// without replacing the local draft or sending its fee fields.
const pricing = computed(() => (feeLocked.value ? eventPricing(editingEvent.value) : feeDraft))

function selectKind(key: WriteKind) {
  if (busy.value || isEdit.value) return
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
  selectKind(key === 'topic' || key === 'note' || key === 'listing' ? key : 'event')
  if (key === 'topic') {
    topicType.value = topicTypes.find((type) => type === query?.topicType) || 'discussion'
  }
  if (query && 'id' in query) {
    editId.value = key === 'listing' || key === 'event' ? query.id || '' : ''
    uni.setNavigationBarTitle({ title: pageTitle.value })
  }
})

const paths = ref<string[]>([])
const images: string[] = []
const canShow = (path: string) =>
  !path.startsWith(img('/api/images/')) || editing.value?.images.some((src) => img(src) === path)
const visiblePaths = computed(() => paths.value.filter(canShow))
// 首次拿到本人内容时初始化，后续同步保留草稿和提交时用于冲突检测的原始版本。
watch(editing, (item) => {
  if (!item || original.value) return
  title.value = item.title
  body.value = item.body
  if ('kind' in item) {
    original.value = { version: item.eventVersion ?? 0, hidden: !!item.hidden }
    category.value = item.category
    const start = item.startsAt!
    const end = item.deadline ?? start
    startDay.value = beijingDay(start)
    startTime.value = clock(start)
    sameDeadline.value = end === start
    if (!sameDeadline.value) {
      endDay.value = beijingDay(end)
      endTime.value = clock(end)
    }
    location.value = item.location || ''
    capacity.value = String(item.capacity ?? '')
    Object.assign(feeDraft, eventPricing(item))
    images.push(...eventPhotoDraft(item))
  } else {
    original.value = { version: item.updatedAt }
    listingCategory.value = item.category
    contact.value = item.contact || ''
    priceMode.value = item.priceFen === null ? 'negotiable' : item.priceFen === 0 ? 'free' : 'fixed'
    if (item.priceFen) price.value = formatYuan(item.priceFen)
    images.push(...listingPhotoDraft(item))
  }
  paths.value = images.map(img)
})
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
    success({ tempFiles }) {
      void appendPhotos(Array.isArray(tempFiles) ? tempFiles : [tempFiles])
    },
    fail(error) {
      if (!error.errMsg?.includes('cancel')) toast('无法选择图片，请检查相册权限')
    },
  })
}

async function appendPhotos(files: (File | UniApp.ChooseImageSuccessCallbackResultFile)[]) {
  if (busy.value || reading.value || unloaded) return
  reading.value = true
  try {
    for (const file of files.slice(0, 3 - paths.value.length)) {
      const photo = await readPhoto(file)
      // #ifdef H5
      // Dropped files have no uni.chooseImage temporary path.
      if (!photo.path) photo.path = URL.createObjectURL(file as File)
      // #endif
      if (unloaded) return releasePhoto(photo.path)
      paths.value.push(photo.path)
      images.push(photo.data)
    }
  } catch (error) {
    toast(error instanceof Error ? error.message : '读取失败，请重新选择图片')
  } finally {
    reading.value = false
  }
}

// #ifdef H5
const dragging = ref(false)
// Read the native DragEvent, including FileList. The uni-app event wrapper
// only forwards a subset of fields and drops dataTransfer on some browsers.
const vPhotoDrop = {
  mounted(el: HTMLElement) {
    el.addEventListener('dragover', dragOver)
    el.addEventListener('dragleave', dragLeave)
    el.addEventListener('drop', dropPhotos)
  },
  unmounted(el: HTMLElement) {
    el.removeEventListener('dragover', dragOver)
    el.removeEventListener('dragleave', dragLeave)
    el.removeEventListener('drop', dropPhotos)
  },
}
function dragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files') || !window.matchMedia('(min-width: 960px)').matches) return
  event.preventDefault()
  dragging.value = paths.value.length < 3 && !busy.value && !reading.value
  event.dataTransfer.dropEffect = dragging.value ? 'copy' : 'none'
}
function dragLeave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
    dragging.value = false
}
function dropPhotos(event: DragEvent) {
  event.preventDefault()
  dragging.value = false
  if (!event.dataTransfer || !window.matchMedia('(min-width: 960px)').matches) return
  const files = Array.from(event.dataTransfer.files)
  if (files.length > 3 - paths.value.length) toast('最多 3 张，已按顺序选取')
  void appendPhotos(files)
}
// #endif

function discard(index: number) {
  if (busy.value || reading.value) return
  releasePhoto(paths.value[index])
  paths.value.splice(index, 1)
  images.splice(index, 1)
}

function preview(index: number) {
  if (canShow(paths.value[index])) uni.previewImage({ urls: visiblePaths.value, current: paths.value[index] })
}

// UTC arithmetic keeps the date pickers on Beijing time on overseas devices.
function beijingDay(timestamp: number) {
  return new Date(timestamp + 8 * 3600000).toISOString().slice(0, 10)
}
const today = computed(() => beijingDay(now.value))
const startDay = ref(beijingDay(Date.now() + 86400000))
const startTime = ref('19:00')
const sameDeadline = ref(true)
const endDay = ref('')
const endTime = ref('')
const location = ref('')
const capacity = ref('8')

function changeDeadline(event: Event) {
  sameDeadline.value = (event as CustomEvent<{ value: boolean }>).detail.value
  if (!sameDeadline.value && (!editingEvent.value || !endDay.value)) {
    endDay.value = startDay.value
    endTime.value = startTime.value
  }
}

function beijingTime(day: string, time: string, originalTime?: number) {
  // Pickers only expose minutes. Preserve seconds and milliseconds on untouched dates.
  if (originalTime !== undefined && day === beijingDay(originalTime) && time === clock(originalTime))
    return originalTime
  return Date.parse(day + 'T' + time + ':00+08:00')
}

async function publish() {
  if (busy.value || reading.value) return
  if (isEdit.value && (!editing.value || !original.value)) return toast('当前无法编辑')
  if (eventConflict.value) return toast('活动已变更，请返回重新编辑')
  const post = {
    category: selectedCategory.value,
    title: title.value.trim(),
    body: body.value.trim(),
    images,
  }
  if (kind.value !== 'note' && !post.title) return toast('请填写' + titles[kind.value])
  if (kind.value !== 'event' && !post.body)
    return toast(kind.value === 'listing' ? '请填写描述' : '请填写正文')
  let action = 'create'
  if (kind.value === 'listing') {
    action = isEdit.value ? 'editListing' : 'createListing'
    let priceFen: number | null = null
    if (priceMode.value === 'fixed') {
      priceFen = parseFen(String(price.value))
      if (!priceFen) return toast('标价须为 0.01–999999.99 元，最多两位小数')
    } else if (priceMode.value === 'free') priceFen = 0
    if (!contact.value.trim()) return toast('请填写联系方式')
    Object.assign(post, { priceFen, contact: contact.value.trim() })
    if (isEdit.value) Object.assign(post, { entryId: editId.value, updatedAt: original.value?.version })
  } else {
    Object.assign(post, { kind: kind.value })
    if (kind.value === 'topic' && topicType.value !== 'discussion') {
      // A pre-upgrade server must reject this command, not silently save an ordinary discussion.
      action = 'createTopic'
      Object.assign(post, { topicType: topicType.value })
    }
  }
  if (kind.value === 'event') {
    const event = editingEvent.value
    const currentTime = Date.now()
    if (isEdit.value) {
      if (!event || (event.startsAt ?? 0) <= currentTime) return toast('活动已开始，无法编辑')
      action = 'editEvent'
      Object.assign(post, { entryId: event.id, version: original.value?.version })
    }
    const startsAt = beijingTime(startDay.value, startTime.value, event?.startsAt)
    const deadline = sameDeadline.value ? startsAt : beijingTime(endDay.value, endTime.value, event?.deadline)
    if (!(startsAt > currentTime)) return toast('请选择未来的开始时间')
    if (deadline !== event?.deadline && !(deadline > currentTime)) return toast('报名截止时间应晚于现在')
    if (deadline > startsAt) return toast('报名截止不能晚于活动开始')
    if (!location.value.trim()) return toast('请填写活动地点')
    const count = Number(capacity.value)
    if (!Number.isInteger(count) || count < 1 || count > 500) return toast('名额须为 1–500 的整数')
    if (count < occupied.value) return toast('名额不能少于已占用的 ' + occupied.value + ' 人')
    Object.assign(post, { startsAt, deadline, location: location.value.trim(), capacity: count })
    if (!feeLocked.value && feeDraft.paid) {
      const feeFen = parseFen(String(feeDraft.fee))
      if (!feeFen) return toast('费用须为 0.01–999999.99 元，最多两位小数')
      if (!feeDraft.payNote.trim()) return toast('请填写收款说明')
      Object.assign(post, { feeFen, payNote: feeDraft.payNote.trim() })
    } else if (event && !feeLocked.value) {
      Object.assign(post, { feeFen: 0 })
    }
  }
  busy.value = true
  const pages = getCurrentPages()
  const origin = pages[pages.length - 1]
  const result = await act(action, post)
  const stack = getCurrentPages()
  if (unloaded || stack[stack.length - 1] !== origin) {
    busy.value = false
    return
  }
  if (!result) {
    busy.value = false
    return
  }
  if (isEdit.value || !result.entryId) return back()
  const page = kind.value === 'listing' ? '/pages/listing' : '/pages/detail'
  uni.redirectTo({
    url: page + '?id=' + encodeURIComponent(result.entryId),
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
.event-edit-info,
.event-edit-conflict {
  padding: 22rpx 28rpx;
  border-radius: 20rpx;
  font-size: 26rpx;
  overflow-wrap: anywhere;
}
.event-edit-info {
  margin-bottom: 24rpx;
  color: #23563e;
  background: #e7f3ea;
}
.event-edit-info .section-title {
  margin-bottom: 8rpx;
}
.event-edit-hidden,
.pricing .fee-locked,
.event-edit-conflict {
  color: #88501e;
}
.event-edit-hidden text {
  display: block;
}
.event-edit-conflict {
  margin-top: 24rpx;
  background: #fff2dc;
}
.fee-locked {
  margin-top: 16rpx;
}
.pricing .choice.chosen[disabled] {
  opacity: 1;
  color: #116443;
  background: #e4f2e8;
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
.topic-picker {
  padding-bottom: 24rpx;
  margin-bottom: 18rpx;
  border-bottom: 1px solid #edf0ec;
}
.topic-options {
  margin: 18rpx 0;
  gap: 10rpx;
}
.topic-option {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-width: 0;
  min-height: 80rpx;
  padding: 0;
  border: 1px solid #e5eae7;
  border-radius: 16rpx;
  color: #526259;
  font-size: 26rpx;
  line-height: 1.4;
}
.topic-option.chosen {
  border-color: #78b898;
}
.topic-guide {
  color: #52665c;
  gap: 12rpx;
  font-size: 25rpx;
  line-height: 1.5;
  min-height: 48rpx;
}
.topic-start {
  padding: 6rpx 12rpx;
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
.unavailable {
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  color: #586c63;
  background: #f0f4f2;
  font-size: 22rpx;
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
.category,
.choice {
  text-align: center;
  border-radius: 36rpx;
  width: 31.5%;
  background: #f4f5f3;
  color: #526259;
  line-height: 68rpx;
  font-size: 26rpx;
}
.choices {
  gap: 14rpx;
  margin-top: 20rpx;
}
.choice {
  flex: 1;
  min-width: 0;
  padding: 0;
}
.chosen {
  color: #116443;
  background: #e4f2e8;
  font-weight: 600;
}
.settings,
.pricing {
  margin-top: 24rpx;
}
.pricing .hint {
  font-weight: 400;
}
.privacy {
  margin-top: 14rpx;
}
.pricing .pay-note {
  height: 180rpx;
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
.composer [tabindex='0']:focus-visible {
  outline: 3px solid #78bb9d;
  outline-offset: 2px;
}
.kind,
.category,
.tile {
  cursor: pointer;
}
.composer .desktop {
  display: none;
}
@media screen and (min-width: 960px) {
  .page.composer {
    width: calc(100% - 64px);
    max-width: 1120px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 344px;
    gap: 24px;
    align-items: start;
    padding: 28px 0 64px;
    font-size: 15px;
    color: #192d26;
  }
  .composer .desktop {
    display: flex;
  }
  .writing,
  .publish-sidebar {
    min-width: 0;
  }
  .hint {
    font-size: 13px;
    color: #72827a;
  }
  .section-title {
    font-size: 16px;
  }
  .event-edit-info,
  .event-edit-conflict {
    padding: 14px 20px;
    border-radius: 14px;
    font-size: 14px;
  }
  .event-edit-info {
    margin-bottom: 18px;
  }
  .event-edit-info .section-title {
    margin-bottom: 4px;
  }
  .event-edit-conflict {
    margin-top: 16px;
  }
  .fee-locked {
    margin-top: 10px;
  }
  .kinds {
    margin-bottom: 18px;
    padding: 5px;
    background: #e9eeeb;
    border-radius: 14px;
    gap: 4px;
  }
  .kind {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: center;
    height: 44px;
    border-radius: 10px;
    font-size: 15px;
    line-height: 1.4;
  }
  .kind:hover,
  .selected {
    color: #126b50;
  }
  .editor {
    padding: 26px 30px 30px;
  }
  .topic-picker {
    padding-bottom: 16px;
    margin-bottom: 16px;
  }
  .topic-options {
    margin: 12px 0;
    gap: 8px;
  }
  .topic-option {
    gap: 6px;
    min-height: 40px;
    border-radius: 10px;
    font-size: 14px;
  }
  .topic-option:hover {
    border-color: #67a38d;
  }
  .topic-guide {
    min-height: 24px;
    gap: 8px;
    font-size: 13px;
  }
  .topic-start {
    padding: 3px 8px;
    font-size: 12px;
    border-radius: 6px;
  }
  .title-row {
    display: flex;
    align-items: center;
    padding-bottom: 15px;
    border-bottom: 1px solid #e5eae7;
    gap: 12px;
  }
  .title-row:focus-within {
    border-color: #67a38d;
  }
  .headline {
    flex: 1;
    min-width: 0;
    font-size: 23px;
    height: 38px;
    padding: 0;
    border: none;
  }
  .body {
    height: clamp(172px, 24vh, 340px);
    margin-top: 18px;
    line-height: 1.85;
    font-size: 16px;
    background: white;
    color: #192d26;
  }
  .count,
  .title-row .hint {
    font-variant-numeric: tabular-nums;
  }
  .count {
    padding: 8px 0 14px;
    border-bottom: 1px solid #edf0ec;
  }
  .uploads {
    padding-top: 18px;
  }
  .dragging .gallery {
    outline: 2px dashed #67a38d;
    outline-offset: 4px;
    background: #f3faf6;
    border-radius: 10px;
  }
  .gallery {
    margin-top: 12px;
    gap: 14px;
  }
  .tile {
    width: 106px;
    height: 94px;
  }
  .preview,
  .add-photo {
    border-radius: 10px;
  }
  .preview {
    cursor: zoom-in;
  }
  .discard {
    top: 5px;
    right: 5px;
    width: 25px;
    height: 25px;
  }
  .discard:hover {
    background: #b7483c;
  }
  .add-photo {
    background: #f5faf7;
    border-color: #99bfad;
    color: #126b50;
    font-size: 13px;
  }
  .add-photo:hover,
  .category:hover {
    border-color: #67a38d;
  }
  .limits {
    margin-top: 12px;
    font-size: 12px;
  }
  .category-title {
    margin: 24px 0 12px;
  }
  .categories,
  .choices {
    gap: 8px;
  }
  .choices {
    margin-top: 14px;
  }
  .category,
  .choice {
    width: auto;
    padding: 0 14px;
    border-radius: 20px;
    border: 1px solid transparent;
    background: #f4f6f5;
    font-size: 14px;
    line-height: 34px;
  }
  .choice {
    padding: 0;
    border-radius: 9px;
    line-height: 38px;
  }
  .choice:hover {
    border-color: #67a38d;
  }
  .chosen {
    color: #126b50;
    background: #eaf6ef;
    border-color: #b2d9c6;
  }
  .settings,
  .pricing,
  .draft-card {
    margin: 0;
    padding: 24px;
    font-size: 14px;
  }
  .settings + .pricing {
    margin-top: 16px;
  }
  .pricing .pay-note {
    height: 100px;
    padding: 10px 12px;
  }
  .privacy {
    margin-top: 10px;
  }
  .publish-sidebar .section-title {
    font-size: 18px;
  }
  .label {
    font-weight: 600;
    margin: 20px 0 10px;
    gap: 8px;
  }
  .dates {
    gap: 10px;
  }
  .field {
    height: 44px;
    padding: 0 12px;
    border-radius: 9px;
    background: #f7f9f8;
    border: 1px solid #e5eae7;
    font-size: 14px;
  }
  .field:hover,
  .field:focus-within {
    background: white;
    border-color: #67a38d;
  }
  .deadline {
    margin: 16px 0 10px;
  }
  .capacity {
    margin: 20px 0 12px;
  }
  .quota {
    width: 84px;
    margin-right: 10px;
  }
  .draft-card {
    flex-direction: column;
    gap: 14px;
  }
  .preview-author {
    border-top: 1px solid #edf0ec;
    padding-top: 20px;
    gap: 10px;
    font-weight: 600;
  }
  .preview-author .tag {
    margin-left: auto;
  }
  .draft-title,
  .draft-body {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .draft-title {
    font-size: 17px;
    font-weight: 650;
  }
  .draft-body {
    white-space: pre-line;
    line-height: 1.8;
    color: #51645c;
    -webkit-line-clamp: 5;
  }
  .placeholder {
    color: #82918a;
  }
  .preview-images {
    gap: 6px;
  }
  .thumbnail {
    flex: 1;
    min-width: 0;
    height: 94px;
    border-radius: 8px;
  }
  .thumbnail:only-child {
    height: 140px;
  }
  .publish {
    margin-top: 16px;
    min-height: 48px;
    font-size: 16px;
    border-radius: 12px;
    gap: 9px;
  }
}
@media screen and (min-width: 960px) and (min-height: 840px) {
  .publish-sidebar:not(.long-form) {
    position: sticky;
    top: 96px;
  }
}
/* #endif */
</style>
