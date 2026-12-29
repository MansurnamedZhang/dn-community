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
import { state } from '@/lib/store'
import { makePoster, summaryHint, type PosterTheme } from '@/lib/poster'
import { createPosterImage, type PosterImage } from '@/lib/posterExport'
import { gallery, illustration, type PosterArtwork, type PosterStyle } from '@/lib/posterArt'
import { pickPosterPhoto, type PosterPhoto, type PosterPicker } from '@/lib/posterPhoto'
import DnIcon from './Icon.vue'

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
const include = ref(false)
const offered = computed(() => makePoster(props.target, item.value, owner, url.value, theme.value, true))
const canInclude = computed(() => !!offered.value?.summary)
const content = computed(() =>
  include.value ? offered.value : makePoster(props.target, item.value, owner, url.value, theme.value, false),
)

// Consent follows exactly the visible summary, never an updated title, price or topic type.
watch(
  () => JSON.stringify([props.target.id, offered.value?.summary]),
  () => {
    include.value = false
  },
  { flush: 'sync' },
)

let saveLabel = '下载海报'
let saved = '已发起下载'
let saveFailed = '请长按海报保存，或在浏览器中打开后下载'
let saveTip = '也可长按海报保存图片'
// #ifdef H5
if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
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
watch(fingerprint, () => generate(), { flush: 'sync' })
onBeforeUnmount(() => {
  mounted = false
  picker?.cancel?.()
  picker?.closed()
  picker = undefined
  discard()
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
    <view class="poster-preview">
      <!-- #ifdef H5 -->
      <img
        v-if="image"
        :src="image.src"
        class="poster-image"
        alt="DN营里见分享海报，扫码登录或受邀加入杭州创营 OPC 社区后查看"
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
      <view class="row poster-heading">
        <text>海报配图</text>
        <button
          class="row poster-upload"
          role="button"
          tabindex="0"
          :aria-pressed="!!photo"
          :disabled="!!busy"
          @tap="upload"
        >
          <DnIcon name="image-plus" color="green" :size="34" />
          {{ busy === 'pick' ? '正在选图…' : photo ? '更换图片' : '上传图片' }}
        </button>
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
        <button class="poster-remove" tabindex="0" role="button" :disabled="!!busy" @tap="chooseStyle(style)">
          移除图片
        </button>
      </view>
      <button
        v-if="canInclude"
        class="row poster-summary"
        role="button"
        tabindex="0"
        :aria-pressed="include"
        :disabled="!!busy"
        @tap="include = !include"
      >
        <text>{{ summaryHint(target.kind) }}</text>
        <view class="summary-track" :class="{ on: include }"><view class="summary-thumb" /></view>
      </button>
      <view class="poster-hint">
        {{
          photo
            ? (include ? '配图和摘要' : '自选配图') + '会出现在海报上，原图仅在本机使用。'
            : include
              ? '图片上的信息对所有人可见，转发前请核对。'
              : '仅展示社区邀请，扫码登录或受邀加入后查看原文。'
        }}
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
  flex-shrink: 0;
  gap: 12px;
  padding-top: 6px;
  color: #16352b;
}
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
  width: min(88%, 321px, max(168px, calc(75vh - 351px)));
  flex: none;
  position: relative;
  margin: auto;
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
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px;
  border-radius: 18px;
  color: #116342;
  background: #e6f5ec;
  font-size: 14px;
}
.poster-themes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
  margin: 0 1px 10px;
}
.poster-theme {
  display: block;
  position: relative;
  overflow: hidden;
  width: 100%;
  height: 47px;
  border-radius: 9px;
  background: #547267;
  color: #fff;
  font-size: 13px;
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
  padding: 13px 0 3px 8px;
  font-weight: 600;
  text-shadow: 0 1px 3px #0009;
}
.poster-mark {
  position: absolute;
  right: 5px;
  top: 5px;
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
.poster-summary {
  justify-content: space-between;
  width: 100%;
  min-height: 38px;
  gap: 6px;
  text-align: left;
  font-size: 14px;
}
.summary-track {
  flex: none;
  width: 42px;
  border-radius: 18px;
  background: #c8d1cb;
  padding: 3px;
}
.summary-track.on {
  background: #167450;
}
.summary-thumb {
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 5px #0d35282b;
}
.on .summary-thumb {
  transform: translateX(17px);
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
  margin: 12px 0 5px;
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
.poster-upload:focus-visible,
.poster-fit:focus-visible,
.poster-remove:focus-visible,
.poster-theme:focus-visible,
.poster-summary:focus-visible,
.poster-save:focus-visible,
.poster-share:focus-visible,
.poster-retry:focus-visible {
  outline: 2px solid #2a8c67;
  outline-offset: 2px;
}
@media screen and (min-width: 780px) {
  .poster-pane {
    flex-direction: row;
    align-items: center;
    gap: 32px;
  }
  .poster-preview {
    max-width: 342px;
    width: min(342px, 48%, max(220px, calc(75vh - 130px)));
  }
  .poster-heading {
    font-size: 18px;
    margin-bottom: 14px;
  }
  .poster-controls {
    flex: 1;
  }
  .poster-themes {
    gap: 10px;
    margin-bottom: 17px;
  }
  .poster-theme {
    height: 78px;
    cursor: pointer;
  }
  .poster-theme:hover .poster-sample {
    filter: brightness(1.08);
  }
  .poster-name {
    padding: 18px 0 6px 10px;
  }
  .poster-theme,
  .poster-summary {
    min-height: 48px;
    font-size: 15px;
  }
  .poster-summary {
    border-top: 1px solid #e4ede7;
    padding: 13px 0 8px;
  }
  .poster-hint {
    font-size: 14px;
  }
  .poster-actions {
    margin: 28px 0 9px;
  }
  .poster-save,
  .poster-share {
    border-radius: 11px;
  }
}
/* #endif */
</style>
