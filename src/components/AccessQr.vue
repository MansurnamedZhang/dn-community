<script setup lang="ts">
import { getCurrentInstance, onMounted, watch } from 'vue'
import { create } from 'qrcode/lib/core/qrcode.js'

const props = defineProps<{ value: string }>()
const instance = getCurrentInstance()!
let canvas: HTMLCanvasElement | undefined

function draw() {
  if (!canvas) return
  // Access URLs are ASCII. Explicit bytes also work on WeChat without TextEncoder.
  const data = Uint8Array.from(props.value, (c) => c.charCodeAt(0))
  const grid = data.length ? create([{ data, mode: 'byte' }], { errorCorrectionLevel: 'Q' }).modules : null
  const cells = (grid?.size ?? 0) + 8
  const step = grid ? Math.floor(1024 / cells) : 1
  const side = cells * step
  canvas.width = side
  canvas.height = side
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, side, side)
  if (!grid) return
  ctx.fillStyle = '#000'
  for (let y = 0; y < grid.size; y++) {
    for (let x = 0; x < grid.size; x++) {
      if (grid.data[y * grid.size + x]) ctx.fillRect((x + 4) * step, (y + 4) * step, step, step)
    }
  }
}

watch(() => props.value, draw, { flush: 'sync' })
onMounted(() => {
  // #ifdef H5
  canvas = document.createElement('canvas')
  canvas.className = 'access-qr-canvas'
  // uni-app scopes H5 styles to template nodes. The native canvas created here
  // has no scope attribute; keep its backing resolution separate from layout.
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated'
  instance.proxy!.$el.appendChild(canvas)
  draw()
  // #endif
  // #ifdef MP-WEIXIN
  uni
    .createSelectorQuery()
    .in(instance.proxy!)
    .select('.access-qr-canvas')
    .node((result) => {
      if (instance.isUnmounted || !result?.node) return
      canvas = result.node
      draw()
    })
    .exec()
  // #endif
})
</script>

<template>
  <view class="access-qr">
    <!-- #ifdef MP-WEIXIN -->
    <canvas class="access-qr-canvas" type="2d" />
    <!-- #endif -->
  </view>
</template>

<style>
.access-qr {
  position: relative;
  width: 100%;
  padding-bottom: 100%;
  background: #fff;
  break-inside: avoid;
}
.access-qr-canvas {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}
</style>
