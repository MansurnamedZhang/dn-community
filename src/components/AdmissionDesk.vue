<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { accessUrl, identityRequest, type Admission, type Venue } from '@/lib/identity'
import { confirm, timeAgo, toast } from '@/lib/store'
import AccessQr from './AccessQr.vue'
// #ifdef H5
import { getCurrentInstance } from 'vue'
import { keyboardButton, useDesktop } from '@/lib/webLayout'
// #endif

const props = defineProps<{ visible: boolean }>()
const venues = ref<Venue[]>([])
const applications = ref<Admission[]>([])
const recent = ref<Admission[]>([])
const label = ref('')
const mode = ref<Venue['mode']>('dynamic')
const limit = ref('30')
const hours = ref('4')
const valid = computed(
  () =>
    label.value.trim() &&
    /^[1-9]\d{0,2}$/.test(limit.value) &&
    +limit.value <= 500 &&
    /^[1-9]\d{0,2}$/.test(hours.value) &&
    +hours.value <= 720,
)
const current = ref<Venue>()
const ticket = ref('')
const large = ref(false)
const clock = ref(Date.now())
const expiresAt = ref(0)
const rotateAt = ref(0)
const webUrl = computed(() => (ticket.value ? accessUrl('join', ticket.value) : ''))
// #ifdef H5
// The installed WeChat scanner only recognizes the original community host.
const inApp = ref(false)
const inAppUrl = computed(() => accessUrl('join', ticket.value, 'weixin'))
const dual = computed(() => !!webUrl.value && inAppUrl.value !== webUrl.value)
watch(
  () => current.value?.id,
  () => {
    inApp.value = false
  },
)
// #endif
const url = computed(() => {
  // #ifdef H5
  if (dual.value && inApp.value) return inAppUrl.value
  // #endif
  return webUrl.value
})
const busy = ref(false)
const loading = ref(false)
const error = ref('')
let disposed = false
let revision = 0
let nextPoll = 0

function seconds(at: number) {
  return Math.max(0, Math.ceil((at - clock.value) / 1000))
}
function status(venue: Venue) {
  if (!seconds(venue.expiresAt)) return '已过期'
  if (!venue.active) return '已停用'
  if (venue.used >= venue.limit) return '已满额'
  return ''
}
function canStop(venue: Venue) {
  return venue.active && seconds(venue.expiresAt) > 0
}
function remaining(at: number) {
  const s = seconds(at)
  if (s < 60) return s + ' 秒'
  const h = Math.floor(s / 3600)
  return (h ? h + ' 小时 ' : '') + Math.floor((s % 3600) / 60) + ' 分钟'
}
function clearTicket() {
  ticket.value = ''
  rotateAt.value = 0
  expiresAt.value = 0
}
function reset() {
  clearTicket()
  large.value = false
  current.value = undefined
}
function keydown(event: KeyboardEvent) {
  // #ifdef H5
  if (event.key === 'Escape') large.value = false
  else keyboardButton.onKeydown(event)
  // #endif
}

// A poll started before a change must never overwrite its result.
async function refresh(verify = true) {
  if (busy.value || loading.value || disposed || !props.visible) return
  const request = ++revision
  loading.value = true
  try {
    const result = await identityRequest('venueList', {}, () => request === revision)
    if (request !== revision) return
    venues.value = result.venues || []
    applications.value = result.applications || []
    recent.value = result.recent || []
    error.value = ''
    if (current.value) {
      const venue = venues.value.find((v) => v.id === current.value?.id)
      // Keep the presentation up on expiry so the audience never sees the review queue.
      current.value = venue || { ...current.value, active: false }
      if (status(current.value)) clearTicket()
      else if (verify && ticket.value) {
        // Manual rotation on another device does not change the list metadata.
        const code = ticket.value
        const latest = await identityRequest(
          'venueShow',
          { id: current.value.id },
          () => request === revision,
        )
        if (
          request === revision &&
          ticket.value === code &&
          latest.ticket !== code &&
          (!rotateAt.value || Date.now() < rotateAt.value)
        )
          clearTicket()
      }
    }
  } catch (e) {
    if (request === revision) {
      if (verify) clearTicket()
      error.value = e instanceof Error ? e.message : '暂时无法刷新'
    }
  } finally {
    if (request === revision) {
      loading.value = false
      nextPoll = Date.now() + 15000
    }
  }
}

async function run(op: string, fields: Record<string, unknown>, target?: Venue, auto = false) {
  if (busy.value || disposed || !props.visible) return
  const request = ++revision
  loading.value = false
  busy.value = true
  try {
    if (target) {
      const stop = op === 'venueStop'
      const message =
        '「' +
        target.label +
        '」的旧二维码和链接将立即失效。' +
        (stop ? '未完成的申请和未领取的预留名额也会失效。已入驻成员不受影响。' : '')
      if (!(await confirm(stop ? '停用入驻码？' : '确认换码？', message)) || request !== revision) return
    }
    const result = await identityRequest(op, fields, () => request === revision)
    if (request !== revision) return
    if (op === 'venueReview') {
      applications.value = applications.value.filter((a) => a.id !== fields.id)
      toast(fields.approve ? '已通过申请' : '已拒绝申请')
    } else if (op === 'venueStop') {
      if (current.value?.id === fields.id) reset()
      const stopped = venues.value.find((v) => v.id === fields.id)
      if (stopped) stopped.active = false
      applications.value = applications.value.filter((a) => a.venueId !== fields.id)
      toast('已停用')
    } else {
      const { venue, ticket: code, expiresAt: end } = result
      clock.value = Date.now()
      if (!venue || !code || !end || end <= clock.value || status(venue))
        throw new Error('入驻码不可用，请刷新')
      current.value = venue
      ticket.value = code
      expiresAt.value = end
      rotateAt.value =
        result.rotateAt ?? (venue.mode === 'dynamic' && end < venue.expiresAt ? end - 90000 : 0)
      if (op === 'venueCreate') label.value = ''
      if (!large.value && !auto && op !== 'venueRotate') uni.pageScrollTo({ scrollTop: 0, duration: 150 })
    }
  } catch (e) {
    if (request !== revision) return
    if (auto && expiresAt.value > Date.now() + 10000) {
      rotateAt.value = Date.now() + 10000
      return
    }
    if (op === 'venueShow' || op === 'venueRotate' || (op === 'venueStop' && fields.id === current.value?.id))
      clearTicket()
    toast(e instanceof Error ? e.message : '操作失败，请重试')
  } finally {
    if (request === revision) {
      busy.value = false
      void refresh(false)
    }
  }
}
function create() {
  if (valid.value)
    void run('venueCreate', {
      label: label.value.trim(),
      mode: mode.value,
      limit: +limit.value,
      hours: +hours.value,
    })
}
function show(id: string) {
  void run('venueShow', { id })
}
async function copy() {
  const venue = current.value
  const code = ticket.value
  if (!venue || venue.mode !== 'review' || !code || busy.value) return
  const unchanged = () => !disposed && current.value?.id === venue.id && ticket.value === code
  try {
    const latest = await identityRequest('venueShow', { id: venue.id }, unchanged)
    if (!unchanged()) return
    if (latest.ticket !== code || latest.expiresAt <= Date.now()) throw new Error('入驻码已更换，请重新展示')
    uni.setClipboardData({ data: webUrl.value, fail: () => toast('复制失败，请重试') })
  } catch (error) {
    if (unchanged()) {
      clearTicket()
      toast(error instanceof Error ? error.message : '请重新展示入驻码')
    }
  }
}

// #ifdef H5
const desktop = useDesktop()
const panel = getCurrentInstance()!
let sheet: HTMLIFrameElement | undefined
function discardSheet() {
  sheet?.remove()
  sheet = undefined
}
watch(ticket, discardSheet, { flush: 'sync' })
onBeforeUnmount(discardSheet)

// Print an isolated document. No admin page content, user records or controls are copied.
function printSheet(source: HTMLCanvasElement, venue: Venue) {
  discardSheet()
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0'
  sheet = document.body.appendChild(frame)
  const doc = frame.contentDocument!
  const target = frame.contentWindow!
  doc.title = 'DN营里见 · 杭州创营 OPC 社区'
  const style = doc.createElement('style')
  style.textContent = `
    @page { margin: 0 }
    body { margin: 0; padding: 18mm 12mm 0; text-align: center; color: #094836;
      font: 16pt/1.5 "Microsoft YaHei", sans-serif; overflow-wrap: anywhere }
    h1 { margin: 5mm 0; font-size: 25pt }
    canvas { display: block; width: 126mm; max-width: 95%; height: auto; margin: 4mm auto }
    p { margin: 4mm 0; font-size: 13pt }
  `
  doc.head.appendChild(style)
  function line(tag: string, value: string) {
    doc.body.appendChild(doc.createElement(tag)).textContent = value
  }
  line('strong', doc.title)
  line('h1', venue.label)
  const qr = doc.body.appendChild(doc.createElement('canvas'))
  qr.width = source.width
  qr.height = source.height
  qr.getContext('2d')!.drawImage(source, 0, 0)
  line('strong', '扫码申请加入，管理员审核通过后入驻')
  if (dual.value)
    line('p', inApp.value ? '请打开「DN营里见」小程序内的扫码入驻' : '请使用微信扫一扫打开入驻网页')
  const end = new Date(venue.expiresAt + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
  line('p', '有效期至 ' + end + '（北京时间）')
  target.addEventListener(
    'afterprint',
    () => {
      if (sheet === frame) discardSheet()
    },
    { once: true },
  )
  target.print()
}

async function printCode() {
  const venue = current.value
  const code = ticket.value
  if (busy.value || !desktop.value || !code || !venue || venue.mode !== 'review') return
  const request = ++revision
  busy.value = true
  loading.value = false
  const unchanged = () => request === revision && current.value?.id === venue.id && ticket.value === code
  try {
    const result = await identityRequest('venueShow', { id: venue.id }, unchanged)
    if (!unchanged()) return
    const latest = result.venue
    if (
      result.ticket !== code ||
      latest.id !== venue.id ||
      latest.mode !== 'review' ||
      status(latest) ||
      Date.now() >= Math.min(expiresAt.value, result.expiresAt, latest.expiresAt)
    )
      throw new Error('入驻码已变更或失效，请重新展示')
    const source = panel.proxy!.$el.querySelector('.venue-qr canvas')
    if (!(source instanceof HTMLCanvasElement) || !source.width) throw new Error('请重新展示入驻码')
    printSheet(source, latest)
  } catch (reason) {
    if (!unchanged()) return
    discardSheet()
    clearTicket()
    toast(reason instanceof Error ? reason.message : '无法打印，请重试')
  } finally {
    if (request === revision) {
      busy.value = false
      void refresh(false)
    }
  }
}
// #endif

let timer: ReturnType<typeof setInterval> | undefined
function tick() {
  clock.value = Date.now()
  if (ticket.value && clock.value >= expiresAt.value) clearTicket()
  if (busy.value) return
  if (current.value && rotateAt.value && clock.value >= rotateAt.value)
    void run('venueShow', { id: current.value.id }, undefined, true)
  else if (clock.value >= nextPoll) void refresh()
}
watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      revision++
      clearInterval(timer)
      clearTicket()
      busy.value = false
      loading.value = false
      return
    }
    clock.value = Date.now()
    void refresh()
    timer = setInterval(tick, 1000)
  },
  { immediate: true, flush: 'sync' },
)
onBeforeUnmount(() => {
  disposed = true
  revision++
  clearInterval(timer)
  reset()
})
</script>

<template>
  <view class="admission-desk" @keydown="keydown">
    <view class="main">
      <view v-if="current" class="panel venue-display">
        <view class="poster" :class="{ large }">
          <view class="brand">
            DN营里见 ·
            <text class="brand-community">杭州创营 OPC 社区</text>
          </view>
          <view class="headline">{{ current.label }}</view>
          <!-- #ifdef H5 -->
          <view v-if="dual" class="venue-readers">
            <button
              role="button"
              tabindex="0"
              :aria-pressed="!inApp"
              :disabled="busy"
              :class="{ chosen: !inApp }"
              @tap="inApp = false"
            >
              微信扫一扫
            </button>
            <button
              role="button"
              tabindex="0"
              :aria-pressed="inApp"
              :disabled="busy"
              :class="{ chosen: inApp }"
              @tap="inApp = true"
            >
              小程序内扫码
            </button>
          </view>
          <!-- #endif -->
          <view v-if="url" class="venue-qr"><AccessQr :value="url" /></view>
          <view v-else class="headline">{{ status(current) || '请重新展示入驻码' }}</view>
          <view v-if="url" class="scan">
            {{ current.mode === 'dynamic' ? '扫码加入社区' : '扫码申请加入 · 需审核' }}
          </view>
          <view class="stats">
            已用名额 {{ current.used }} / {{ current.limit }} 人
            <text v-if="!status(current)">· 剩余 {{ remaining(current.expiresAt) }}</text>
          </view>
          <view v-if="url && rotateAt" class="stats">{{ seconds(rotateAt) }} 秒后自动换码</view>
          <button
            v-if="large && !url && !status(current)"
            role="button"
            tabindex="0"
            class="venue-resume"
            :disabled="busy || loading"
            @tap="show(current.id)"
          >
            重新展示
          </button>
          <button
            v-if="url || large"
            role="button"
            tabindex="0"
            class="expand"
            :disabled="busy && !large"
            @tap="large = !large"
          >
            {{ large ? '退出大屏' : '大屏展示' }}
          </button>
        </view>
        <view v-if="!large" class="row tools">
          <button
            v-if="!url && !status(current)"
            role="button"
            tabindex="0"
            class="action"
            :disabled="busy"
            @tap="show(current.id)"
          >
            重新展示
          </button>
          <button
            v-if="url && current.mode === 'review'"
            role="button"
            tabindex="0"
            class="action venue-copy"
            :disabled="busy"
            @tap="copy"
          >
            复制链接
          </button>
          <!-- #ifdef H5 -->
          <button
            v-if="desktop && url && current.mode === 'review'"
            role="button"
            tabindex="0"
            class="action venue-print"
            :disabled="busy"
            @tap="printCode"
          >
            打印入驻码
          </button>
          <!-- #endif -->
          <button
            v-if="!status(current)"
            class="action venue-rotate"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="run('venueRotate', { id: current.id }, current)"
          >
            换码
          </button>
          <button
            v-if="canStop(current)"
            class="action danger venue-stop"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="run('venueStop', { id: current.id }, current)"
          >
            停用
          </button>
          <button class="action" role="button" tabindex="0" :disabled="busy" @tap="reset">新建入驻码</button>
        </view>
      </view>
      <view v-else class="panel venue-form">
        <view class="section-title">新建入驻码</view>
        <view class="row choices">
          <button
            class="mode dynamic"
            role="button"
            tabindex="0"
            :class="{ chosen: mode === 'dynamic' }"
            :aria-pressed="mode === 'dynamic'"
            :disabled="busy"
            @tap="mode = 'dynamic'"
          >
            动态码
            <view class="note">现场扫码直接加入</view>
          </button>
          <button
            class="mode review"
            role="button"
            tabindex="0"
            :class="{ chosen: mode === 'review' }"
            :aria-pressed="mode === 'review'"
            :disabled="busy"
            @tap="mode = 'review'"
          >
            固定码
            <view class="note">提交申请后审核</view>
          </button>
        </view>
        <view class="caption">来源名称</view>
        <input
          v-model="label"
          class="field venue-label"
          :disabled="busy"
          aria-label="来源名称"
          placeholder="如 周五开放日"
          :maxlength="24"
        />
        <view class="row choices">
          <view class="column">
            人数上限
            <input
              v-model="limit"
              class="field venue-limit"
              type="number"
              aria-label="人数上限"
              :disabled="busy"
            />
            <view class="note">1 至 500 人</view>
          </view>
          <view class="column">
            有效时长
            <input
              v-model="hours"
              class="field venue-hours"
              type="number"
              aria-label="有效时长（小时）"
              :disabled="busy"
            />
            <view class="note">1 至 720 小时</view>
          </view>
        </view>
        <view class="note">已入驻人数累计计算，成员注销后不返还名额。</view>
        <button
          role="button"
          tabindex="0"
          class="primary venue-create"
          :disabled="busy || !valid"
          @tap="create"
        >
          生成入驻码
        </button>
        <view class="note centered">
          {{
            mode === 'dynamic' ? '每 90 秒自动换码，请仅在现场展示。' : '适合打印或分享链接，审核通过后入驻。'
          }}
        </view>
      </view>
      <view v-if="!large" class="panel queue">
        <view class="between">
          <view class="section-title">待审核 · {{ applications.length }}</view>
          <button
            role="button"
            tabindex="0"
            class="action venue-refresh"
            :disabled="busy || loading"
            @tap="refresh()"
          >
            {{ loading ? '刷新中' : '刷新' }}
          </button>
        </view>
        <view v-if="error" class="note danger">{{ error }}</view>
        <view v-else-if="!applications.length && !loading" class="note">暂无入驻申请</view>
        <view v-for="item in applications" :key="item.id" class="row record application">
          <view class="column">
            {{ item.name }}
            <view class="note">{{ item.kind }} · {{ item.label }} · {{ timeAgo(item.createdAt) }}</view>
          </view>
          <button
            class="action danger deny"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="run('venueReview', { id: item.id, approve: false })"
          >
            拒绝
          </button>
          <button
            class="action approve"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="run('venueReview', { id: item.id, approve: true })"
          >
            通过
          </button>
        </view>
      </view>
    </view>
    <view v-if="!large" class="side">
      <view class="panel sources">
        <view class="section-title">入驻来源</view>
        <view v-if="!venues.length && !error" class="note">
          {{ loading ? '正在加载…' : '生成后可在这里查看人数、再次展示入驻码。' }}
        </view>
        <view v-for="venue in venues" :key="venue.id" class="row record venue-source">
          <view class="column">
            {{ venue.label }}
            <view class="note">
              {{ venue.mode === 'dynamic' ? '动态码' : '固定码' }} · 已用名额 {{ venue.used }} /
              {{ venue.limit }} 人
            </view>
            <view v-if="!status(venue)" class="note">剩余 {{ remaining(venue.expiresAt) }}</view>
          </view>
          <text v-if="status(venue)" class="note">{{ status(venue) }}</text>
          <button
            v-else
            role="button"
            tabindex="0"
            class="action venue-show"
            :disabled="busy"
            @tap="show(venue.id)"
          >
            展示
          </button>
          <button
            v-if="canStop(venue)"
            role="button"
            tabindex="0"
            class="action danger venue-source-stop"
            :disabled="busy"
            @tap="run('venueStop', { id: venue.id }, venue)"
          >
            停用
          </button>
        </view>
      </view>
      <view class="panel recent">
        <view class="section-title">最近入驻</view>
        <view v-if="!recent.length && !loading && !error" class="note">暂无入驻记录</view>
        <view v-for="item in recent" :key="item.id" class="record">
          {{ item.name }}
          <view class="note">{{ item.label }} · {{ timeAgo(item.createdAt) }}</view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.admission-desk {
  grid-column: 1 / -1;
  font-size: 14px;
  word-break: break-all;
}
.panel {
  margin-bottom: 14px;
  padding: 18px;
}
.section-title {
  font-size: 17px;
}
.row {
  gap: 8px;
}
.column,
.mode {
  flex: 1;
  min-width: 0;
}
.note {
  font-size: 12px;
  font-weight: 400;
  color: #5a7066;
  margin-top: 4px;
}
.choices,
.caption,
.venue-create {
  margin-top: 16px;
}
.field {
  margin-top: 6px;
  font-size: 15px;
  height: 42px;
  padding: 0 12px;
  border-radius: 10px;
}
.mode {
  padding: 12px 2px;
  border-radius: 12px;
  font-weight: 650;
  border: 1px solid #dce5df;
}
.chosen {
  color: #126b50;
  border-color: #16835a;
  background: #ecf6f0;
}
.venue-create {
  font-size: 15px;
  min-height: 44px;
  border-radius: 12px;
}
.centered {
  margin-top: 10px;
  text-align: center;
}
.record {
  padding: 12px 0;
  border-bottom: 1px solid #edf0ed;
}
.record:last-child {
  padding-bottom: 0;
  border: 0;
}
.action,
.venue-resume,
.expand {
  min-height: 36px;
  line-height: 36px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 600;
  color: #126b50;
  background: #e6f3ec;
  border-radius: 9px;
}
.danger {
  color: #a03a30;
  background: #fff1ee;
}
.tools {
  margin-top: 14px;
  justify-content: center;
  flex-wrap: wrap;
}
.venue-display {
  padding: 10px 10px 14px;
}
.poster {
  text-align: center;
  border-radius: 14px;
  color: #fff;
  background: #094836;
  padding: 20px 12px;
}
.brand {
  font-weight: 650;
  font-size: 14px;
  color: #c0efcf;
  letter-spacing: 0.5px;
}
.brand-community {
  white-space: nowrap;
}
.headline {
  font-size: 22px;
  font-weight: 700;
  margin-top: 6px;
}
/* #ifdef H5 */
.venue-readers {
  display: flex;
  justify-content: center;
  gap: 4px;
  margin: 12px auto 4px;
  padding: 4px;
  border-radius: 12px;
  background: #ffffff1a;
  max-width: 285px;
}
.venue-readers button {
  flex: 1;
  font-size: 13px;
  line-height: 36px;
  border-radius: 9px;
  color: #fff;
}
.venue-readers .chosen {
  color: #0c513d;
  background: #e8f7dc;
  font-weight: 600;
}
/* #endif */
.venue-qr {
  margin: 14px auto;
  max-width: 100%;
  width: 300px;
  background: #fff;
  border-radius: 14px;
  overflow: hidden;
}
.scan {
  font-size: 18px;
  font-weight: 650;
}
.stats {
  margin-top: 4px;
  color: #c4e4d7;
  font-variant-numeric: tabular-nums;
}
.venue-resume,
.expand {
  margin: 12px auto 0;
  width: 104px;
  background: #dcf5b7;
  border-radius: 20px;
}
.poster.large {
  position: fixed;
  inset: 0;
  z-index: 999;
  overflow: auto;
  border-radius: 0;
  padding: calc(18px + env(safe-area-inset-top)) 16px calc(18px + env(safe-area-inset-bottom));
}
.large .venue-qr {
  width: 58vh;
  max-width: 86vw;
}
.large .headline {
  font-size: clamp(22px, 4vh, 52px);
}
/* #ifdef H5 */
@media screen and (min-width: 960px) {
  .admission-desk {
    display: grid;
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
    gap: 22px;
    font-size: 15px;
  }
  .panel {
    padding: 24px;
    margin-bottom: 22px;
  }
  .section-title {
    font-size: 18px;
  }
  .note {
    font-size: 13px;
  }
  .row {
    gap: 12px;
  }
  .mode:hover,
  .action:hover {
    filter: brightness(0.96);
  }
  .venue-display {
    padding: 14px;
  }
  .large .scan {
    font-size: 26px;
  }
  .large .stats {
    font-size: 18px;
  }
}
/* #endif */
</style>
