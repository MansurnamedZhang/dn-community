const portrait = (color, body) => `<rect width="96" height="96" fill="${color}"/>${body}`
const eyes = (left, right, y, color = '#302c2b') => `
  <g fill="${color}">
    <ellipse cx="${left}" cy="${y}" rx="2.3" ry="3.1"/>
    <ellipse cx="${right}" cy="${y}" rx="2.3" ry="3.1"/>
  </g>`
const line = (d, color = '#492e27', width = 1.9) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`

export const animals = [
  // 21 · 橘猫
  portrait(
    '#c4e8df',
    `
    <path fill="#4874ad" d="M15 99Q18 71 48 71Q78 71 82 99"/>
    <path fill="#fff4dc" d="M30 72Q45 98 66 72"/>
    <g transform="rotate(-6 48 48)">
      <path fill="#f8a443" d="M17 42Q15 12 21 15Q26 15 37 25Q48 22 60 25Q77 11 79 17Q81 24 79 42Q85 54 81 61Q48 77 15 61Q11 53 17 42"/>
      <path fill="#ef7660" d="M22 35L21 21L32 28ZM66 28L76 21L75 35Z"/>
      <path fill="#d97428" d="M36 25L42 24Q43 42 36 25M45 23.6H52Q48 45 45 23.6M55 24L61 25Q54 41 55 24M14 49L23 52L13.5 54M82 49L73 52L82.5 54"/>
      <path fill="#fff4dc" d="M15 61Q28 64 38 55Q48 46 58 55Q67 63 81 61Q74 76 48 76Q22 76 15 61"/>
      <ellipse fill="#312826" cx="35" cy="47" rx="2.4" ry="3.3"/>
      ${line('M57 48Q61 43 65 48M43 58Q46 61 48 56Q50 61 53 58', '#312826', 2)}
      <path fill="#804031" d="M44.5 53Q48 51 51.5 53Q48 60 44.5 53"/>
      ${line('M21 56L9 54M21 60L10 63M75 56L87 54M75 60L86 63', '#864628', 1.6)}
    </g>`,
  ),

  // 22 · 绿领巾柴犬
  portrait(
    '#f6d5ca',
    `
    <path fill="#db8738" d="M19 98Q23 68 48 68Q74 68 77 98"/>
    <path fill="#fff1d7" d="M32 98Q34 70 49 70Q63 70 65 98"/>
    <path fill="#136954" d="M66 75Q83 65 85 70L76 79L82 88Q72 88 63 79"/>
    <path fill="#268761" d="M24 65Q48 75 72 65L69 77L45 92Q26 80 24 65"/>
    ${line('M35 80L45 87L54 81', '#a6d791', 2)}
    <path fill="#e89947" d="M19 39C18 11 24 9 35 24Q48 20 61 24C74 8 79 14 77 39Q81 45 81 52Q48 76 15 52Q15 45 19 39"/>
    <path fill="#a45434" d="M23 33L24 21L31 27M65 27L72 21L73 33"/>
    <path fill="#fff1d7" d="M15 52Q27 60 37 53Q48 44 59 53Q70 60 81 52C81 65 67 73 48 73C29 73 15 65 15 52"/>
    ${line('M31 37L34 36M62 36L65 37', '#fff1d7', 4)}
    ${eyes(34, 62, 45)}
    <path fill="#ed786c" d="M44 59H52V62C52 69 44 69 44 62Z"/>
    ${line('M40 57Q43 62 48 57Q53 62 56 57')}
    <path fill="#332b29" d="M43 52C43 49 53 49 53 52Q48 61 43 52"/>`,
  ),

  // 23 · 小熊猫
  portrait(
    '#f9e1a7',
    `
    <path fill="#683a38" d="M18 97Q19 68 48 68Q77 68 78 97"/>
    <g transform="rotate(5 48 48)">
      <path fill="#fffae8" d="M17 43Q7 9 22 15Q32 17 37 26H59Q64 17 74 15Q89 9 79 43"/>
      <path fill="#673737" d="M20 39Q12 7 35 29H61Q84 7 76 39"/>
      <path fill="#cc5736" d="M13 48Q18 20 48 21Q78 21 83 48L87 55L82 54L85 61Q48 76 11 61L14 54L9 55Z"/>
      <path fill="#843632" d="M15 52C20 39 35 34 41 47L47 57L49 57L55 47C61 34 76 39 81 52Q71 70 48 70Q25 70 15 52"/>
      <path fill="#fff5df" d="M11 61Q20 60 25 51Q31 62 44 61L52 61Q65 62 71 51Q76 60 85 61C72 81 24 81 11 61"/>
      <path fill="#fff5df" d="M22 42Q24 34 35 33C41 34 41 41 35 40Q28 39 22 42M74 42Q72 34 61 33C55 34 55 41 61 40Q68 39 74 42"/>
      ${line('M29 51Q33 46 37 51M59 51Q63 46 67 51', '#fff5df', 2.4)}
      <ellipse cx="48" cy="61" rx="12" ry="8" fill="#fff5df"/>
      <path fill="#35252b" d="M43 56C43 53 53 53 53 56Q48 63 43 56"/>
      ${line('M44 62Q48 66 52 62')}
    </g>
    <path fill="#cb5833" d="M13 96Q26 81 55 79C69 78 71 91 63 98"/>
    <path fill="#87383a" d="M24 88L34 83Q45 88 44 98H32Q32 92 24 88M46 80L55 79Q64 86 59 98H51Q54 88 46 80"/>`,
  ),

  // 24 · 眼镜白兔
  portrait(
    '#dbcff4',
    `
    <path fill="#5264ab" d="M16 99Q21 72 48 72Q75 72 80 99"/>
    <path fill="#fffdf6" d="M29 76Q35 95 48 80Q61 95 67 76"/>
    <g transform="rotate(-4 48 49)">
      <path fill="#fffdf6" d="M28 38C17 6 29 -6 42 33H52C62 -9 81 10 68 38C90 58 78 80 48 80C18 80 6 58 28 38"/>
      <path fill="#f4b4ba" d="M32 35Q23 1 38 33M57 33Q72 -1 64 35"/>
      ${eyes(35, 61, 54)}
      <g fill="none" stroke="#433840" stroke-width="2.5">
        <circle cx="34" cy="54" r="10.6"/><circle cx="62" cy="54" r="10.6"/>
        <path d="M44 52Q48 49 52 52M19 51L24 52M72 52L77 51"/>
      </g>
      ${line('M45 65Q48 69 51 65', '#673e40')}
      <path fill="#df858b" d="M45 60Q48 58 51 60Q48 65 45 60"/>
      ${line('M25 66L29 67M67 67L71 66', '#f6bcb7', 3.5)}
    </g>`,
  ),

  // 25 · 耳机企鹅
  portrait(
    '#abdedf',
    `
    <g transform="rotate(-7 48 48)">
      <path fill="#4f488b" d="M11 53C8 -6 88 -6 85 53H79C81 2 15 2 17 53"/>
      <path fill="#24364b" d="M8 107Q9 84 20 65C12 -3 84 -3 76 65Q88 79 89 107"/>
      <path fill="#fff9eb" d="M23 105Q24 82 31 71C12 56 30 22 48 43C66 22 84 56 65 71Q72 83 72 105"/>
      ${eyes(37, 59, 51, '#243344')}
      <path fill="#f6a12b" d="M40 59Q47 50 56 59Q48 69 40 59"/>
      <g fill="#6656b6">
        <rect x="8" y="40" width="15" height="27" rx="7.5"/>
        <rect x="73" y="40" width="15" height="27" rx="7.5"/>
      </g>
      ${line('M12 48V58M84 48V58', '#b2a1fa', 5)}
    </g>`,
  ),

  // 26 · 橘子水豚
  portrait(
    '#cce4c1',
    `
    <path fill="#985c3f" d="M24 43Q14 32 24 29Q29 27 34 36M57 34Q57 23 64 25Q70 27 67 37"/>
    <path fill="#c98c56" d="M12 94Q15 76 19 67C16 45 24 29 43 29Q63 26 72 47C92 56 87 77 74 80L78 99Z"/>
    <path fill="#9a5c3f" d="M57 47C76 39 92 56 83 72C76 85 49 82 48 66Q47 52 57 47"/>
    ${line('M32 51Q36 54 40 51M60 65Q66 69 71 64M66 65V59', '#492f28', 2.3)}
    <path fill="#52342d" d="M60 56C60 52 73 51 73 55Q68 64 60 56"/>
    ${line('M30 59L36 59', '#df8960', 4)}
    <ellipse fill="#ff9022" cx="44" cy="21" rx="12.5" ry="10.3"/>
    <path fill="#408252" d="M45 13Q49 3 60 8Q57 15 45 13"/>
    ${line('M37 19L39 17', '#ffcb66', 3)}
    <path fill="#6abbb6" d="M0 80Q9 76 25 81T56 82T96 79V96H0"/>
    ${line('M18 86H34M56 88H68', '#d1f2e7', 2.5)}`,
  ),

  // 27 · 铃铛黑猫
  portrait(
    '#ead8f6',
    `
    <path fill="#2b2d3b" d="M20 99Q23 66 48 66Q73 66 76 99"/>
    <path fill="#d64e43" d="M26 65Q48 73 70 65L68 77Q48 84 28 77"/>
    <circle cx="48" cy="84" r="7" fill="#ffca55"/>
    ${line('M48 88V91', '#91512b', 2.6)}
    <circle cx="48" cy="87" r="2" fill="#91512b"/>
    <g transform="rotate(4 48 45)">
      <path fill="#303142" d="M17 38L19 15Q19 11 23 14L36 26Q48 23 60 26L74 13Q77 11 77 16L79 39C94 89 1 85 17 38"/>
      <path fill="#af7078" d="M22 33L23 21L30 28M66 28L73 21L74 33"/>
      <g fill="#f9d976">
        <ellipse cx="34" cy="48" rx="7.5" ry="8.5"/>
        <ellipse cx="62" cy="48" rx="7.5" ry="8.5"/>
      </g>
      ${eyes(36, 64, 47, '#252736')}
      <path fill="#f2a99d" d="M45 54Q48 52 51 54L48 57Z"/>
      ${line('M44 59Q48 62 52 59', '#fff0dc', 1.7)}
      ${line('M23 55L10 54M23 59L12 63M73 55L86 54M73 59L84 63', '#626171', 1.7)}
    </g>`,
  ),

  // 28 · 围巾小狐狸
  portrait(
    '#c6deed',
    `
    <path fill="#da582c" d="M21 99Q24 69 48 69Q73 69 75 99"/>
    <path fill="#276891" d="M61 74Q64 82 83 88L76 99Q58 93 53 78"/>
    ${line('M70 84L65 92M76 87L72 96', '#83bfd5', 3.5)}
    <path fill="#3984b2" d="M22 65Q48 72 74 65L71 80Q53 91 26 78Z"/>
    <g transform="rotate(-5 48 48)">
      <path fill="#ed6b32" d="M19 40L20 28L29 20L37 26Q48 23 59 26L67 20L76 28L77 40L86 52Q48 78 10 52Z"/>
      <path fill="#673336" d="M20 28L19 18Q19 14 23 16L29 20ZM67 20L73 16Q77 14 77 18L76 28Z"/>
      <path fill="#fba578" d="M24 36L24 27L32 30M64 30L72 27L72 36"/>
      <path fill="#fff5df" d="M10 52Q29 45 48 63Q67 45 86 52L81 58L84 59Q79 67 48 76Q17 67 12 59L15 58Z"/>
      ${line('M28 46Q32 41 36 46M60 46Q64 41 68 46', '#502c28', 2.4)}
      <path fill="#402e2b" d="M42 59Q48 56 54 59Q48 69 42 59"/>
      ${line('M44 66Q48 69 52 66')}
    </g>`,
  ),

  // 29 · 渔夫帽小鸭
  portrait(
    '#f5cbd7',
    `
    <path fill="#43818b" d="M15 104Q18 71 48 71Q78 71 81 104"/>
    <path fill="#fcf6dc" d="M21 84H75L77.2 88H18.8ZM16.7 94H79.3L80.2 98H15.8Z"/>
    <path fill="#ffda63" d="M18 52Q21 25 48 25Q77 25 78 51C84 86 13 89 18 52"/>
    ${eyes(29, 52, 50)}
    <path fill="#f18933" d="M24 57Q29 52 39 55Q42 55 47 59Q50 64 42 66Q31 70 21 65Q11 60 24 57"/>
    ${line('M22 62Q31 64 40 61', '#c95b27', 1.7)}
    ${line('M58 59H64', '#f4a166', 5)}
    <g transform="rotate(5 48 36)">
      <path fill="#48856a" d="M20 31L27 17C30 10 65 10 69 17L76 31L86 38Q85 42 78 42Q38 37 15 42Q8 42 10 38Z"/>
      <path fill="#2c684f" d="M24 24Q48 20 72 24L76 31Q48 26 20 31Z"/>
      <path fill="#fff7dd" d="M60 26Q54 19 62 21Q65 13 68 22Q77 21 71 27Q76 33 67 31Q63 38 61 30Q52 31 60 26"/>
      <circle cx="65" cy="26" r="3.1" fill="#f5b43f"/>
    </g>`,
  ),

  // 30 · 连帽衫小青蛙
  portrait(
    '#fae5ad',
    `
    <path fill="#cd523e" d="M16 98Q17 82 26 79Q10 56 48 56Q86 56 70 79Q79 82 80 98"/>
    <path fill="#ed754e" d="M15 99Q16 81 29 77L48 84L67 77Q80 81 81 99"/>
    ${line('M37 83L36 91M59 83L60 91', '#ffe8ba', 2.5)}
    <path fill="#66ae5d" d="M14 44C7 20 30 11 41 26Q48 25 55 26C66 11 89 20 82 44Q85 52 82 58Q48 80 14 58Q11 52 14 44"/>
    <path fill="#bfe483" d="M14 58Q48 36 82 58C76 83 20 83 14 58"/>
    <g fill="#fffce9">
      <circle cx="28" cy="35" r="10.4"/>
      <circle cx="68" cy="35" r="10.4"/>
    </g>
    <g fill="#253b30">
      <circle cx="30" cy="35" r="4"/>
      <circle cx="66" cy="35" r="4"/>
    </g>
    ${line('M35 55Q49 66 62 54', '#274c34', 2.3)}
    ${line('M23 51H28M68 51H73', '#f6a178', 4)}
    ${line('M45 44V45M51 44V45', '#397540', 2)}`,
  ),
]
