// Portraits 11–20 share the original 96-unit canvas and facial proportions.
const background = (color) => `<rect width="96" height="96" fill="${color}"/>`
const shoulders = (shirt, skin) => `
  <path fill="${shirt}" d="M10 100Q14 76 39 72H57Q82 76 86 100Z"/>
  <path fill="${skin}" d="M41 60V74Q48 82 55 74V60Z"/>`

const eyes = `<g fill="#282d30"><ellipse cx="39" cy="47" rx="2" ry="2.7"/><ellipse cx="57" cy="47" rx="2" ry="2.7"/></g>`
const happy = `<path d="M35.5 48Q39 42 42.5 48M53.5 48Q57 42 60.5 48" stroke="#322829" stroke-width="2.2" stroke-linecap="round" fill="none"/>`
const smile = `<path d="M44 57Q48 61 53 56" stroke="#4b302c" stroke-width="1.7" stroke-linecap="round" fill="none"/>`
const grin = `<path d="M42 55Q48 56 54 55Q53 62 48 62T42 55" fill="#743d34"/><path d="M43 55Q48 56 53 55L52 57H44Z" fill="#fff7e9"/>`
const face = (skin, expression = eyes, mouth = smile) => `
  <g fill="${skin}">
    <circle cx="26" cy="49" r="6"/><circle cx="70" cy="49" r="6"/>
    <rect x="26" y="21" width="44" height="47" rx="21"/>
  </g>
  <g fill="#ee765f" opacity=".43">
    <ellipse cx="34" cy="53" rx="4.2" ry="2.1"/><ellipse cx="62" cy="53" rx="4.2" ry="2.1"/>
  </g>
  ${expression}${mouth}`

export const people = [
  // 11 · Headphones
  `${background('#c5e1f6')}
    ${shoulders('#38569c', '#fac596')}
    <path d="M25 78Q22 68 38 70L48 78L59 70Q75 69 71 78L48 87Z" fill="#587bc3"/>
    <path d="M40 82V90M56 82V88" stroke="#fff3d5" stroke-width="2" stroke-linecap="round"/>
    <g transform="rotate(-8 48 46)">
      <path d="M21 49C11 0 85 0 75 49" fill="none" stroke="#343453" stroke-width="6"/>
      <path d="M21 49C11 0 85 0 75 49" fill="none" stroke="#ffbe38" stroke-width="4"/>
      ${face('#fac596', '<path d="M35 46Q39 51 43 46M53 46Q57 51 61 46" fill="none" stroke="#302936" stroke-width="2" stroke-linecap="round"/>')}
      <path d="M24 51Q15 24 35 21L32 19Q40 20 49 18Q62 15 68 24Q75 30 72 49L65 39L62 32Q56 40 46 39L49 34Q38 42 30 41L28 51Z" fill="#292f49"/>
      <path d="M34 29Q40 25 48 25" fill="none" stroke="#485175" stroke-width="3" stroke-linecap="round"/>
      <g fill="#373755"><rect x="15" y="40" width="13" height="23" rx="6"/><rect x="68" y="40" width="13" height="23" rx="6"/></g>
      <g fill="#ffbe38"><rect x="12" y="41" width="12" height="20" rx="6"/><rect x="72" y="41" width="12" height="20" rx="6"/></g>
      <path d="M16 47V52M76 47V52" stroke="#fff1b3" stroke-width="2.3" stroke-linecap="round"/>
    </g>
    <path d="M10 36V27L16 28V31L12 30V36A3.2 2.6 0 1 1 10 34Z" fill="#4364a5"/>`,

  // 12 · Painter
  `${background('#f7e3ab')}
    <path d="M15 64Q22 57 20 41Q19 15 48 15Q78 15 76 45Q75 59 82 63Q74 75 48 72Q19 75 15 64" fill="#402f39"/>
    ${shoulders('#fff7dc', '#ffdab0')}
    <path d="M20.5 80H75.5L79.4 84H16.6ZM13.5 89H82.5L84.2 93H11.8Z" fill="#365a70"/>
    <path d="M33 73L40 70Q48 79 56 70L63 74L53 80Q58 81 60 89L49 84L47 80Z" fill="#d94534"/>
    <g transform="rotate(6 48 46)">
      ${face('#ffdab0')}
      <path d="M24 51L19 40Q16 18 44 15Q77 14 75 47L69 53L66 38Q58 39 52 30Q46 39 30 40L27 52Z" fill="#402f39"/>
      <path d="M42 15Q42 9 46 7" fill="none" stroke="#a43736" stroke-width="4" stroke-linecap="round"/>
      <path d="M20 36C6 33 22 12 42 11C59 8 76 15 74 25Q74 30 69 31Q43 28 20 36" fill="#ec5439"/>
      <path d="M20 35Q39 26 70 29L69 34Q43 31 21 40Z" fill="#ba3934"/>
      <path d="M28 21Q33 17 40 16" stroke="#ff9470" stroke-width="3" stroke-linecap="round" fill="none"/>
      <path d="M59 55L64 51" stroke="#31998e" stroke-width="3.4" stroke-linecap="round"/>
      <circle cx="25" cy="55" r="2.4" fill="#fff5b8"/>
    </g>`,

  // 13 · Barista
  `${background('#cce7d4')}
    ${shoulders('#fff0d6', '#d89564')}
    <path d="M31 74L36 73L38 81H58L60 73L65 74L63 99H33Z" fill="#2c6a5b"/>
    <g fill="#dca653"><circle cx="36" cy="84" r="1.6"/><circle cx="60" cy="84" r="1.6"/></g>
    ${face('#d89564', happy)}
    <path d="M23 45C12 45 11 29 20 27C16 20 24 13 32 16C34 6 47 6 51 12C59 5 71 13 69 20C80 17 85 29 78 36Q83 44 71 48L68 43Q61 44 61 36Q52 41 47 34Q40 43 34 36Q33 44 28 43L27 49Z" fill="#56342c"/>
    <path d="M25 26Q23 21 30 21M39 19Q42 13 48 17M58 24Q64 21 65 27" stroke="#845041" fill="none" stroke-linecap="round" stroke-width="2.6"/>
    <g transform="translate(-2 0)">
      <path d="M62 68Q58 64 63 60M69 66Q66 64 69 61" stroke="#fffbed" stroke-width="2" fill="none" stroke-linecap="round"/>
      <path d="M72 74Q82 72 78 79Q76 82 71 82" stroke="#cd5833" fill="none" stroke-width="3.3"/>
      <path d="M53 72H75Q74 86 68 87H60Q54 86 53 72" fill="#dc6037"/>
      <ellipse cx="64" cy="72" rx="11" ry="3.6" fill="#fff5da"/>
      <ellipse cx="64" cy="72" rx="8.7" ry="2.4" fill="#ad633c"/>
      <path d="M64 74Q56 70 64 71Q72 70 64 74" fill="#ffebc5"/>
      <path d="M39 99Q47 90 50 80Q51 76 56 78L59 81Q62 85 57 85Q61 89 55 91L51 99Z" fill="#d89564"/>
      <path d="M33 99L43 88L55 95L53 100Z" fill="#fff0d6"/>
    </g>`,

  // 14 · Runner
  `${background('#c8e8e6')}
    ${shoulders('#20948e', '#e6a174')}
    <path d="M32 74Q46 96 64 74M23 78L30 96M73 78L66 96" stroke="#fef6d2" stroke-width="3.8" fill="none"/>
    <g transform="rotate(-5 48 46)">
      ${face('#e6a174', eyes, grin)}
      <path d="M24 47Q15 39 19 27L12 27Q19 19 29 20L26 14Q40 17 51 9L50 15Q58 15 67 11L65 17Q78 20 75 40L70 48L65 32H31L27 47Z" fill="#58322d"/>
      <path d="M73 29Q81 21 86 27Q84 34 76 34Q86 35 87 45Q77 44 72 37Z" fill="#c63732"/>
      <path d="M19 28Q44 22 76 28V40Q47 34 19 40Z" fill="#ec4338"/>
      <path d="M19 35Q46 29 76 35" fill="none" stroke="#fff5d8" stroke-width="2.8"/>
      <path d="M34 40L41 42M55 42L62 40" stroke="#59322b" stroke-width="2.2" stroke-linecap="round"/>
    </g>
    <path d="M14 42Q6 54 14 54Q21 54 14 42" fill="#f9fffd"/>`,

  // 15 · Daisy clip
  `${background('#f5cfd9')}
    <path d="M13 71Q8 62 17 53C20 46 12 15 42 14C68 9 78 28 78 44Q76 53 82 60Q88 70 78 77C67 89 21 88 13 71" fill="#553340"/>
    ${shoulders('#c84d72', '#ffcfaa')}
    <path d="M48 77Q32 91 29 75L39 71Q42 76 48 77Q54 76 57 71L67 75Q64 91 48 77" fill="#fff1d9"/>
    <circle cx="48" cy="86" r="2" fill="#f8d17a"/>
    <g transform="rotate(-6 48 46)">
      ${face('#ffcfaa')}
      <path d="M24 48Q9 15 47 14Q79 13 72 47Q59 41 56 29Q48 43 27 43L26 49Z" fill="#553340"/>
      <path d="M26 34Q31 24 41 22M70 55Q75 64 69 69" fill="none" stroke="#805061" stroke-width="2.7" stroke-linecap="round"/>
      <path d="M38 47L36 45M58 47L60 45" stroke="#332736" stroke-width="1.5" stroke-linecap="round"/>
      <g fill="#fff9df">
        <circle cx="64" cy="19" r="5"/><circle cx="71" cy="24" r="5"/>
        <circle cx="68.5" cy="32" r="5"/><circle cx="59.5" cy="32" r="5"/><circle cx="57" cy="24" r="5"/>
      </g>
      <circle cx="64" cy="26" r="5.3" fill="#ffb627"/>
      <circle cx="70" cy="55" r="2.5" fill="#ffdb71"/>
    </g>`,

  // 16 · Knit cap and vintage frames
  `${background('#ddd8f4')}
    ${shoulders('#356965', '#f3b582')}
    <path d="M36 70Q48 74 60 70V79Q48 85 36 79Z" fill="#274e50"/>
    <path d="M32 85L38 91L44 85L50 91L56 85L62 91L68 85" stroke="#84b6ac" stroke-width="3.5" fill="none"/>
    ${face('#f3b582')}
    <path d="M24 50Q16 38 24 24H71Q79 38 70 50L66 40L62 34L53 40L54 35Q46 40 35 40L38 34Q30 39 28 50Z" fill="#363448"/>
    <path d="M21 32Q18 7 46 7Q74 7 75 32" fill="#d85f34"/>
    <path d="M33 26Q33 15 41 11M49 24V12M63 25Q62 17 57 13" fill="none" stroke="#f8874e" stroke-width="3.4" stroke-linecap="round"/>
    <rect x="17" y="24" width="62" height="11" rx="4.5" fill="#fc8848"/>
    <path d="M24 28V32M30 28V32M36 28V32M42 28V32M48 28V32M54 28V32M60 28V32" stroke="#d46136" stroke-width="2" stroke-linecap="round"/>
    <rect x="65" y="26" width="8" height="7" rx="1.5" fill="#ffe4a9"/>
    <g stroke="#51343a" stroke-width="2.5">
      <path d="M28 42Q39 40 46 42C47 60 28 58 28 42ZM68 42Q57 40 50 42C49 60 68 58 68 42Z" fill="#fff9d2" fill-opacity=".18"/>
      <path d="M46 45Q48 43 50 45M24 43H28M68 43H72" fill="none"/>
    </g>`,

  // 17 · Summer shades
  `${background('#fee39a')}
    ${shoulders('#167e95', '#c77f54')}
    <path d="M41 72L48 77L55 72L48 93Z" fill="#fff9df"/>
    <path d="M38 70L48 92L34 84L36 81L27 79ZM58 70L48 92L62 84L60 81L69 79Z" fill="#5cc5bd"/>
    <path d="M26 88L33 90M68 87L61 92" stroke="#f4da77" stroke-width="3" stroke-linecap="round"/>
    <g transform="rotate(7 48 46)">
      ${face('#c77f54', '', grin)}
      <path d="M25 48Q16 42 23 28L17 30Q17 18 30 16L29 11Q35 14 50 11Q74 7 73 26Q80 32 70 49L65 33Q56 37 48 32L50 37Q38 36 32 31Z" fill="#80442d"/>
      <path d="M25 24Q32 11 50 16Q62 9 70 19Q72 25 61 27L63 22Q54 30 39 24L41 29Q34 24 25 24" fill="#e4974c"/>
      <path d="M22 41Q33 38 46 41H50Q61 38 74 41V44L70 45Q69 55 59 54Q51 54 50 46H46Q45 54 37 54Q27 55 26 45L22 44Z" fill="#202e41"/>
      <path d="M32 48L37 43M38 50L43 45M56 48L61 43M62 50L67 45" stroke="#7cc2cf" stroke-width="2.3" stroke-linecap="round"/>
      <path d="M80 32L82 38L88 40L82 42L80 48L78 42L72 40L78 38Z" fill="#fffef0"/>
    </g>`,

  // 18 · Twin buns
  `${background('#cee6f1')}
    ${shoulders('#e56056', '#ffcca2')}
    <path d="M34 73Q48 91 62 73" stroke="#fff5da" stroke-width="4" fill="none"/>
    <path d="M28 85L31 91M68 85L65 91" stroke="#bd4248" stroke-width="3" stroke-linecap="round"/>
    <g fill="#352f43">
      <circle cx="25" cy="23" r="12.5"/><circle cx="71" cy="23" r="12.5"/>
      <ellipse cx="48" cy="39" rx="28" ry="24"/>
    </g>
    <path d="M18 23Q18 18 24 17M66 19Q71 14 77 20" stroke="#60506c" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M22 34L34 22M62 22L74 34" stroke="#ef5859" stroke-width="4.6" stroke-linecap="round"/>
    ${face('#ffcca2', '<ellipse cx="39" cy="47" rx="2" ry="2.8" fill="#302d37"/><path d="M60 44L54 47L60 49" stroke="#302d37" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" fill="none"/>', grin)}
    <path d="M26 53Q13 19 48 17Q81 20 70 53L66 39L55 40L52 31L51 40H40L39 34L37 40H30Z" fill="#352f43"/>
    <path d="M25 33L30 28M66 28L71 33" stroke="#ffce59" stroke-width="3.3" stroke-linecap="round"/>`,

  // 19 · Travel photographer
  `${background('#d7e9bf')}
    <path d="M21 34Q23 51 16 63Q22 71 40 67H57Q77 70 80 62Q73 58 74 31Z" fill="#674336"/>
    ${shoulders('#c36937', '#ffcf9b')}
    <path d="M28 75L37 92M68 75L59 92" fill="none" stroke="#333945" stroke-width="4"/>
    ${face('#ffcf9b')}
    <path d="M24 45Q16 18 50 18Q78 18 72 51L67 42Q60 41 55 32Q46 41 29 41L26 50Z" fill="#674336"/>
    <path d="M24 30L29 15Q30 10 48 10T67 15L72 30Z" fill="#dab168"/>
    <path d="M26 22Q48 18 70 22L72 30H24Z" fill="#63754c"/>
    <path d="M24 28Q48 24 72 28L82 35Q85 39 76 39Q48 34 20 39Q11 39 14 35Z" fill="#ffe1a0"/>
    <path d="M22 35Q48 30 74 35" fill="none" stroke="#e1b975" stroke-width="1.8" stroke-linecap="round"/>
    <rect x="31" y="70" width="8" height="5" rx="2" fill="#2a3943"/>
    <path d="M39 75L42 69H54L57 75" fill="#334450"/>
    <rect x="28" y="73" width="40" height="20" rx="4" fill="#303d4b"/>
    <path d="M28 80V76Q28 73 32 73H64Q68 73 68 76V80Z" fill="#e3e3d5"/>
    <circle cx="62" cy="76.5" r="1.8" fill="#d44f36"/>
    <circle cx="48" cy="82" r="11" fill="#283341"/>
    <circle cx="48" cy="82" r="7.5" fill="#426781" stroke="#a2bfc1" stroke-width="1.8"/>
    <circle cx="46" cy="80" r="2.4" fill="#c2e8ee"/>
    <path d="M20 88Q21 76 29 77L33 78Q37 81 32 83Q36 87 31 88L30 95ZM76 88Q75 76 67 77L63 78Q59 81 64 83Q60 87 65 88L66 95Z" fill="#ffcf9b"/>`,

  // 20 · Frog hat
  `${background('#f9d7be')}
    <path d="M20 27Q17 42 20 54Q20 61 14 64Q18 73 36 71L58 70Q73 73 82 64Q75 61 76 49L75 30Z" fill="#313b36"/>
    ${shoulders('#efac32', '#ffdbab')}
    <path d="M43 96V84Q30 78 26 70Q40 67 48 77Q56 67 70 70Q66 78 53 84V96Z" fill="#ffd658"/>
    <path d="M48 81V96" stroke="#c07a34" stroke-width="2"/>
    <path d="M43 87H53" stroke="#765233" stroke-width="3.2" stroke-linecap="round"/>
    <g transform="rotate(4 48 46)">
      ${face('#ffdbab', happy, grin)}
      <path d="M23 49Q13 20 47 20Q82 19 72 52L66 40L57 41L54 35L52 41H39L38 35L35 41H29L26 52Z" fill="#313b36"/>
      <path d="M17 38Q18 13 48 13Q78 13 79 38Z" fill="#62b65b"/>
      <g fill="#62b65b"><circle cx="32" cy="19" r="11"/><circle cx="64" cy="19" r="11"/></g>
      <g fill="#ffffec"><circle cx="32" cy="19" r="7.6"/><circle cx="64" cy="19" r="7.6"/></g>
      <g fill="#29473a"><circle cx="33" cy="19" r="3.8"/><circle cx="63" cy="19" r="3.8"/></g>
      <path d="M42 26Q48 31 54 26" fill="none" stroke="#295b43" stroke-width="2.1" stroke-linecap="round"/>
      <path d="M17 33Q48 29 79 33Q88 42 78 41Q48 36 18 41Q8 42 17 33" fill="#8bce63"/>
    </g>`,
]
