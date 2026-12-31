<template>
  <view class="clip" @tap.stop>
    <video
      v-if="source"
      :id="player"
      class="player"
      :src="source"
      controls
      :show-fullscreen-btn="false"
      :enable-progress-gesture="true"
      object-fit="contain"
      :data-attempt="attempt"
      @error="failed"
    />
    <button
      v-else
      role="button"
      tabindex="0"
      class="play"
      :disabled="loading || covered"
      @keydown="press"
      @tap.stop="start"
    >
      <view class="circle"><view class="arrow" /></view>
      <text>{{ loading ? '视频加载中…' : error ? '加载失败，点击重试' : '播放短视频' }}</text>
    </button>
  </view>
</template>

<script setup lang="ts">
import { getCurrentInstance, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { onHide } from '@dcloudio/uni-app'
import { apiBase, chatSession, phase, refresh, state } from '@/lib/store'
import { claimPlayback, postVideoUrl, watchPlaybackPage } from '@/lib/postPlayback'
// #ifdef MP-WEIXIN
import { requestPostVideo } from '@/lib/postPlayback'
// #endif
// #ifdef H5
import { keyboardButton } from '@/lib/webLayout'
// #endif

const props = defineProps<{ entryId: string; path: string; covered?: boolean }>()
const vm = getCurrentInstance()!
const player = 'clip-' + vm.uid
const source = ref('')
const loading = ref(false)
const error = ref(false)
const attempt = ref(0)
let cancel: (() => void) | undefined
// #ifdef H5
const browserVideo = (): HTMLVideoElement | undefined => vm.proxy?.$el?.querySelector('video')
// #endif

function press(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

function stop() {
  attempt.value++
  if (source.value) {
    try {
      // #ifdef MP-WEIXIN
      uni.createVideoContext(player, vm.proxy).pause()
      // #endif
      // #ifdef H5
      const video = browserVideo()
      video?.pause()
      video?.removeAttribute('src')
      video?.load()
      // #endif
    } catch {
      // The native player may already have been detached.
    }
  }
  source.value = ''
  loading.value = false
  error.value = false
  cancel?.()
  cancel = undefined
}

function failed(event?: Event) {
  const id = (event?.currentTarget as HTMLElement | undefined)?.dataset?.attempt
  if (!cancel || (id != null && Number(id) !== attempt.value)) return
  stop()
  error.value = true
  void refresh(true)
}

async function start() {
  if (cancel || props.covered) return
  const pages = getCurrentPages()
  watchPlaybackPage(pages[pages.length - 1] || vm.root, (hide) => onHide(hide, vm))
  const { path, entryId } = props
  const session = chatSession()
  const id = ++attempt.value
  const current = () =>
    id === attempt.value &&
    session === chatSession() &&
    phase.value === 'ready' &&
    state.me.active &&
    !props.covered &&
    props.path === path &&
    props.entryId === entryId &&
    state.entries.some((item) => item.id === entryId && item.video === path && !item.hidden)
  const transfer: { current: () => boolean; abort?: () => void } = { current }
  const relinquish = claimPlayback(stop)
  const unwatch = watch(current, (valid) => {
    if (!valid) stop()
  })
  let release: (() => void) | undefined
  cancel = () => {
    unwatch()
    relinquish()
    transfer.abort?.()
    release?.()
  }
  loading.value = true
  error.value = false
  try {
    if (!current()) return failed()
    // #ifdef MP-WEIXIN
    const file = await requestPostVideo(path, apiBase, transfer)
    if (!current()) return file.release()
    release = file.release
    source.value = file.filePath
    // #endif
    // #ifdef H5
    source.value = postVideoUrl(path, apiBase)
    // #endif
    loading.value = false
    await nextTick()
    // #ifdef H5
    // Await the native promise so interrupted range requests cannot reject unhandled.
    if (current()) await browserVideo()?.play()
    // #endif
    // #ifdef MP-WEIXIN
    if (current()) uni.createVideoContext(player, vm.proxy).play()
    // #endif
  } catch (reason) {
    // #ifdef H5
    if (source.value && (reason as Error)?.name === 'NotAllowedError') return
    // #endif
    if (id === attempt.value) failed()
  }
}

onBeforeUnmount(stop)
</script>

<style scoped>
.clip {
  margin-top: 12px;
  border-radius: 14px;
  background: #132820;
  overflow: hidden;
  position: relative;
  padding-top: 56.25%;
}
.player,
.play {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
}
.play {
  background:
    radial-gradient(ellipse at 12% 124%, #448672 0, transparent 62%),
    radial-gradient(ellipse at 96% -35%, #356852 0, transparent 64%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 12px;
  color: white;
  font-size: 14px;
}
.circle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: #f3fff6;
  box-shadow: 0 0 0 6px rgba(243, 255, 246, 0.12);
}
.arrow {
  margin-left: 4px;
  border: 9px solid transparent;
  border-right: 0;
  border-left: 14px solid #146148;
}
</style>
