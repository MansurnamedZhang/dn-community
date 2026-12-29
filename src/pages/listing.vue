<template>
  <!-- #ifdef H5 -->
  <PageBar title="橱窗详情" :from-share="fromShare" />
  <!-- #endif -->
  <view v-if="item" class="page listing-detail">
    <button
      v-if="fromShare"
      class="row share-home"
      role="button"
      tabindex="0"
      @tap="returnToCommunity"
      @keydown.enter.prevent="returnToCommunity"
      @keydown.space.prevent="returnToCommunity"
    >
      <DnIcon name="house" color="green" :size="30" />
      返回社区
    </button>
    <view class="panel summary">
      <view class="row meta">
        <text class="tag">{{ item.category }}</text>
        <text class="listing-status" :class="{ active: item.status === 'active' }">{{ status }}</text>
        <view class="listing-share-action"><ShareTrigger :item="item" tone="green" /></view>
      </view>
      <view class="title listing-title">
        <text user-select>{{ item.title }}</text>
      </view>
      <view class="listing-price">{{ priceLabel(item.priceFen) }}</view>
    </view>

    <view class="panel seller" @keydown="press">
      <button class="row profile" role="button" tabindex="0" @tap="person(item.authorId)">
        <Avatar :user="author" :size="76" />
        <view class="identity">
          <view class="cut"><MemberName :user="author" /></view>
          <view class="published">{{ timeAgo(item.createdAt) }}发布</view>
        </view>
        <DnIcon name="chevron-right" color="muted" :size="32" />
      </button>
      <view v-if="mine" class="management">
        <view class="row controls">
          <button class="secondary listing-edit" role="button" tabindex="0" :disabled="busy" @tap="edit">
            <DnIcon name="pencil" color="green" :size="28" />
            编辑
          </button>
          <button
            v-if="item.status === 'active'"
            class="secondary listing-hide"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="changeStatus('hidden')"
          >
            下架
          </button>
          <button
            v-else
            class="primary listing-relist"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="changeStatus('active')"
          >
            重新上架
          </button>
        </view>
        <button
          v-if="item.status !== 'sold'"
          class="primary listing-sold"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="changeStatus('sold')"
        >
          标记{{ soldLabel }}
        </button>
      </view>
      <template v-else-if="item.status === 'active'">
        <view v-if="contact" class="contact-box">
          <view class="between">
            <text>联系方式</text>
            <button class="row copy-contact" role="button" tabindex="0" @tap="copyContact">
              <DnIcon name="copy" color="green" :size="29" />
              复制
            </button>
          </view>
          <text class="contact-value" user-select>{{ contact }}</text>
        </view>
        <button
          v-else
          class="primary listing-contact"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="showContact"
        >
          <DnIcon name="message-circle" color="white" :size="32" />
          查看联系方式
        </button>
        <view class="reminder">请与发布人核实详情，谨慎转账。</view>
      </template>
      <view v-else class="reminder">当前内容已停止展示。</view>
      <view class="row tools">
        <button
          v-if="!mine && !admin"
          class="listing-report"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="reporting = true"
        >
          举报
        </button>
        <button
          v-if="mine || admin"
          class="listing-delete"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="remove"
        >
          {{ mine ? '删除' : '管理员删除' }}
        </button>
      </view>
    </view>

    <view class="panel description">
      <view class="section-title">{{ item.category }}介绍</view>
      <PhotoGallery v-if="item.images.length" :urls="item.images" detail />
      <view class="body-copy">
        <text user-select>{{ item.body }}</text>
      </view>
    </view>

    <view v-if="reporting" class="scrim" @keydown="press">
      <view class="panel report-dialog" role="dialog" aria-label="举报橱窗内容">
        <view class="section-title">举报橱窗内容</view>
        <textarea
          v-model="reason"
          class="field report-reason"
          :maxlength="200"
          :cursor-spacing="80"
          :disabled="busy"
          placeholder="请说明具体问题，管理员会收到并处理"
        />
        <view class="row controls">
          <button class="secondary" role="button" tabindex="0" :disabled="busy" @tap="closeReport">
            取消
          </button>
          <button
            class="primary submit-report"
            role="button"
            tabindex="0"
            :disabled="busy || !reason.trim()"
            @tap="report"
          >
            提交举报
          </button>
        </view>
      </view>
    </view>
  </view>
  <view v-else-if="phase !== 'init'" class="page listing-unavailable">
    <view class="panel empty" @keydown="press">
      <template v-if="phase === 'offline'">
        暂时无法加载橱窗
        <button class="primary" role="button" tabindex="0" @tap="refresh()">重新加载</button>
      </template>
      <template v-else>这条橱窗内容已下架或暂时不可见</template>
      <button class="secondary" role="button" tabindex="0" @tap="back()">返回</button>
    </view>
  </view>
  <ShareSheet v-if="sharing" :target="sharing" @close="closeShare" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onHide, onLoad, onPullDownRefresh, onShow, onUnload } from '@dcloudio/uni-app'
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import DnIcon from '@/components/Icon.vue'
import PhotoGallery from '@/components/PhotoGallery.vue'
import type { Listing } from '@/lib/model'
import ShareSheet from '@/components/ShareSheet.vue'
import ShareTrigger from '@/components/ShareTrigger.vue'
import { returnToCommunity, usePageShare } from '@/lib/share'
import { priceLabel } from '@/lib/money'
import { act, back, confirm, go, member, person, phase, refresh, state, timeAgo, toast } from '@/lib/store'
// #ifdef H5
import PageBar from '@/components/web/PageBar.vue'
import { keyboardButton } from '@/lib/webLayout'
// #endif

const id = ref('')
const viewer = computed(() => (phase.value === 'ready' && state.me.active ? state.me.id : ''))
const admin = computed(() => state.me.role === 'admin')
const item = computed(() => {
  if (!viewer.value) return
  return state.listings.find(
    (entry) =>
      entry.id === id.value && (entry.status === 'active' || entry.authorId === viewer.value || admin.value),
  )
})
const author = computed(() => member(item.value?.authorId || ''))
const { sharing, closeShare, shareMessage } = usePageShare(() => item.value)
// #ifdef MP-WEIXIN
import { onShareAppMessage } from '@dcloudio/uni-app'
onShareAppMessage(shareMessage)
// #endif
const fromShare = ref(false)
const mine = computed(() => item.value?.authorId === viewer.value)
const soldLabel = computed(() => (item.value?.category === '服务' ? '已结束' : '已售'))
const status = computed(() => {
  if (item.value?.status === 'hidden') return '已下架'
  if (item.value?.status === 'sold') return soldLabel.value
  return '在售'
})
const busy = ref(false)
const contact = ref('')
const reporting = ref(false)
const reason = ref('')
let generation = 0
function closeReport() {
  reporting.value = false
  reason.value = ''
}
function leave() {
  generation++
  contact.value = ''
  closeReport()
}
onLoad((query) => {
  fromShare.value = query?.from === 'share'
  id.value = query?.id || ''
})
onShow(() => {
  void refresh(true)
})
onPullDownRefresh(() => {
  void refresh().finally(() => uni.stopPullDownRefresh())
})
onHide(leave)
onUnload(leave)
watch([viewer, id], leave, { flush: 'sync' })
watch(
  () => item.value?.updatedAt,
  () => {
    contact.value = ''
    if (!item.value) closeReport()
  },
  { flush: 'sync' },
)

function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
function edit() {
  if (!busy.value && mine.value) go('/pages/write?kind=listing&id=' + encodeURIComponent(id.value))
}
async function submit(type: string, data: Record<string, unknown> = {}) {
  if (!item.value || busy.value) return
  const current = generation
  busy.value = true
  try {
    const result = await act(type, { entryId: id.value, ...data })
    if (current === generation) return result
  } finally {
    busy.value = false
  }
}
async function changeStatus(next: Listing['status']) {
  if (!mine.value || !item.value) return
  const result = await submit('listingStatus', { status: next, updatedAt: item.value.updatedAt })
  if (result) toast(next === 'active' ? '已重新上架' : status.value)
}
async function remove() {
  if (!item.value || busy.value || !(mine.value || admin.value)) return
  const current = generation
  const version = item.value.updatedAt
  if (!(await confirm('删除橱窗内容？', '删除后无法恢复。'))) return
  if (current !== generation || !item.value) return
  if (version !== item.value.updatedAt) return toast('内容已更新，请重新确认')
  if (await submit('remove', { updatedAt: version })) back()
}
async function showContact() {
  if (mine.value || item.value?.status !== 'active') return
  const version = item.value.updatedAt
  const result = await submit('listingContact')
  if (!result || !item.value) return
  if (item.value.updatedAt !== version || item.value.status !== 'active')
    return toast('内容已更新，请重新查看')
  if (!result.contact) return toast('发布人暂未提供联系方式')
  contact.value = result.contact
}
function copyContact() {
  if (contact.value && item.value?.status === 'active') {
    uni.setClipboardData({ data: contact.value, fail: () => toast('复制失败，请手动复制') })
  }
}
async function report() {
  if (!reporting.value || !reason.value.trim() || mine.value) return
  if (await submit('report', { reason: reason.value.trim() })) {
    closeReport()
    toast('已提交举报')
  }
}
</script>

<style scoped>
.listing-share-action {
  margin-left: auto;
}
.share-home {
  gap: 10rpx;
  color: #167450;
  padding: 0 6rpx 20rpx;
  font-size: 26rpx;
}
/* #ifdef H5 */
@media (min-width: 960px) {
  .share-home {
    display: none;
  }
}
/* #endif */
.listing-detail {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 14px;
  color: #192d26;
}
.listing-detail .panel {
  min-width: 0;
  padding: 18px;
  border-radius: 16px;
}
.meta {
  gap: 10px;
}
.meta .tag,
.listing-status,
.published,
.reminder {
  font-size: 13px;
}
.meta .tag {
  border-radius: 6px;
  padding: 3px 10px;
}
.listing-status,
.published,
.reminder,
.tools {
  color: #61736a;
}
.active,
.listing-price,
.copy-contact {
  color: #126b50;
}
.listing-title,
.contact-value,
.body-copy {
  word-break: break-word;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  user-select: text;
}
.listing-title {
  margin: 14px 0 10px;
  font-size: 21px;
  line-height: 1.4;
}
.listing-price {
  font-size: 26px;
  line-height: 1.3;
  font-weight: 700;
}
.profile {
  width: 100%;
  gap: 11px;
  text-align: left;
}
.identity {
  min-width: 0;
  flex: 1;
  font-size: 16px;
  font-weight: 600;
}
.published {
  margin-top: 2px;
  font-weight: 400;
}
.management,
.listing-contact,
.contact-box {
  margin-top: 18px;
}
.controls {
  gap: 10px;
}
.controls .primary,
.controls .secondary {
  flex: 1;
}
.listing-sold {
  margin-top: 10px;
}
.listing-detail .primary,
.listing-detail .secondary,
.listing-unavailable .primary,
.listing-unavailable .secondary {
  padding: 0 10px;
  min-height: 42px;
  border-radius: 12px;
  font-size: 15px;
  gap: 6px;
}
.contact-box {
  background: #eff6f1;
  border-radius: 12px;
  padding: 6px 14px 14px;
  color: #536b5f;
  font-size: 13px;
}
.copy-contact {
  gap: 5px;
  font-size: 14px;
  font-weight: 600;
  min-height: 36px;
}
.contact-value {
  display: block;
  font-size: 16px;
  color: #192d26;
}
.reminder {
  margin-top: 12px;
  text-align: center;
}
.tools {
  justify-content: center;
  gap: 20px;
  margin-top: 8px;
  margin-bottom: -8px;
}
.tools .listing-report,
.tools .listing-delete {
  padding: 8px 12px;
  font-size: 14px;
}
.listing-delete {
  color: #ad4238;
}
.section-title {
  font-size: 17px;
}
.body-copy {
  color: #293e36;
  margin-top: 15px;
  font-size: 16px;
  line-height: 1.8;
}
.scrim {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: #17292366;
  display: flex;
  align-items: center;
  justify-content: center;
}
.report-dialog {
  width: 90vw;
  max-width: 440px;
}
.report-reason {
  width: 100%;
  margin: 18px 0;
  height: 130px;
  border-radius: 12px;
  font-size: 15px;
  padding: 12px;
}
.listing-unavailable .empty {
  font-size: 15px;
}
.listing-unavailable .primary,
.listing-unavailable .secondary {
  margin: 16px auto 0;
  max-width: 220px;
}
/* #ifdef H5 */
.profile:hover,
.tools .listing-report:hover,
.tools .listing-delete:hover {
  color: #126b50;
}
@media screen and (min-width: 960px) {
  .page.listing-detail {
    width: calc(100% - 64px);
    max-width: 1120px;
    padding: 28px 0 64px;
    grid-template-columns: minmax(0, 1fr) 336px;
    grid-template-rows: max-content 1fr;
    grid-template-areas: 'summary seller' 'description seller';
    gap: 20px 24px;
  }
  .listing-detail .panel {
    padding: 28px 32px;
  }
  .summary {
    grid-area: summary;
  }
  .listing-detail .seller {
    grid-area: seller;
    padding: 24px;
    position: sticky;
    top: 96px;
  }
  .description {
    grid-area: description;
  }
  .listing-title {
    font-size: 27px;
    margin: 18px 0 15px;
  }
  .listing-price {
    font-size: 30px;
  }
  .section-title {
    font-size: 18px;
  }
  .body-copy {
    margin-top: 20px;
    line-height: 1.9;
  }
}
/* #endif */
</style>
