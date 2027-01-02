import { Resvg } from '@resvg/resvg-js'

// Portrait CSS width, height and device pixel ratio. WebKit keeps these
// device dimensions in landscape, while the startup PNG itself must rotate.
export const iPhoneScreens = [
  [320, 568, 2],
  [375, 667, 2],
  [414, 736, 3],
  [360, 780, 3],
  [375, 812, 3],
  [390, 844, 3],
  [393, 852, 3],
  [402, 874, 3],
  [414, 896, 2],
  [414, 896, 3],
  [420, 912, 3],
  [428, 926, 3],
  [430, 932, 3],
  [440, 956, 3],
]

function startupPng(width, height, scale, logoSvg) {
  const size = 88 * scale
  const x = (width - size) / 2
  const y = (height - size) / 2
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#f6f7f4"/>
    <svg x="${x}" y="${y}" width="${size}" height="${size}">
      <defs><clipPath id="icon"><rect width="${size}" height="${size}" rx="${22 * scale}"/></clipPath></defs>
      <g clip-path="url(#icon)">${logoSvg}</g>
    </svg>
  </svg>`
  return new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng()
}

export function appleLaunchLinks(write, logoSvg, screens = iPhoneScreens) {
  const links = []
  for (const [width, height, scale] of screens) {
    const device = `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${scale})`
    for (const orientation of ['portrait', 'landscape']) {
      const w = (orientation === 'portrait' ? width : height) * scale
      const h = (orientation === 'portrait' ? height : width) * scale
      const file = `dn-start-${w}x${h}.png`
      write(file, startupPng(w, h, scale, logoSvg))
      const media = `screen and ${device} and (orientation: ${orientation})`
      links.push(`<link rel="apple-touch-startup-image" href="/${file}" media="${media}">`)
    }
  }
  return links.join('\n  ')
}
