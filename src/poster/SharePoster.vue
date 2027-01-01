<script setup lang="ts">
import {
  computed,
  getCurrentInstance,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import { shareItem, shareUrl, usePosterPicker, type ShareTarget } from '@/lib/share'
import { now, state } from '@/lib/store'
import { makePoster, introLimit, posterText, type PosterTheme } from '@/lib/poster'
import { createPosterImage, type PosterImage } from '@/lib/posterExport'
// #ifdef H5
import { androidPoster } from '@/lib/posterExport'
// #endif
import { gallery, illustration, type PosterArtwork, type PosterStyle } from '@/lib/posterArt'
import { pickPosterPhoto, type PosterPhoto, type PosterPicker } from '@/lib/posterPhoto'
import DnIcon from '@/components/Icon.vue'
// #ifdef MP-WEIXIN
import { inject } from 'vue'
import { posterKey } from '@/lib/posterSession'
// #endif

const props = defineProps<{ target: ShareTarget }>()
const host = getCurrentInstance()!.proxy!
const owner = state.me.id
const beginPicking = usePosterPicker()
const style = ref<PosterStyle>('lake')
const photo = shallowRef<PosterPhoto>()
const fit = ref<PosterArtwork['fit']>('contain')
const theme = computed<PosterTheme>(() =>
  style.value === 'sunset' || style.value === 'night' ? style.value : 'lake',
)
const item = computed(() => (owner === state.me.id ? shareItem(props.target) : undefined))
const url = computed(() => shareUrl(props.target))
const localOnly = computed(() => /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url.value))
const offered = computed(() =>
  makePoster(props.target, item.value, owner, url.value, theme.value, true, now.value),
)
const summary = computed(() => offered.value?.summary)
const story = computed(() => {
  const s = summary.value
  return s?.kind === 'event' || s?.kind === 'topic' ? s : undefined
})
const include = ref(!!story.value)
const updated = ref(false)
const limit = computed(() => introLimit[story.value?.kind ?? 'event'])
function showContent() {
  include.value = true
  updated.value = false
}

function defaults() {
  const s = story.value
  return {
    intro: s?.intro ?? '',
    location: s?.kind === 'event' ? s.location : '',
    showIntro: true,
    showLocation: true,
  }
}
const draft = ref(defaults())
// #ifdef MP-WEIXIN
const session = inject(posterKey, undefined)
if (session?.saved && session.owner === owner && !session.closed) {
  const previous = session.saved
  session.saved = undefined
  if (previous.source === JSON.stringify(summary.value ?? null)) {
    updated.value = previous.updated
    style.value = previous.style
    fit.value = previous.fit
    photo.value = previous.photo
    include.value = previous.include && !!summary.value
    draft.value = { ...previous.fields }
  } else {
    previous.photo?.dispose()
    include.value = false
    updated.value = true
  }
}
// #endif
const content = computed(() => {
  if (!include.value) return makePoster(props.target, item.value, owner, url.value, theme.value, false)
  const s = story.value
  if (!s || !offered.value) return offered.value
  // The draft never mutates the original entry or reaches the share link.
  const edited = { ...s, intro: draft.value.showIntro ? posterText(draft.value.intro) : '' }
  if (edited.kind === 'event') {
    edited.location = draft.value.showLocation ? posterText(draft.value.location) : ''
  }
  return { ...offered.value, summary: edited }
})

// An edit by somebody else invalidates the preview. Don't publish a changed location
// or price under an old draft without the member seeing the new information.
watch(
  () => JSON.stringify([props.target.id, summary.value]),
  () => {
    include.value = false
    updated.value = true
    draft.value = defaults()
  },
  { flush: 'sync' },
)

let saveLabel = '下载海报'
let saved = '已发起下载'
let saveFailed = '请长按海报保存，或在浏览器中打开后下载'
let saveTip = '也可长按海报保存图片'
// #ifdef H5
if (androidPoster()) {
  saveLabel = '保存海报'
  saved = '海报已保存到所选位置'
  saveTip = '选择保存位置 · PNG 图片 · 1080 × 1440 像素'
  saveFailed = '保存失败，请重新选择保存位置'
} else if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
  saveTip = 'PNG 图片 · 1080 × 1440 像素'
  saveFailed = '下载未完成，请右键点击海报另存图片'
}
// #endif
// #ifdef MP-WEIXIN
saveLabel = '保存到相册'
saved = '海报已保存到相册'
saveFailed = '保存失败，请长按图片重试'
// #endif
const image = shallowRef<PosterImage>()
const drawing = ref(false)
const error = ref('')
const message = ref('')
const needsRetry = ref(false)
const busy = ref<'save' | 'share' | 'pick'>()
const fingerprint = computed(() => JSON.stringify([content.value, style.value]))
let picker: PosterPicker | undefined
let mounted = false
let revision = 0
let redraw: ReturnType<typeof setTimeout> | undefined
let queue = Promise.resolve()

function chooseStyle(next: PosterStyle) {
  if (busy.value) return
  const refresh = photo.value && style.value === next
  photo.value?.dispose()
  photo.value = undefined
  message.value = ''
  style.value = next
  if (refresh) generate()
}

function chooseFit(mode: PosterArtwork['fit']) {
  if (busy.value || mode === fit.value) return
  fit.value = mode
  generate()
}

async function upload() {
  if (busy.value || !mounted || !content.value) return
  busy.value = 'pick'
  message.value = ''
  const finish = beginPicking?.()
  picker = {
    active: () => mounted && !!content.value,
    closed: () => finish?.(),
  }
  try {
    const next = await pickPosterPhoto(picker)
    if (!next) return
    if (!mounted || !content.value) return next.dispose()
    await generate(next)
  } catch (reason) {
    if (mounted) message.value = reason instanceof Error ? reason.message : '图片读取失败，请重新选择'
  } finally {
    picker?.closed()
    picker = undefined
    busy.value = undefined
  }
}

function discard() {
  revision++
  image.value?.dispose()
  image.value = undefined
}

function generate(replacement?: PosterPhoto) {
  if (!mounted) return
  clearTimeout(redraw)
  // A new local file can pass getImageInfo but fail in the canvas. Keep the
  // current image until the replacement PNG succeeds. Content changes still
  // revoke the preview immediately, including during a pending replacement.
  if (!replacement) {
    discard()
    error.value = ''
    needsRetry.value = false
  }
  message.value = ''
  const data = content.value
  const source = replacement ?? photo.value
  const art: PosterArtwork | undefined = source
    ? { src: source.src, key: 'custom', fit: replacement ? 'contain' : fit.value }
    : illustration(style.value)
  if (!data) {
    replacement?.dispose()
    error.value = '无法生成海报，请返回后重试'
    return
  }
  const current = revision
  const isCurrent = () => current === revision && mounted
  queue = queue.then(async () => {
    try {
      if (!isCurrent()) return
      drawing.value = true
      await nextTick()
      if (!isCurrent()) return
      const result = await createPosterImage(data, host, isCurrent, art)
      if (!isCurrent()) return result.dispose()
      if (replacement) {
        image.value?.dispose()
        photo.value?.dispose()
        photo.value = replacement
        fit.value = 'contain'
      }
      image.value = result
      needsRetry.value = false
      error.value = ''
    } catch (reason) {
      if (!isCurrent()) return
      if (replacement)
        message.value =
          reason instanceof Error && reason.message.includes('万像素')
            ? reason.message
            : '图片读取失败，请重新选择'
      if (!image.value) error.value = '海报生成失败，请重试'
    } finally {
      if (replacement && replacement !== photo.value) replacement.dispose()
      // Detach even after a timeout. An in-flight native export must never read a subsequent poster.
      drawing.value = false
      await nextTick()
    }
  })
  return queue
}

onMounted(() => {
  mounted = true
  generate()
})
watch(
  fingerprint,
  () => {
    // Invalidate synchronously, but let a burst of input share one canvas export.
    discard()
    clearTimeout(redraw)
    needsRetry.value = false
    message.value = error.value = ''
    redraw = setTimeout(() => generate(), 120)
  },
  { flush: 'sync' },
)
onBeforeUnmount(() => {
  mounted = false
  clearTimeout(redraw)
  picker?.cancel?.()
  picker?.closed()
  picker = undefined
  discard()
  // #ifdef MP-WEIXIN
  if (session && !session.closed && session.owner === owner && item.value) {
    session.saved = {
      source: JSON.stringify(summary.value ?? null),
      fields: { ...draft.value },
      updated: updated.value,
      style: style.value,
      fit: fit.value,
      include: include.value,
      photo: photo.value,
    }
    return
  }
  // #endif
  photo.value?.dispose()
})

async function useImage(action: 'save' | 'share') {
  const current = image.value
  if (!current || busy.value || !mounted || !item.value || !content.value) return
  const run = current[action]
  if (!run) return
  message.value = ''
  busy.value = action
  try {
    await run()
    if (image.value === current && action === 'save') message.value = saved
  } catch (reason) {
    if (current !== image.value || (reason as Error)?.name === 'AbortError') return
    message.value = action === 'share' ? '分享未完成，可以先保存图片再转发' : saveFailed
    // #ifdef H5
    if (action === 'save' && androidPoster() && reason instanceof Error) message.value = reason.message
    // #endif
    if (reason instanceof Error && reason.message.startsWith('系统尚未')) {
      needsRetry.value = true
      message.value = '系统尚未返回结果，请确认是否已完成再重试'
    }
    // #ifdef MP-WEIXIN
    if (reason instanceof Error && reason.message.includes('相册')) message.value = reason.message
    // #endif
  } finally {
    busy.value = undefined
  }
}
</script>
<template>
  <view class="poster-pane">
    <!-- #ifdef MP-WEIXIN -->
    <canvas v-if="drawing" id="dn-poster-canvas" class="poster-canvas" type="2d" />
    <!-- #endif -->
    <view class="poster-body">
      <view class="poster-preview">
        <!-- #ifdef H5 -->
        <img
          v-if="image"
          :src="image.src"
          class="poster-image"
          :alt="content?.summary?.title || 'DN营里见 · 杭州创营 OPC 社区邀请函'"
        />
        <!-- #endif -->
        <!-- #ifdef MP-WEIXIN -->
        <image v-if="image" :src="image.src" class="poster-image" show-menu-by-longpress mode="aspectFit" />
        <!-- #endif -->
        <view v-if="!image" class="poster-wait" role="status">
          <text>{{ error || '正在生成海报…' }}</text>
          <button
            v-if="error"
            class="poster-retry"
            role="button"
            tabindex="0"
            :disabled="!!busy"
            @tap="generate()"
          >
            重新生成
          </button>
        </view>
      </view>
      <view class="poster-controls">
        <view v-if="summary" class="row poster-switch" role="group" aria-label="海报内容">
          <button
            class="poster-summary"
            :class="{ active: include }"
            :aria-pressed="include"
            tabindex="0"
            role="button"
            :disabled="!!busy"
            @tap="showContent"
          >
            {{ target.kind === 'event' ? '活动邀请' : target.kind === 'topic' ? '话题摘要' : '显示标题' }}
          </button>
          <button
            class="poster-invite"
            :class="{ active: !include }"
            :aria-pressed="!include"
            tabindex="0"
            role="button"
            :disabled="!!busy"
            @tap="include = false"
          >
            仅社区邀请
          </button>
        </view>
        <view v-if="updated" class="poster-local" role="status">原内容已更新，请重新选择并核对海报。</view>
        <view v-if="include && story" class="poster-copy">
          <view class="between">
            <button
              class="row poster-toggle-intro"
              role="button"
              tabindex="0"
              :disabled="!!busy"
              :aria-pressed="draft.showIntro"
              @tap="draft.showIntro = !draft.showIntro"
            >
              <view class="summary-track" :class="{ on: draft.showIntro }">
                <view class="summary-thumb" />
              </view>
              简介
              <text v-if="draft.showIntro" class="poster-count">{{ draft.intro.length }} / {{ limit }}</text>
            </button>
            <button
              class="poster-reset"
              role="button"
              tabindex="0"
              :disabled="!!busy"
              @tap="draft = defaults()"
            >
              恢复原文
            </button>
          </view>
          <textarea
            v-if="draft.showIntro"
            v-model="draft.intro"
            class="poster-intro"
            aria-label="海报简介"
            placeholder="写一段吸引大家参与的简介"
            :maxlength="limit"
            :disabled="!!busy"
            :cursor-spacing="24"
          />
          <template v-if="story.kind === 'event'">
            <button
              class="row poster-toggle-location"
              role="button"
              tabindex="0"
              :aria-pressed="draft.showLocation"
              :disabled="!!busy"
              @tap="draft.showLocation = !draft.showLocation"
            >
              <view class="summary-track" :class="{ on: draft.showLocation }">
                <view class="summary-thumb" />
              </view>
              地点
            </button>
            <input
              v-if="draft.showLocation"
              v-model="draft.location"
              class="poster-location"
              :maxlength="80"
              :disabled="!!busy"
              aria-label="海报地点"
              :cursor-spacing="24"
              placeholder="填写便于公开的地点"
            />
          </template>
        </view>
        <view class="row poster-heading">
          <text>海报配图</text>
          <text class="poster-caption">{{ photo ? '自选图片仅在本机使用' : '可从本机选图' }}</text>
        </view>
        <view class="poster-themes" role="group" aria-label="选择海报配图">
          <button
            v-for="option in gallery"
            :key="option.key"
            class="poster-theme"
            :class="{ selected: !photo && option.key === style }"
            :data-theme="option.key"
            role="button"
            tabindex="0"
            :aria-pressed="!photo && option.key === style"
            :disabled="!!busy"
            @tap="chooseStyle(option.key)"
          >
            <image
              class="poster-sample"
              mode="aspectFill"
              :src="'/static/posters/thumbs/' + option.key + '.jpg'"
            />
            <text class="poster-name">{{ option.label }}</text>
            <view v-if="!photo && option.key === style" class="poster-mark" aria-hidden="true" />
          </button>
          <button
            class="row poster-upload"
            :class="{ selected: !!photo }"
            :aria-label="photo ? '更换图片' : '上传图片'"
            role="button"
            tabindex="0"
            :aria-pressed="!!photo"
            :disabled="!!busy"
            @tap="upload"
          >
            <DnIcon name="image-plus" color="green" :size="34" />
            {{ busy === 'pick' ? '选图中' : photo ? '更换' : '上传' }}
          </button>
        </view>
        <view v-if="photo" class="row poster-crop">
          <view class="row poster-modes" role="group" aria-label="图片显示方式">
            <button
              class="poster-fit"
              tabindex="0"
              role="button"
              data-fit="contain"
              :aria-pressed="fit === 'contain'"
              :class="{ active: fit === 'contain' }"
              :disabled="!!busy"
              @tap="chooseFit('contain')"
            >
              完整显示
            </button>
            <button
              class="poster-fit"
              tabindex="0"
              role="button"
              data-fit="cover"
              :aria-pressed="fit === 'cover'"
              :class="{ active: fit === 'cover' }"
              :disabled="!!busy"
              @tap="chooseFit('cover')"
            >
              居中铺满
            </button>
          </view>
          <button
            class="poster-remove"
            tabindex="0"
            role="button"
            :disabled="!!busy"
            @tap="chooseStyle(style)"
          >
            移除图片
          </button>
        </view>
      </view>
    </view>
    <view class="poster-export">
      <view class="poster-hint">
        {{ include ? '图上信息对外可见，请核对文字和配图。' : '仅展示社区邀请，扫码登录或受邀加入后查看。' }}
        {{ include && story ? '编辑不影响原文。' : '' }}
      </view>
      <view v-if="localOnly" class="poster-local">本机预览链接仅限当前电脑访问</view>
      <button
        v-if="needsRetry"
        class="primary poster-save"
        role="button"
        tabindex="0"
        :disabled="!!busy"
        @tap="generate()"
      >
        重新生成海报
      </button>
      <view v-else class="row poster-actions">
        <button
          class="primary poster-save"
          :disabled="!!busy || !image"
          tabindex="0"
          role="button"
          @tap="useImage('save')"
        >
          {{ busy === 'save' ? '保存中…' : saveLabel }}
        </button>
        <button
          v-if="image?.share"
          class="secondary poster-share"
          :disabled="!!busy"
          tabindex="0"
          role="button"
          @tap="useImage('share')"
        >
          分享图片
        </button>
      </view>
      <view class="poster-feedback" role="status" aria-live="polite">
        {{ message || saveTip }}
      </view>
    </view>
  </view>
</template>
<style scoped>
.poster-pane {
  display: flex;
  flex-direction: column;
  flex-shrink: 1;
  min-height: 0;
  max-height: calc(100vh - 180rpx - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  color: #16352b;
}
.poster-body {
  min-height: 0;
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 6px 5px;
}
.poster-export {
  flex: none;
  padding-top: 9px;
  border-top: 1px solid #edf1eb;
}
/* #ifdef MP-WEIXIN */
/* On the standalone editor page the native page owns scrolling and Back. */
.poster-pane {
  max-height: none;
}
.poster-body {
  overflow: visible;
}
.poster-export {
  position: sticky;
  bottom: 0;
  z-index: 2;
  background: #fff;
  padding-bottom: calc(12rpx + env(safe-area-inset-bottom));
}
/* #endif */
.poster-canvas {
  position: fixed;
  left: -1200px;
  top: -1500px;
  width: 270px;
  height: 360px;
  pointer-events: none;
}
.poster-preview {
  width: 76vw;
  max-width: 321px;
  width: min(76%, 288px, max(168px, 26vh));
  flex: none;
  position: relative;
  margin: 0 auto 12px;
  border-radius: 12px;
  overflow: hidden;
  background: #f0f6f2;
  box-shadow:
    0 4px 20px #0a432019,
    0 0 0 1px #19422c10;
}
.poster-preview::before {
  content: '';
  display: block;
  padding-bottom: 133.3333%;
}
.poster-image,
.poster-wait {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.poster-image {
  -webkit-touch-callout: default;
  user-select: auto;
}
.poster-wait {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: #526b60;
  gap: 12px;
}
.poster-retry {
  color: #167450;
  padding: 8px 12px;
  background: #fff;
  border-radius: 8px;
}
.poster-controls {
  min-width: 0;
  flex: auto;
  font-size: 14px;
}
.poster-heading {
  justify-content: space-between;
  font-size: 15px;
  font-weight: 650;
  margin-bottom: 9px;
}
.poster-upload {
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  width: 100%;
  min-width: 0;
  height: 49px;
  border-radius: 9px;
  border: 1px dashed #9bb8a8;
  color: #116342;
  background: #f2f8f4;
  font-size: 12px;
}
.poster-upload.selected {
  border: 2px solid #14704d;
}
.poster-themes {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 7px;
  margin: 0 1px 10px;
}
.poster-theme {
  display: block;
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 49px;
  border-radius: 9px;
  background: #547267;
  color: #fff;
  font-size: 12px;
}
.poster-theme.selected {
  box-shadow:
    0 0 0 1px white,
    0 0 0 3px #14704d;
}
.poster-sample {
  display: block;
  width: 100%;
  height: 100%;
}
.poster-name {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
  text-align: left;
  background: linear-gradient(0deg, #071c1fe6, #06171a00);
  padding: 13px 0 2px 5px;
  font-weight: 600;
  text-shadow: 0 1px 3px #0009;
}
.poster-mark {
  position: absolute;
  right: 3px;
  top: 3px;
  width: 17px;
  height: 17px;
  border: 1px solid #fff;
  border-radius: 50%;
  background: #14704d;
}
.poster-mark::after {
  content: '';
  position: absolute;
  width: 4px;
  height: 8px;
  border: solid #fff;
  border-width: 0 2px 2px 0;
  left: 5px;
  top: 1px;
  transform: rotate(45deg);
}
.poster-crop {
  justify-content: space-between;
  margin: 8px 0;
  font-size: 13px;
}
.poster-modes {
  padding: 3px;
  border-radius: 10px;
  background: #eef3ef;
}
.poster-fit {
  min-height: 31px;
  padding: 0 10px;
  color: #52645c;
  border-radius: 7px;
}
.poster-fit.active {
  background: white;
  color: #126548;
  box-shadow: 0 1px 4px #19291219;
  font-weight: 600;
}
.poster-remove {
  color: #86503f;
  min-height: 36px;
  padding: 0 4px;
}
.poster-switch {
  padding: 4px;
  background: #edf3ef;
  border-radius: 13px;
  margin-bottom: 8px;
}
.poster-summary,
.poster-invite {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  border-radius: 10px;
  min-height: 36px;
  font-weight: 500;
  color: #51675f;
}
.poster-switch .active {
  background: white;
  color: #096244;
  font-weight: 700;
  box-shadow: 0 1px 5px #133a2820;
}
.poster-copy {
  margin-bottom: 14px;
}
.poster-toggle-intro,
.poster-toggle-location {
  color: #1c352d;
  font-weight: 600;
  gap: 8px;
  min-height: 38px;
}
.poster-reset {
  display: flex;
  align-items: center;
  min-height: 38px;
  padding: 0 2px 0 10px;
  color: #116948;
  font-size: 13px;
}
.poster-count,
.poster-caption {
  font-size: 12px;
  color: #63756c;
  font-weight: 400;
}
.poster-intro,
.poster-location {
  display: block;
  width: 100%;
  border: 1px solid #dbe5de;
  background: #fafbf9;
  border-radius: 10px;
  font-size: 14px;
  line-height: 21px;
  color: #1c352d;
}
.poster-intro {
  padding: 9px 12px;
  height: 66px;
}
.poster-location {
  padding: 0 12px;
  height: 40px;
}
.summary-track {
  flex: none;
  width: 32px;
  height: 19px;
  border-radius: 18px;
  background: #bfcac5;
  padding: 3px;
}
.summary-track.on {
  background: #167450;
}
.summary-thumb {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px #0d35282b;
}
.on .summary-thumb {
  transform: translateX(13px);
}
.poster-feedback,
.poster-local,
.poster-hint {
  font-size: 12px;
  color: #637569;
  line-height: 1.6;
}
.poster-local {
  color: #815a26;
}
.poster-actions {
  margin: 7px 0 4px;
  gap: 12px;
}
.poster-save,
.poster-share {
  flex: 1;
  font-size: 15px;
  padding: 0 6px;
  min-height: 44px;
}
.poster-feedback {
  text-align: center;
  min-height: 20px;
}
/* #ifdef H5 */
.poster-pane button:focus-visible,
.poster-intro:focus-within,
.poster-location:focus-within {
  outline: 2px solid #2a8c67;
  outline-offset: 1px;
}
@media screen and (min-width: 780px) {
  .poster-pane {
    display: grid;
    grid-template-columns: min(46%, 402px, max(188px, calc(75vh - 106px))) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 32px;
    padding-top: 6px;
    max-height: calc(100vh - 126px);
  }
  .poster-body {
    display: contents;
  }
  .poster-preview {
    grid-row: span 2;
    width: 100%;
    max-width: none;
    margin: 0;
  }
  .poster-controls {
    padding: 4px 6px;
    align-self: stretch;
    overflow-y: auto;
    font-size: 15px;
  }
  .poster-export {
    padding-top: 4px;
    border: 0;
  }
  .poster-heading {
    font-size: 16px;
  }
  .poster-upload,
  .poster-theme {
    height: 62px;
    cursor: pointer;
  }
  .poster-theme:hover .poster-sample {
    filter: brightness(1.08);
  }
  .poster-themes {
    margin-bottom: 14px;
    gap: 9px;
  }
  .poster-name {
    padding: 18px 0 5px 8px;
  }
  .poster-hint,
  .poster-caption,
  .poster-count {
    font-size: 13px;
  }
  .poster-intro {
    height: 66px;
  }
  .poster-actions {
    margin: 14px 0 7px;
  }
  .poster-save,
  .poster-share {
    border-radius: 11px;
  }
}
@media screen and (min-width: 780px) and (max-height: 719px) {
  .poster-upload,
  .poster-theme {
    height: 49px;
  }
  .poster-controls {
    scrollbar-width: thin;
  }
  .poster-actions {
    margin: 7px 0 4px;
  }
}
@media screen and (max-height: 500px) {
  .poster-feedback:empty {
    display: none;
  }
  .poster-actions {
    margin: 4px 0;
  }
  .poster-pane {
    column-gap: 22px;
  }
}
/* On a short visual viewport, let the sheet scroll as a whole. Keeping the
   export row fixed would take the space needed by the focused field. */
.poster-pane.poster-typing {
  flex-shrink: 0;
  max-height: none;
}
.poster-typing .poster-body,
.poster-typing .poster-controls {
  overflow: visible;
}
@media screen and (max-height: 330px) {
  .poster-pane {
    flex-shrink: 0;
    max-height: none;
  }
}
/* #endif */
</style>
