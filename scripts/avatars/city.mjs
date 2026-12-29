// Original Hangzhou mascots on the same 96-unit canvas as the ten original portraits.
const ink = '#253534',
  milk = '#fff7da',
  blush = '#ff9080'
const path = (fill, d) => `<path fill="${fill}" d="${d}"/>`
const pen = (stroke, width, d) =>
  `<path fill="none" stroke="${stroke}" stroke-linecap="round" stroke-linejoin="round" stroke-width="${width}" d="${d}"/>`
const oval = (cx, cy, rx, ry, fill) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}"/>`
const circle = (cx, cy, r, fill) => oval(cx, cy, r, r, fill)
const box = (x, y, w, h, r, fill) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`
const art = (paper, ...layers) => box(0, 0, 96, 96, 0, paper) + layers.join('')
const star = (x, y, scale = 1, fill = milk) =>
  `<g transform="translate(${x} ${y}) scale(${scale})">${path(fill, 'M0-8Q1-1 7 0Q1 1 0 8Q-1 1-7 0Q-1-1 0-8')}</g>`
function face(x, y, { space = 10, color = ink, sleep = false, cheek = blush, wink = false } = {}) {
  return (
    [-1, 1]
      .map((side) => {
        const a = x + space * side
        return (
          (sleep || (wink && side === 1)
            ? pen(color, 2.2, `M${a - 3.1} ${y + 0.6}q3-4.1 6.2 0`)
            : oval(a, y, 2.15, 2.9, color)) + oval(a + side * 3.4, y + 5, 3.6, 2, cheek)
        )
      })
      .join('') + pen(color, 1.9, `M${x - 3.5} ${y + 5}q3.5 4.5 7 0`)
  )
}
function blossom(x, y, s, petal, center) {
  return `<g transform="translate(${x} ${y}) scale(${s})">${[0, 90, 180, 270].map((a) => `<ellipse rx="4" ry="5.3" cy="-4.7" fill="${petal}" transform="rotate(${a + 35})"/>`).join('')}${circle(0, 0, 2.7, center)}</g>`
}
export const city = [
  // New leaves and a glass of Longjing.
  art(
    '#f7e7af',
    oval(48, 80, 25, 4, '#e5bc68'),
    path('#217c55', 'M48 34Q44 9 70 9Q68 32 48 34'),
    path('#75ae35', 'M51 33Q29 36 24 15Q46 14 51 33'),
    pen('#c6e374', 1.9, 'M38 23L49 32L61 19'),
    path('#fffef1', 'M20 33H76L70 72Q69 82 48 82Q27 82 26 72Z'),
    oval(48, 33, 28, 7, '#fffef1'),
    path('#53a570', 'M23 38Q47 31 73 38L67 71Q66 79 48 79Q30 79 29 71Z'),
    path('#b7de83', 'M23 38H73L69 62Q51 78 28 65Z'),
    oval(48, 38, 25, 5.5, '#e0efa5'),
    path('#44935b', 'M38 38Q41 33 51 36Q46 41 38 38M58 41Q55 37 52 38Q53 42 58 41'),
    pen(milk, 2, 'M28 43L30 55M65 65l-1 4'),
    face(48, 54, { space: 9 }),
    star(81, 29, 0.76, '#fff'),
    star(16, 60, 0.7, '#fff'),
  ),
  // Osmanthus latte.
  art(
    '#b9e3d8',
    oval(49, 78, 31, 6, '#68b1a0'),
    oval(49, 76, 32, 5, milk),
    pen('#fffef0', 3, 'M34 22C28 16 39 15 34 9M46 21C52 15 41 14 49 7'),
    pen('#ab442e', 9, 'M69 38C94 33 87 63 66 62'),
    pen('#ff8b52', 3, 'M72 37C88 36 86 52 77 55'),
    path('#b34a32', 'M15 34H74V46Q74 76 45 77Q16 77 15 44Z'),
    path('#f67b49', 'M15 33H70V46Q69 70 44 72Q19 72 16 50Z'),
    oval(44.5, 34, 29.5, 10.5, '#fff5cf'),
    oval(44.5, 34, 25, 7.3, '#954529'),
    path(milk, 'M44 40Q28 34 32 31Q37 28 44 34Q51 28 57 31Q61 34 44 40'),
    pen('#ffaf79', 2.6, 'M22 48l1 6'),
    face(44, 54, { sleep: true, cheek: '#ffb185' }),
    blossom(67, 20, 0.88, '#ffbe24', '#fff6cc'),
    blossom(76, 12, 0.53, '#fff6ce', '#fba626'),
  ),
  // A freshly steamed xiaolongbao.
  art(
    '#ffcdc0',
    pen('#fff2e3', 2.7, 'M21 31C14 23 25 23 21 15M73 31C66 23 78 23 74 14'),
    oval(48, 66, 36, 10, '#9e582f'),
    path(
      '#ffd68c',
      'M16 57Q12 43 34 30Q42 26 38 19Q42 14 49 18Q56 12 61 18Q56 24 62 30C85 41 91 67 65 72Q25 80 16 57',
    ),
    path(
      '#fff5d9',
      'M15 53Q15 41 35 29Q42 26 38 19Q42 14 49 18Q56 12 61 18Q55 25 62 30Q76 39 77 52Q77 68 47 69Q16 69 15 53',
    ),
    pen('#eeb561', 2.6, 'M44 27Q37 30 33 38M49 29V36M54 27Q62 31 64 37'),
    face(48, 49, { space: 12 }),
    path('#d6893b', 'M12 65Q48 76 84 65V79Q48 97 12 79Z'),
    pen('#ffbf62', 5, 'M14 66Q48 77 82 66'),
    pen('#f6ab4d', 3, 'M16 76Q48 88 80 76'),
    box(43, 70, 10, 14, 2, '#b36934'),
    box(46, 70, 4, 14, 1, '#f6b559'),
  ),
  // A lotus-leaf cap in the pond.
  art(
    '#a6d9e8',
    path('#5bbdb8', 'M0 69Q19 64 48 68T96 66V96H0'),
    oval(46, 77, 36, 6, '#248c7b'),
    oval(46, 77, 25, 3, '#75ccac'),
    path('#ffe4ba', 'M19 61Q20 32 48 30Q78 33 77 64Q75 77 48 77Q18 77 19 61'),
    oval(47, 55, 27, 19.5, '#fffbe9'),
    face(46, 56, { wink: true, space: 11 }),
    path('#186d4e', 'M12 48Q12 41 28 36L47 25Q65 23 83 44Q80 56 53 45Q29 54 12 48'),
    path('#54ac68', 'M12 46Q21 26 45 22Q63 18 82 43Q59 40 51 43L44 36L43 44Q27 43 12 46'),
    pen('#9bd472', 1.7, 'M27 39L45 28L60 36M48 32L53 26'),
    path('#f07085', 'M60 32Q51 30 50 19Q64 20 65 30Q67 16 81 18Q77 33 60 32'),
    path('#ffa8ac', 'M64 31Q52 22 62 9Q74 19 64 31'),
    pen('#ebffe9', 1.7, 'M8 76H16M66 82H80M24 85H39'),
  ),
  // Leifeng pagoda at the golden hour.
  art(
    '#fcd89d',
    circle(68, 31, 17, '#ff9966'),
    path('#8caba0', 'M0 61Q22 34 53 59L96 40V96H0'),
    path('#427a71', 'M0 51Q24 61 50 72Q71 76 96 55V96H0'),
    pen('#63452b', 2.8, 'M48 11V24'),
    circle(48, 11, 3, '#cd6235'),
    box(31, 30, 34, 23, 3, '#e77944'),
    box(25, 48, 46, 34, 5, '#ffefbe'),
    path('#194b4b', 'M20 30Q33 32 48 18Q64 32 76 30L70 36H26Z'),
    path('#ca4534', 'M30 37H66V43H30ZM24 53H29V80H24ZM67 53H72V80H67Z'),
    path('#103f40', 'M12 46Q30 47 48 35Q68 47 84 46L77 54H19Z'),
    pen('#3e7770', 2.6, 'M25 49Q47 43 48 40Q51 44 71 49'),
    face(48, 62, { space: 10, sleep: true }),
    pen('#ffad64', 2, 'M18 53V59M78 53V59'),
    circle(18, 60, 2.5, '#f6713e'),
    circle(78, 60, 2.5, '#f6713e'),
    path('#194b4b', 'M7 75Q22 78 37 74H61Q74 78 89 75L87 84H9Z'),
    path('#236257', 'M0 80Q26 75 51 84T96 79V96H0'),
  ),
  // A little duck in a wooden boat.
  art(
    '#c6e4e7',
    circle(27, 29, 12, milk),
    path('#7cb6ab', 'M0 49L15 35L40 50L64 32L96 51V96H0'),
    path('#4da8a7', 'M0 53H96V96H0'),
    path('#1e575e', 'M32 65V50Q32 27 55 27H62Q82 27 82 51V65Z'),
    path('#347881', 'M52 27H62Q82 27 82 51V64H66V49Q65 29 52 27'),
    pen('#e4ae61', 2, 'M57 27Q76 30 75 54V64M32 58V47Q34 28 50 28Q65 28 66 49V62'),
    circle(39, 48, 16.8, '#fff9e1'),
    oval(39, 61, 21, 9, '#fff9e1'),
    path('#68ac6a', 'M41 32Q28 29 29 20Q37 20 41 32Q43 21 51 22Q51 31 41 32'),
    oval(32, 46, 1.9, 2.6, ink),
    oval(45, 46, 1.9, 2.6, ink),
    oval(38, 52, 6, 3.4, '#fb962e'),
    oval(27, 51, 3, 1.9, '#ffad92'),
    oval(50, 51, 3, 1.9, '#ffad92'),
    path('#913e26', 'M8 57Q43 65 88 58Q82 76 72 77H26Q14 72 8 57'),
    pen('#f7b054', 4, 'M10 59Q45 65 86 60'),
    pen('#ffdaa0', 2, 'M22 68Q46 72 78 68'),
    pen('#b9f5da', 2, 'M9 75H20M32 82H54M65 78H83M27 87H35'),
  ),
  // The moon over a little West Lake cloud.
  art(
    '#3f5789',
    star(70, 23, 1.1),
    star(21, 16, 0.57),
    circle(83, 47, 1.7, '#f9e8be'),
    star(52, 39, 0.57),
    path('#ffb638', 'M52 12A34 34 0 1 0 81 60Q40 61 52 12'),
    path('#ffe184', 'M52 12Q19 14 15 47Q15 77 49 77Q66 77 81 60Q32 56 52 12'),
    face(31, 43, { space: 7, sleep: true }),
    path('#a3cbef', 'M40 80Q32 72 42 64Q47 51 60 59Q78 53 79 65Q91 71 83 80Z'),
    path('#f5f4ff', 'M40 76Q32 68 42 62Q43 50 56 53Q65 40 76 55Q88 56 86 69Q86 77 78 77Z'),
    face(63, 62, { space: 7 }),
    star(23, 75, 0.71),
    star(50, 86, 0.4),
  ),
  // A vintage, sprouting monitor.
  art(
    '#d2eab4',
    pen('#28634c', 3.3, 'M48 27Q50 19 44 13'),
    path('#318d56', 'M48 18Q35 19 32 8Q46 7 48 18M49 19Q50 8 65 10Q61 22 49 19'),
    box(18, 25, 60, 52, 9, '#ad9471'),
    box(16, 21, 60, 54, 9, milk),
    box(22, 27, 47, 34, 6, '#33665d'),
    box(24, 30, 43, 29, 4, '#193e3e'),
    path('#2b5150', 'M24 34Q24 30 28 30H49L24 48Z'),
    box(32, 38, 5, 8, 1, '#bcf886'),
    box(54, 38, 5, 8, 1, '#bcf886'),
    path('#a9eb82', 'M39 48H42V51H49V48H52V52H49V54H42V52H39Z'),
    circle(28, 68, 2.5, '#ef7951'),
    box(50, 66, 17, 3, 1.5, '#916948'),
    path('#d89d60', 'M20 75H75L82 85H13Z'),
    path('#fff1c6', 'M21 75H73L81 82H15Z'),
    pen('#bb895a', 2, 'M25 78h6m4 0h6m4 0h6m4 0h4'),
    star(83, 21, 0.77, '#fffdf2'),
  ),
  // Lakeside camera.
  art(
    '#d6d4f3',
    pen('#9e5270', 4.8, 'M14 51Q2 46 14 25L41 14Q51 11 65 17'),
    box(19, 24, 15, 9, 3, '#284553'),
    box(37, 21, 25, 14, 4, '#2d6671'),
    box(11, 30, 74, 47, 10, '#1d4350'),
    box(11, 28, 74, 44, 9, '#4e9398'),
    path('#f9d99b', 'M11 41V36Q11 28 19 28H77Q85 28 85 36V41Z'),
    box(12, 44, 72, 6, 1, '#ff8359'),
    circle(22, 35, 3.7, '#db5a36'),
    box(64, 32, 13, 6, 1.8, '#fffdeb'),
    circle(47, 54, 23.6, '#1d4350'),
    circle(47, 54, 20.5, milk),
    circle(47, 54, 17.3, '#294760'),
    face(47, 53, { space: 7, cheek: '#ffb19e', color: '#f1fff4', wink: true }),
    pen('#70adbc', 2.3, 'M35 48Q38 43 43 42'),
    star(73, 23, 1.32, '#fff9da'),
    star(84, 34, 0.53, '#fff'),
  ),
  // Little osmanthus.
  art(
    '#badfd2',
    path('#258264', 'M12 93L34 71L59 72L88 96Z'),
    path('#277655', 'M44 76Q17 84 10 58Q36 53 44 76M52 75Q62 49 88 56Q77 81 52 75'),
    pen('#94c77b', 2, 'M24 65L47 77L74 63'),
    [0, 1, 2, 3, 4, 5]
      .map(
        (i) =>
          '<ellipse fill="' +
          (i % 2 ? '#ffb833' : '#ffc844') +
          '" cx="48" cy="25" rx="15" ry="18" transform="rotate(' +
          i * 60 +
          ' 48 44)"/>',
      )
      .join(''),
    circle(48, 44, 22, '#ffe286'),
    circle(48, 43, 20.6, '#fff3bc'),
    face(48, 42, { space: 9, wink: true }),
    blossom(76, 20, 0.72, '#fff9ce', '#ffab2b'),
    blossom(16, 32, 0.55, '#fffbe7', '#ffb127'),
    star(57, 83, 0.6),
    star(31, 79, 0.42),
  ),
]
