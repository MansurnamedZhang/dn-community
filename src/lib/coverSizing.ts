export interface CoverBox {
  width: number
  height: number
  dpr: number
}

// The server limits the long edge, while aspectFill scales both axes until the frame is covered.
export function coverPixels(box: CoverBox, ratio = 1) {
  const { width, height, dpr } = box
  if (!(width > 0 && height > 0)) return Infinity
  return Math.ceil(Math.max(width, height * ratio) * Math.max(1, 1 / ratio) * Math.max(1, dpr || 1))
}

export function coverSize(box: CoverBox, ratio?: number) {
  // A little scaling avoids a 960px download for a 360px-wide phone at 1x.
  return coverPixels(box, ratio) <= 360 * 1.1 ? 'thumb' : 'preview'
}
