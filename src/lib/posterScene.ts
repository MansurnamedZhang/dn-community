import type { PosterTheme } from './poster'

const colors = {
  lake: {
    sky: ['#d5eee4', '#edf6df', '#fff1c4'],
    sun: ['#ffdf88', '#ffa773'],
    hills: ['#bedbca', '#8fc5b8', '#59a69b', '#287d77'],
    water: ['#d7e8c7', '#84cec0', '#378e90'],
    stone: '#a0c4ad',
    ink: '#104c50',
    leaf: '#217266',
    wood: '#a06441',
    light: '#fff4cd',
  },
  sunset: {
    sky: ['#ffe1c5', '#fff0d5', '#ffab80'],
    sun: ['#ffae45', '#f55e3d'],
    hills: ['#eaad88', '#ca806c', '#8a7062', '#51594b'],
    water: ['#ffce96', '#ee916d', '#9f5859'],
    stone: '#dc9d75',
    ink: '#373e40',
    leaf: '#464e41',
    wood: '#ad5636',
    light: '#ffebac',
  },
  night: {
    sky: ['#12274b', '#284979', '#ae90ac'],
    sun: ['#fffceb', '#ffe4a7'],
    hills: ['#777ea7', '#4a6797', '#294d79', '#153459'],
    water: ['#718bb3', '#325f89', '#112d54'],
    stone: '#546e96',
    ink: '#0b1d39',
    leaf: '#143258',
    wood: '#a56352',
    light: '#ffd791',
  },
}

// Coordinates are in the poster's 1080-wide design space, independent of device pixel ratio.
export function drawHangzhou(ctx: CanvasRenderingContext2D, theme: PosterTheme): void {
  const p = colors[theme]
  const night = theme === 'night'
  const [far, middle, near, shore] = p.hills
  const horizon = 772
  const tau = 2 * Math.PI
  // Keep the stars, treetops and wavelets fixed between preview and export.
  let seed = 917
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  function gradient(top: number, bottom: number, stops: string[], mid = 0.5) {
    const g = ctx.createLinearGradient(0, top, 0, bottom)
    stops.forEach((color, i) =>
      g.addColorStop(i === 1 && stops.length === 3 ? mid : i / (stops.length - 1), color),
    )
    return g
  }
  function start(x: number, y: number) {
    ctx.beginPath()
    ctx.moveTo(x, y)
  }
  function paint(color: string | CanvasGradient, alpha = 1) {
    ctx.fillStyle = color
    ctx.globalAlpha = alpha
    ctx.fill()
    ctx.globalAlpha = 1
  }
  function stroke(color: string, width: number, alpha = 1) {
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.globalAlpha = alpha
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  function mark(x: number, y: number, w: number, h: number, color: string, alpha = 1) {
    start(x - w, y)
    ctx.quadraticCurveTo(x, y - h, x + w, y)
    ctx.quadraticCurveTo(x, y + h, x - w, y)
    paint(color, alpha)
  }
  function sky() {
    ctx.fillStyle = gradient(0, horizon, p.sky, 0.62)
    ctx.fillRect(0, 0, 1080, horizon)
    if (night) {
      for (let i = 0; i < 46; i++) {
        const x = 774 + random() * 306
        const y = 164 + random() * 408
        ctx.beginPath()
        ctx.arc(x, y, 0.7 + random() * 1.8, 0, tau)
        paint('#fffce7', 0.3 + random() * 0.6)
      }
    }
    const r = night ? 76 : 99
    for (const size of [r + 42, r + 20, r]) {
      ctx.beginPath()
      ctx.arc(882, 431, size, 0, tau)
      if (size === r) paint(gradient(431 - r, 431 + r, p.sun))
      else paint(p.sun[0], night ? 0.06 : 0.15)
    }
    mark(1010, 471, 172, 8, p.sky[1], 0.55)
    mark(978, 482, 84, 3, p.sky[1], 0.7)
    mark(826, 504, 109, 5, p.sky[1], 0.48)
    for (const [x, y, s] of [
      [598, 579, 0.75],
      [661, 557, 1],
      [691, 586, 0.55],
    ]) {
      start(x - 27 * s, y - 11 * s)
      ctx.quadraticCurveTo(x - 9 * s, y - 11 * s, x, y)
      ctx.quadraticCurveTo(x + 7 * s, y - 17 * s, x + 26 * s, y - 18 * s)
      ctx.quadraticCurveTo(x + 8 * s, y - 12 * s, x, y + 6 * s)
      ctx.quadraticCurveTo(x - 11 * s, y - 7 * s, x - 27 * s, y - 11 * s)
      paint(night ? p.light : p.ink, 0.78)
    }
  }

  function hills() {
    start(0, 574)
    ctx.bezierCurveTo(73, 588, 152, 657, 236, 619)
    ctx.bezierCurveTo(283, 599, 288, 612, 341, 591)
    ctx.bezierCurveTo(390, 566, 402, 612, 467, 614)
    ctx.bezierCurveTo(532, 614, 541, 672, 636, 644)
    ctx.bezierCurveTo(714, 621, 712, 600, 780, 609)
    ctx.bezierCurveTo(908, 616, 954, 519, 1080, 550)
    ctx.lineTo(1080, horizon)
    ctx.lineTo(0, horizon)
    paint(gradient(573, 738, [far, p.sky[2]]))

    start(0, 656)
    ctx.bezierCurveTo(185, 703, 231, 618, 308, 642)
    ctx.bezierCurveTo(363, 652, 400, 719, 518, 680)
    ctx.bezierCurveTo(584, 657, 633, 708, 729, 651)
    ctx.bezierCurveTo(766, 633, 803, 652, 858, 620)
    ctx.bezierCurveTo(934, 572, 968, 625, 1080, 554)
    ctx.lineTo(1080, horizon)
    ctx.lineTo(0, horizon)
    paint(gradient(614, 761, [middle, far]))

    start(0, 592)
    ctx.bezierCurveTo(54, 593, 147, 676, 220, 679)
    ctx.bezierCurveTo(340, 684, 333, 723, 474, 729)
    ctx.bezierCurveTo(563, 733, 591, 708, 672, 699)
    ctx.bezierCurveTo(828, 684, 926, 657, 1080, 600)
    ctx.lineTo(1080, horizon)
    ctx.lineTo(0, horizon)
    paint(gradient(646, horizon, [near, middle]))
    mark(421, 709, 184, 6, p.sky[2], 0.27)
    mark(523, 716, 94, 3, p.sky[2], 0.42)
  }

  function pagoda() {
    ctx.save()
    ctx.translate(810, 578)
    start(-2, -13)
    ctx.lineTo(0, -61)
    ctx.lineTo(2, -13)
    paint(p.ink)
    for (let i = 0; i < 5; i++) mark(0, -23 - 5 * i, 7 - i, 4, p.ink)
    // Five storeys, each with a faceted roof, deep eaves and a projecting balcony.
    for (let level = 4; level >= 0; level--) {
      const w = 47 + level * 6
      const y = level * 29
      const peak = level ? y - 12 : -24
      ctx.fillStyle = p.wood
      ctx.fillRect(-0.64 * w, y + 2, 1.28 * w, 27)
      ctx.fillStyle = p.ink
      ctx.fillRect(-0.64 * w, y + 2, 0.37 * w, 27)
      for (let j = -3; j <= 3; j++) {
        ctx.fillStyle = night || j > 1 ? p.light : p.stone
        ctx.fillRect((j * 0.177 - 0.044) * w, y + 10, 0.088 * w, 9)
      }
      ctx.fillStyle = p.ink
      ctx.fillRect(-0.75 * w, y + 20, 1.5 * w, 3)
      ctx.fillRect(-0.75 * w, y + 15, 1.5 * w, 1.5)
      for (let j = -4; j <= 4; j++) ctx.fillRect(j * 0.18 * w - 1, y + 15, 2, 6)
      start(-w, y - 8)
      ctx.bezierCurveTo(-w * 0.85, y + 2, -w * 0.41, y - 6, 0, peak)
      ctx.bezierCurveTo(w * 0.41, y - 6, w * 0.85, y + 2, w, y - 8)
      ctx.quadraticCurveTo(w * 0.95, y + 5, w * 0.32, y + 7)
      ctx.lineTo(-w * 0.32, y + 7)
      ctx.quadraticCurveTo(-w * 0.95, y + 5, -w, y - 8)
      paint(p.ink)
      start(0, peak)
      ctx.quadraticCurveTo(w * 0.58, y, w, y - 8)
      ctx.quadraticCurveTo(w * 0.82, y + 1, w * 0.33, y + 1)
      paint(night ? p.light : shore, night ? 0.52 : 0.92)
      start(-w, y - 8)
      ctx.quadraticCurveTo(-w * 0.85, y + 5, -w * 0.31, y + 4)
      ctx.lineTo(w * 0.31, y + 4)
      ctx.quadraticCurveTo(w * 0.85, y + 5, w, y - 8)
      stroke(p.light, night ? 2 : 1, night ? 1 : 0.69)
    }
    ctx.restore()
  }

  function bank() {
    start(500, horizon)
    ctx.bezierCurveTo(642, 760, 697, 691, 817, 704)
    ctx.bezierCurveTo(956, 717, 987, 652, 1080, 658)
    ctx.lineTo(1080, 793)
    ctx.quadraticCurveTo(708, 784, 500, horizon)
    paint(shore)
    for (let i = 0; i < 75; i++) {
      const x = 572 + 7 * i
      const y = 777 - 0.135 * (x - 572) + 7 * Math.sin(i * 0.16)
      const r = 4 + random() * 14
      ctx.beginPath()
      ctx.arc(x, y - r, r, 0, tau)
      paint(i % 4 === 0 ? shore : p.leaf)
      ctx.fillStyle = p.leaf
      ctx.fillRect(x - r * 0.7, y - r, 1.4 * r, 778 - y + r)
    }
    start(0, 688)
    ctx.bezierCurveTo(184, 714, 170, 751, 398, 762)
    ctx.lineTo(506, horizon)
    ctx.lineTo(0, horizon)
    paint(shore)
    mark(836, 780, 280, 10, p.ink, 0.78)
    if (night) {
      for (let i = 0; i < 34; i++) {
        const x = 605 + random() * 472
        const y = 765 + random() * 8
        mark(x, y, 3, 4, p.light)
        mark(x, 791 + random() * 25, 9, 2, p.light, 0.5)
      }
    }
  }

  function water() {
    ctx.fillStyle = gradient(horizon, 1090, p.water)
    ctx.fillRect(0, horizon, 1080, 1090 - horizon)
    for (let i = 0; i < 99; i++) {
      const y = horizon + random() * 318
      mark(random() * 1080, y, 16 + random() * 96, 1 + random() * 4, i % 3 ? p.light : p.ink, 0.19)
    }
    // The banks and the tower break into shorter horizontal strokes in the reflection.
    for (let i = 0; i < 40; i++) {
      const x = 812 + random() * 58 - 29
      mark(x, 787 + i * 3.7, 9 + random() * (59 - i), 4, night && i % 3 === 0 ? p.light : shore, 0.35)
    }
    for (let i = 0; i < 73; i++) {
      const x = 892 + (random() - 0.5) * (71 + i * 2)
      mark(x, 789 + i * 4, 5 + random() * 45, 2 + random() * 5, p.light, 0.34 + random() * 0.62)
    }
  }

  function bridge() {
    function arch() {
      start(0, 797)
      ctx.bezierCurveTo(159, 785, 212, 713, 385, 785)
      ctx.quadraticCurveTo(433, 805, 520, 808)
      ctx.lineTo(520, 822)
      ctx.lineTo(362, 822)
      ctx.bezierCurveTo(339, 756, 217, 756, 194, 822)
      ctx.lineTo(0, 822)
    }
    ctx.save()
    ctx.translate(0, 1644)
    ctx.scale(1, -1)
    arch()
    paint(p.ink, 0.24)
    ctx.restore()
    arch()
    paint(p.ink)
    start(0, 797)
    ctx.bezierCurveTo(159, 785, 212, 713, 385, 785)
    ctx.quadraticCurveTo(433, 805, 520, 808)
    ctx.lineTo(520, 818)
    ctx.lineTo(369, 818)
    ctx.bezierCurveTo(334, 747, 222, 747, 187, 818)
    ctx.lineTo(0, 818)
    paint(p.stone)
    for (const offset of [0, 11]) {
      start(0, 797 - offset)
      ctx.bezierCurveTo(159, 785 - offset, 212, 713 - offset, 385, 785 - offset)
      ctx.quadraticCurveTo(433, 805 - offset, 520, 808 - offset)
      stroke(offset ? p.ink : p.light, 2.5)
    }
    // Sample the two deck curves so the upright posts follow the arch.
    for (let i = 0; i < 24; i++) {
      const t = i / 24
      const u = 1 - t
      const x = 3 * u * u * t * 159 + 3 * u * t * t * 212 + t * t * t * 385
      const y = u * u * u * 797 + 3 * u * u * t * 785 + 3 * u * t * t * 713 + t * t * t * 785
      ctx.fillStyle = p.ink
      ctx.fillRect(x - 1.5, y - 15, 3, 15)
    }
    for (let i = 0; i <= 7; i++) {
      const t = i / 7
      const u = 1 - t
      const x = u * u * 385 + 2 * u * t * 433 + t * t * 520
      const y = u * u * 785 + 2 * u * t * 805 + t * t * 808
      ctx.fillRect(x - 1.5, y - 15, 3, 15)
    }
    mark(465, 820, 97, 10, p.ink)
    mark(285, 835, 124, 3, p.light, 0.63)
    mark(193, 844, 79, 3, p.water[1])
  }

  function boat() {
    ctx.save()
    ctx.translate(549, 958)
    mark(-139, 4, 141, 4, p.light, 0.66)
    mark(-87, 12, 108, 3, p.light, 0.5)
    mark(0, 11, 96, 13, p.ink, 0.27)
    mark(21, 23, 49, 7, p.ink, 0.18)
    start(-115, -20)
    ctx.quadraticCurveTo(-30, -9, 109, -20)
    ctx.lineTo(126, -27)
    ctx.quadraticCurveTo(109, -4, 83, 0)
    ctx.lineTo(-82, 0)
    ctx.quadraticCurveTo(-105, -5, -115, -20)
    paint(p.ink)
    start(-108, -16)
    ctx.quadraticCurveTo(-43, -5, 110, -16)
    stroke(p.wood, 4)
    ctx.fillStyle = p.ink
    ctx.fillRect(-27, -51, 106, 38)
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i === 3 ? p.wood : p.light
      ctx.fillRect(-21 + i * 25, -45, 19, 24)
    }
    start(-39, -45)
    ctx.quadraticCurveTo(-36, -62, -20, -63)
    ctx.lineTo(64, -63)
    ctx.quadraticCurveTo(82, -62, 89, -45)
    paint(p.ink)
    start(-39, -45)
    ctx.quadraticCurveTo(-36, -62, -20, -63)
    ctx.lineTo(54, -63)
    ctx.quadraticCurveTo(43, -59, 42, -45)
    paint(p.wood)
    for (let i = 0; i < 4; i++) {
      start(-23 + i * 21, -63)
      ctx.quadraticCurveTo(-35 + i * 21, -58, -36 + i * 21, -45)
      stroke(p.light, 1.5, 0.65)
    }
    // Stern scull and the boatman's bamboo hat.
    start(-43, -55)
    ctx.lineTo(-150, 9)
    stroke(p.ink, 3)
    start(-80, -15)
    ctx.lineTo(-74, -33)
    ctx.lineTo(-66, -31)
    ctx.lineTo(-62, -15)
    stroke(p.ink, 6)
    start(-80, -28)
    ctx.quadraticCurveTo(-79, -52, -69, -52)
    ctx.quadraticCurveTo(-63, -52, -62, -28)
    paint(p.ink)
    start(-69, -47)
    ctx.lineTo(-61, -41)
    ctx.lineTo(-53, -48)
    stroke(p.ink, 4)
    ctx.beginPath()
    ctx.arc(-69, -56, 6, 0, tau)
    paint(p.ink)
    start(-82, -58)
    ctx.lineTo(-69, -67)
    ctx.lineTo(-56, -58)
    paint(p.light)
    ctx.restore()
  }

  function willow() {
    start(-15, 536)
    ctx.quadraticCurveTo(43, 583, 192, 568)
    ctx.quadraticCurveTo(39, 595, -15, 562)
    paint(p.ink)
    for (let i = 0; i < 11; i++) {
      const v = 0.12 + i * 0.086
      const x = -15 * (1 - v) ** 2 + 2 * (1 - v) * v * 43 + v * v * 192
      const y = 536 * (1 - v) ** 2 + 2 * (1 - v) * v * 583 + v * v * 568
      const length = 231 - i * 15 + 57 * random()
      const color = i % 3 ? p.leaf : p.ink
      const sway = 12 + random() * 19
      const branchX = (t: number) => x + sway * Math.sin(t * 3.6) + 15 * t
      start(x, y)
      for (let j = 1; j <= 15; j++) {
        const t = j / 15
        ctx.lineTo(branchX(t), y + length * t)
      }
      stroke(color, 1.8)
      ctx.beginPath()
      for (let j = 1; j <= 14; j++) {
        const t = j / 15
        const a = branchX(t)
        const b = y + length * t
        const d = (j % 2 ? -1 : 1) * (9 + random() * 8)
        ctx.moveTo(a, b)
        ctx.quadraticCurveTo(a + d, b + 9, a + d * 0.9, b + 33)
        ctx.quadraticCurveTo(a + d * 0.25, b + 16, a, b)
      }
      paint(color)
    }
  }

  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, 1080, 1090)
  ctx.clip()
  sky()
  hills()
  water()
  pagoda()
  bank()
  bridge()
  boat()
  willow()
  ctx.restore()
}
