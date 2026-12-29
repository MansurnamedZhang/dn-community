// Editable vector originals, rasterized once for identical rendering on WeChat and H5.
import fs from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { avatarGroups } from '../src/lib/avatars.ts'
import { people } from './avatars/people.mjs'
import { animals } from './avatars/animals.mjs'
import { city } from './avatars/city.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const asset = (name, source, width) => {
  const out = path.join(root, 'src/static', name + '.png')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, new Resvg(source, { fitTo: { mode: 'width', value: width } }).render().asPng())
}
function art(name, w, h, s, width = w) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '" viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '">' +
    s +
    '</svg>'
  asset('art/' + name, svg, width)
  if (w === 1080)
    asset(
      'art/' + name + '-thumb',
      svg.replace('width="1080"', 'width="420"').replace('0 0 1080 420', '590 0 420 420'),
      328,
    )
}
const colors = {
  ink: '#172923',
  muted: '#78837d',
  green: '#167450',
  white: '#ffffff',
  red: '#d3454d',
  amber: '#925312',
}
const sets = {
  ink: 'house messages-square calendar-days plus bell user-round search arrow-up-right arrow-right chevron-right x check calendar-range message-circle square-pen menu megaphone sliders-horizontal',
  muted:
    'heart message-circle messages-square chevron-right log-out bell calendar-days house user-round map-pin users clock-3 search x chevron-down calendar-range ellipsis check share-2 trash-2',
  green:
    'house calendar-days map-pin users image-plus message-circle bell user-round search calendar-range chevron-right arrow-right plus arrow-up-right check-check copy pencil shield-check megaphone hash circle-check messages-square x clock-3 share-2 link shuffle eye',
  amber: 'eye-off',
  white:
    'check plus x users calendar-days clock-3 map-pin chevron-right arrow-up-right arrow-right search heart message-circle share-2',
  red: 'heart',
}
for (const [c, names] of Object.entries(sets)) {
  for (const name of names.split(' ')) {
    let icon = fs.readFileSync(path.join(root, 'node_modules/lucide-static/icons', name + '.svg'), 'utf8')
    icon = icon.replaceAll('currentColor', colors[c]).replace('stroke-width="2"', 'stroke-width="1.9"')
    if (c === 'red') icon = icon.replace('fill="none"', 'fill="' + colors.red + '"')
    asset('icons/' + name + '-' + c, icon, 72)
  }
}
fs.copyFileSync(path.join(root, 'node_modules/lucide-static/LICENSE'), path.join(root, 'docs/LUCIDE-LICENSE'))
art(
  'mark',
  90,
  90,
  `
  <rect width="90" height="90" rx="25" fill="#14553e"/>
  <path d="M15 64V26H31Q53 26 53 45T31 64Z" fill="#d8f88f"/>
  <path d="M27 36V54H31Q41 54 41 45T31 36Z" fill="#14553e"/>
  <path d="M44 64V26H54L65 46V26H76V64H66L55 44V64Z" fill="#f8ffea"/>
  <path d="M44 54L47 57L44 60Z" fill="#d8f88f"/>`,
  180,
)

const paint = [
  '#cbe6dc',
  '#fbdca9',
  '#d6e6ff',
  '#f8cebd',
  '#e5dafa',
  '#f6dd97',
  '#e6eebd',
  '#f4d5de',
  '#cddcdf',
  '#d3dfbd',
]
const shirts = [
  '#1a6c55',
  '#ce6339',
  '#4273b8',
  '#fff0b0',
  '#5c539f',
  '#e06943',
  '#954539',
  '#a14b7a',
  '#285a63',
  '#5c7735',
]
for (let i = 0; i < 10; i++) {
  const hair = ['#49342e', '#283e3f', '#272b3a', '#4d3330', '#90462b'][i % 5]
  const skin = ['#ffcf9d', '#e5a879', '#ffdbb4', '#ffc297'][i % 4]
  const long = [0, 3, 4, 7].includes(i)
  const glasses = [1, 2, 7, 8].includes(i)
  art(
    'avatar-' + (i + 1),
    96,
    96,
    `
    <rect width="96" height="96" fill="${paint[i]}"/>
    <path d="${long ? 'M19 78Q15 38 26 25C35 10 67 11 73 35L79 78Z' : 'M26 52Q15 14 48 15Q84 14 70 54Z'}" fill="${hair}"/>
    <path d="M11 99Q16 74 40 72H56Q81 76 86 99" fill="${shirts[i]}"/>
    <path d="M41 59V74Q48 82 55 74V59Z" fill="${skin}"/>
    <g fill="${skin}"><circle cx="26" cy="49" r="6"/><circle cx="70" cy="49" r="6"/><rect x="26" y="21" width="44" height="47" rx="21"/></g>
    <path d="${long ? 'M25 48C27 25 29 14 48 15C66 15 73 28 71 46Q60 43 54 28Q44 40 25 41Z' : 'M24 45Q14 28 32 22L30 15Q43 19 57 13Q79 14 72 43L63 31L58 35L57 30Q46 37 30 36Z'}" fill="${hair}"/>
    <g fill="#272d2b"><ellipse cx="39" cy="47" rx="2" ry="2.7"/><ellipse cx="57" cy="47" rx="2" ry="2.7"/></g>
    <g fill="none" stroke="#432e2b" stroke-width="1.65" stroke-linecap="round">
    <path d="M44 57Q48 61 53 56"/>
    ${glasses ? '<circle cx="38.5" cy="47" r="7.6"/><circle cx="57.5" cy="47" r="7.6"/><path d="M46 46H50"/>' : ''}</g>
    ${[5, 9].includes(i) ? '<path d="M23 32A24 21 0 0 1 71 32L81 36H23Z" fill="' + shirts[i] + '"/>' : ''}
    ${i === 1 ? '<path d="M13 97L37 76L49 89L60 76L80 97Z" fill="#fff7e9"/>' : ''}
    <path d="M24 90L24 96M72 89L72 96" stroke="#162b30" stroke-width="2" opacity=".23"/>
  `,
    144,
  )
}
// Keep the original ten portraits byte-identical. Each new set uses the same
// 96-unit drawing surface and its own stable ID range from the shared catalog.
for (const [key, drawings] of Object.entries({ people, animals, city })) {
  const group = avatarGroups.find((item) => item.key === key)
  if (!group || drawings.length !== group.names.length) throw new Error('头像清单与图片数量不一致 ' + key)
  for (const [index, drawing] of drawings.entries()) {
    const source = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 96 96">${drawing}</svg>`
    const png = new Resvg(source).render().asPng()
    // Index the flat colours to keep the WeChat package small without shrinking the portraits.
    const output = await sharp(png)
      .png({ palette: true, dither: 0, effort: 7, compressionLevel: 9 })
      .toBuffer()
    fs.writeFileSync(path.join(root, 'src/static/art', 'avatar-' + (group.first + index) + '.png'), output)
  }
}
const defs = `<defs>
  <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#fac678"/><stop offset=".65" stop-color="#ffdfa3"/><stop offset="1" stop-color="#fff1c5"/></linearGradient>
  <linearGradient id="water" x2="0" y2="1"><stop stop-color="#97cfb0"/><stop offset="1" stop-color="#438f84"/></linearGradient>
  <linearGradient id="night" x2=".9" y2=".65"><stop stop-color="#193b4e"/><stop offset="1" stop-color="#718eae"/></linearGradient>
  <linearGradient id="coffee" x2="1" y2=".2"><stop stop-color="#926348"/><stop offset="1" stop-color="#ffdb9a"/></linearGradient>
</defs>`
const wheel = (x) =>
  `<circle cx="${x}" cy="0" r="32" stroke="#112f2c" stroke-width="5" fill="none"/>${Array.from({ length: 8 }, (_, i) => '<path d="M' + x + ' 0v31" stroke="#132c30" transform="rotate(' + i * 45 + ' ' + x + ' 0)" opacity=".75"/>').join('')}`
const bike = `<g transform="translate(749 325) scale(1.24)">
  ${wheel(0)}${wheel(97)}
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
  <path d="M0 0L25 -43L43 -3L0 0L25 -43H83L43 -3M97 0L79 -57H87M12 -49H29" stroke="#15332f" stroke-width="5"/>
  <path d="M7 -4L25 -38L44 -5L78 -40H31" stroke="#ffb44a" stroke-width="3.4"/>
  <path d="M18 -56L54 -35L45 -3" stroke="#1e4340" stroke-width="12"/>
  <path d="M18 -54L37 -30L18 -6" stroke="#102e32" stroke-width="14"/>
  <path d="M17 -7L26 -4M43 -4L52 -2" stroke="#fff5d2" stroke-width="6"/>
  <path d="M40 -89Q24 -91 12 -61L35 -53L59 -78" stroke="#ed643d" stroke-width="14" fill="#ff673e"/>
  <path d="M54 -82L63 -62L83 -54" stroke="#b2593b" stroke-width="7"/>
  <path d="M51 -82L59 -65" stroke="#ff8b51" stroke-width="11"/>
  <path d="M48 -83L56 -92" stroke="#d17a4b" stroke-width="8"/>
  <path d="M37 -92Q16 -99 9 -74L21 -70Z" fill="#173d37" stroke="#173d37" stroke-width="6"/>
  </g>
  <path d="M50 -99Q57 -112 65 -101L69 -91L61 -87L50 -93Z" fill="#b85839"/>
  <path d="M46 -95Q37 -111 57 -113Q68 -111 68 -101L75 -99L54 -101L52 -92Z" fill="#173331"/>
  <path d="M42 -105Q49 -118 65 -111L69 -103L44 -102Z" fill="#f6f6d5"/>
</g>`
const birds = `<g stroke="#284b45" stroke-width="3.5" fill="none" stroke-linecap="round">
  <path d="M648 82q10 -2 17 7q2 -12 14 -14M707 58q8 0 12 6q3 -9 11 -10M619 68q8 0 12 5q3 -8 9 -9"/>
</g>`
const treeline = (x, y, size) =>
  `<g transform="translate(${x} ${y}) scale(${size})" fill="#173f35"><path d="M-6 170Q24 46 -12 0L4 0Q34 44 8 182Z"/>${Array.from({ length: 17 }, (_, i) => '<ellipse cx="' + Math.floor(Math.cos(i * 7) * 78) + '" cy="' + Math.floor(Math.sin(i * 3) * 41) + '" rx="' + (52 - i) + '" ry="31" />').join('')}</g>`
art(
  'lake',
  1080,
  420,
  defs +
    `
  <rect width="1080" height="420" fill="url(#sky)"/>
  <circle cx="809" cy="134" r="88" fill="#fff4c4"/>
  <path d="M364 77Q555 57 595 73L502 82H364M784 98L940 87Q1003 83 1047 98ZM583 113L712 110L655 117Z" fill="#fff0be" opacity=".75"/>
  <path d="M0 168L200 47L340 94L465 73L608 147L696 121L821 170L918 123L1080 85V245H0Z" fill="#b2b683"/>
  <path d="M0 40L356 93L541 192L653 142L763 177L829 189L977 144L1080 152V232H0Z" fill="#619985"/>
  <path d="M0 100L305 118L428 176L504 148L629 199L709 188L804 211L945 169L1080 161V234H0Z" fill="#377464"/>
  <rect y="215" width="1080" height="176" fill="url(#water)"/>
  <path d="M0 124Q383 84 495 185L639 209L682 222L0 240Z" fill="#184c43"/>
  <path d="M884 221Q965 203 988 172L1080 157V239Z" fill="#214f40"/>
  <g fill="#255746" transform="translate(603 108)">
    <path d="M-14 96L-12 41L0 3L12 41L14 96M-24 96H24V87H-24ZM-2 28V0H2V28Z"/>
    ${[0, 1, 2, 3, 4].map((i) => '<path d="M-22 0Q-11 1 0 -12Q11 1 22 0L15 5H-15Z" transform="translate(0 ' + (30 + 13 * i) + ') scale(' + (0.65 + i * 0.13) + ')"/>').join('')}
  </g>
  <g fill="#ffe892" opacity=".87">${Array.from({ length: 19 }, (_, i) => '<rect x="' + (722 + ((i * 31) % 70)) + '" y="' + (218 + i * 6) + '" width="' + (40 + Math.floor(Math.sin(i * 1.3) * 24) + i * 3) + '" height="' + ((i % 3) + 2) + '" rx="2"/>').join('')}</g>
  <g stroke="#d6ebc6" opacity=".69" stroke-width="2">${Array.from({ length: 30 }, (_, i) => '<path d="M' + (410 + ((i * 133) % 660)) + ' ' + (222 + ((i * 19) % 110)) + 'h' + (20 + (i % 10) * 5) + '"/>').join('')}</g>
  ${birds}
  <path d="M0 320L530 345L1080 316V420H0Z" fill="#276354"/>
  <path d="M0 361L1080 345V420H0Z" fill="#d1ad69"/>
  <path d="M0 370L1080 351V372L0 412Z" fill="#ffe4a0"/>
  <path d="M326 392L842 367L890 368L440 400Z" fill="#453e28" opacity=".55"/>
  ${treeline(1068, 63, 1.65)}${treeline(990, 4, 0.85)}${treeline(322, 65, 1.72)}
  ${bike}
  <path d="M0 289Q497 415 549 355L629 393L657 357L648 395L686 383L666 414L712 399L733 420H0ZM836 420L921 394L899 380L946 384L925 341L964 370L965 324L998 354L1010 298L1029 330L1080 248V420Z" fill="#123d33"/>
`,
)
art(
  'coffee',
  1080,
  420,
  defs +
    `
  <rect width="1080" height="420" fill="url(#coffee)"/>
  <path d="M293 420L677 0H812L431 420ZM699 420L993 0H1080V122L850 420Z" fill="#fff2c5" opacity=".54"/>
  <path d="M622 0H643L340 420H307Z" fill="#c78349"/>
  <ellipse cx="766" cy="326" rx="243" ry="57" fill="#ac6744" transform="rotate(-9 766 326)"/>
  <ellipse cx="804" cy="309" rx="179" ry="58" fill="#f9e8b8"/>
  <ellipse cx="804" cy="302" rx="149" ry="47" fill="#e5bb83"/>
  <path d="M910 191C1039 122 1020 263 906 264" fill="none" stroke="#267262" stroke-width="25"/>
  <path d="M667 160C667 396 939 389 939 160" fill="#277364"/>
  <path d="M705 182Q714 302 808 321Q904 310 905 173Z" fill="#438d73"/>
  <ellipse cx="803" cy="160" rx="136" ry="54" fill="#fbf3d6"/>
  <ellipse cx="803" cy="165" rx="122" ry="45" fill="#68321e"/>
  <ellipse cx="803" cy="171" rx="112" ry="36" fill="#b36136"/>
  <path d="M800 199Q653 149 776 146Q800 150 803 162Q826 134 870 149Q912 164 800 199Z" fill="#fff4d8"/>
  <path d="M742 91Q803 56 743 17M804 100Q853 78 824 39" stroke="#ffffff" stroke-linecap="round" opacity=".66" stroke-width="12" fill="none"/>
  <path d="M376 422Q438 383 495 415Q387 262 538 298Q510 215 607 264L628 420ZM1080 196Q954 102 1011 68Q915 51 951 0H1080Z" fill="#2a5842"/>
`,
)
art(
  'studio',
  1080,
  420,
  defs +
    `
  <rect width="1080" height="420" fill="url(#night)"/>
  <circle cx="880" cy="116" r="87" fill="#f8ae6a"/>
  <path d="M372 251V173H450V84H510V220H540V131H632V183H769V151H839V165H935V83H997V127H1047V167H1080V327H372Z" fill="#264d61"/>
  <path d="M338 315H1080V420H338Z" fill="#c97f55"/>
  <g transform="translate(651 99)">
    <rect width="313" height="208" rx="14" fill="#182f38"/>
    <rect x="12" y="12" width="289" height="181" rx="4" fill="#35585b"/>
    <circle cx="32" cy="27" r="5" fill="#ff9772"/><circle cx="48" cy="27" r="5" fill="#ffd995"/><circle cx="64" cy="27" r="5" fill="#9cd3a9"/>
    ${Array.from({ length: 10 }, (_, i) => '<rect x="' + (40 + 20 * (i % 3)) + '" y="' + (47 + 13 * i) + '" width="' + (32 + ((i * 59) % 173)) + '" height="5" rx="2" fill="' + ['#ffb181', '#b9e488', '#b4ddf0'][i % 3] + '"/>').join('')}
    <path d="M0 202H313L347 253H-40Z" fill="#a0b9ba"/><path d="M10 211H302L312 233H-5Z" fill="#3f555c"/>
    <path d="M-40 253H347V262H-40Z" fill="#24343e"/>
  </g>
  <path d="M1041 282Q957 207 989 168Q1029 173 1042 252Q1003 110 1052 120Q1073 151 1051 252L1080 171V296Z" fill="#143b36"/>
  <path d="M988 272H1080V354H1012Z" fill="#e9ab64"/>
  <path d="M516 275H596V355H516Z" fill="#edd4a8"/><path d="M519 290Q472 280 484 320L519 338" fill="none" stroke="#edd4a8" stroke-width="14"/>
`,
)
