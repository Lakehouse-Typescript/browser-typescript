// A two-ink headline with the same forward lean in both rows.
const letters = {
  B: [
    82,
    "M0 0H53Q79 0 79 25V48Q79 62 65 67Q82 71 82 90V111Q82 140 54 140H0ZM30 25V56H42Q49 56 49 48V33Q49 25 42 25ZM30 80V115H43Q51 115 51 106V88Q51 80 43 80Z",
  ],
  E: [72, "M0 0H72V27H31V55H67V82H31V113H72V140H0Z"],
  R: [
    86,
    "M0 0H54Q82 0 82 30V53Q82 72 66 79L86 140H53L37 85H31V140H0ZM31 26V60H43Q51 60 51 51V34Q51 26 43 26Z",
  ],
  L: [68, "M0 0H31V113H68V140H0Z"],
  I: [32, "M0 0H32V140H0Z"],
  N: [86, "M0 0H30L57 73V0H86V140H55L28 68V140H0Z"],
  2: [
    87,
    "M1 48V34Q1 -2 43 -2Q85 -2 85 33V43Q85 61 67 78L34 111H86V140H0V117Q0 102 13 89L47 53Q54 46 54 37V35Q54 24 43 24Q32 24 32 36V48Z",
  ],
  0: [
    89,
    "M0 36Q0 -2 44 -2Q88 -2 88 36V104Q88 142 44 142Q0 142 0 104ZM32 38V102Q32 115 44 115Q56 115 56 102V38Q56 25 44 25Q32 25 32 38Z",
  ],
  6: [
    89,
    "M87 42H56V36Q56 24 44 24Q31 24 31 39V61Q39 50 56 50Q88 50 88 82V104Q88 142 44 142Q0 142 0 104V37Q0 -2 45 -2Q87 -2 87 33ZM31 88V103Q31 116 44 116Q57 116 57 103V88Q57 75 44 75Q31 75 31 88Z",
  ],
}
const cream = "#fff6d8",
  navy = "#061b4c",
  gold = "#ffce30"
const path = (d, c, extra = "") => `<path fill="${c}" d="${d}" ${extra}/>`
const line = (d, c, w) => path(d, "none", `stroke="${c}" stroke-width="${w}"`)
const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`
const round = (n) => +n.toFixed(1)
function random(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
function title(word, x, y, w, h, fill) {
  let total = 0,
    text = ""
  for (const char of word) {
    const [advance, d] = letters[char]
    text += `<path d="${d}" transform="translate(${total} 0)" fill-rule="evenodd"/>`
    total += advance + 8
  }
  const layer = (shift, color) =>
    `<g transform="translate(${x + shift} ${y + shift}) skewX(-11) scale(${w / (total - 8)} ${h / 140})" fill="${color}">${text}</g>`
  return layer(8, "#052063") + layer(0, fill)
}
function star(x, y, r, fill) {
  return path(
    `M${x} ${y - r}l${r * 0.18} ${r * 0.82} ${r * 0.82} ${r * 0.18}-${r * 0.82} ${r * 0.18}-${r * 0.18} ${r * 0.82}-${r * 0.18}-${r * 0.82}-${r * 0.82}-${r * 0.18} ${r * 0.82}-${r * 0.18}Z`,
    fill,
  )
}
function rays() {
  let result = ""
  const rng = random(90)
  for (let i = 0; i < 66; i++) {
    const a = (2 * Math.PI * i) / 66,
      width = 0.003 + rng() * 0.062
    const p = (angle, r) => [round(1010 + Math.cos(angle) * r), round(323 + Math.sin(angle) * r)].join(" ")
    const r = 330 + rng() * 640
    result += path(
      `M${p(a, 235)}L${p(a + width, r)}L${p(a + width * 1.7, 235)}Z`,
      i % 3 ? "#2d8af6" : "#62c1ed",
      `fill-opacity="${i % 4 ? 0.32 : 0.65}"`,
    )
  }
  return result
}
function streamers() {
  // The two ribbons pass behind the ball and meet over the stands.
  const trail = "M-50 506C304 717 763 677 1035 251"
  const away = "M936 386C1137 561 1379 498 1513 46"
  let result = ""
  for (const [d, colors] of [
    [trail, ["#00ac6a", cream, "#f44236"]],
    [away, ["#256bd7", cream, "#f3423e"]],
  ]) {
    result += line(d, "#071f58", 112)
    for (let i = 0; i < 3; i++) {
      const offset = (i - 1) * 35
      result += `<g transform="translate(${offset * 0.57} ${offset})">${line(d, colors[i], 38)}</g>`
    }
  }
  return result
}
function stadium() {
  const rng = random(2006)
  // Every row follows the same projection, down to the gaps between blocks of seats.
  const curve = (x, h, depth) => h - depth * ((x - 696) / 696) ** 2
  const rim = (h, d) => `M-2 ${h - d} Q696 ${h + d} 1394 ${h - d}`
  const band = (h, d, b, e, c) => path(`${rim(h, d)}L1394 ${b - e} Q696 ${b + e} -2 ${b - e}Z`, c)
  let result = band(650, 186, 778, 0, navy)
  result += band(646, 186, 672, 120, "#31579b")
  result += band(646, 186, 656, 164, "#86cfed")
  result += line(rim(645, 186), cream, 5)
  result += line(rim(650, 181), "#072f80", 4)
  result += line(rim(665, 130), "#a5e0f8", 3)
  let steel = "",
    lights = ""
  for (let i = 0; i <= 106; i++) {
    const x = 696 + (696 * Math.sin((i / 106 - 0.5) * Math.PI * 0.98)) / 0.9995
    const end = x + (696 - x) * 0.049
    const a = curve(x, 647, 186),
      b = curve(end, 672, 120)
    steel += `M${round(x)} ${round(a)}L${round(end)} ${round(b)}`
    if (i % 2 === 0) steel += `l${round((696 - end) * 0.005 + 6)} 8`
  }
  result += line(steel, navy, 3)
  for (let row = 0; row < 2; row++)
    for (let x = 0; x < 1392; x += 10) {
      const y = curve(x, 668 + row * 4, 126 - row * 5)
      lights += `M${x} ${round(y)}l7 ${round((696 - x) * 0.0042)}v2.4l-7 ${round((x - 696) * 0.0042)}Z`
    }
  result += path(lights, "#fff9c8")
  const fans = ["#3969b3", "#6eb5de", "#a4d5e0", "#fef4ce", "#f0574b", "#e2b039", "#1951ac"]
  const paths = fans.map(() => "")
  for (let row = 0; row < 28; row++) {
    const t = row / 28
    for (let x = 0; x < 1392; x += 3 + rng() * 2) {
      const size = 1.3 + Math.abs(x - 696) / 432
      const y = curve(x, 682 + t * 58, 113 - t * 95) + rng() * 2
      if (rng() < 0.22 || (x + row * 0.48) % 83 < 5 || (row >= 12 && row < 15)) continue
      const color = Math.floor(rng() * fans.length)
      paths[color] += `M${round(x)} ${round(y)}h${round(size)}v${round(size * 0.9)}h-${round(size)}Z`
    }
  }
  paths.forEach((d, i) => {
    result += path(d, fans[i])
  })
  result += band(707, 74, 714, 63, "#2757a0") + line(rim(707, 74), "#98ceed", 2)
  result += band(740, 16, 750, 13, "#1296aa") + line(rim(740, 16), cream, 2)
  // The Marathon Gate interrupts the tiers of the Berlin stadium.
  result += path("M656 742V646H736V742Z", navy)
  result += path("M670 728V648H722V728Z", "#478bd3")
  result += path("M681 721V653H711V721Z", "#a7d7e4")
  for (const x of [657, 721]) {
    result += path(`M${x} 730V606h15v124Z`, "#153678") + path(`M${x} 606h5v121h-5Z`, "#ffdf86")
    result += line(`M${x + 7} 605v-23`, navy, 2)
    result += path(`M${x + 7} 583l18 3-18 5Z`, cream)
  }
  result += path(`${rim(751, 13)}V772H0Z`, "#56b657")
  for (let i = 0; i < 14; i += 2) {
    const x = 99.5 * i,
      y = curve(x, 751, 13)
    result += path(
      `M${x} ${y}l98 ${round(curve(x + 98, 751, 13) - y)}L${x + 100 + (x - 596) * 0.45} 770H${x + (x - 696) * 0.45}Z`,
      "#239865",
    )
  }
  result += line(rim(755, 12), "#acd952", 4) + line("M696 749V770M494 765Q696 746 898 765", cream, 1.8)
  for (const x of [76, 254, 507, 892, 1160, 1331])
    result += star(x, curve(x, 669, 126), x === 76 || x === 1331 ? 21 : 11, cream)
  return result
}
export function arena() {
  return svg(
    1392,
    764,
    `<defs>
    <linearGradient id="sky" x1="0" x2=".28" y1="0" y2="1">
      <stop stop-color="#081b67"/><stop offset=".48" stop-color="#0643ac"/>
      <stop offset=".8" stop-color="#1184df"/><stop offset="1" stop-color="#66d1ec"/>
    </linearGradient>
    <linearGradient id="sun" x1="0" y1="0" x2=".2" y2="1">
       <stop stop-color="#ffe541"/><stop offset="1" stop-color="#ff7921"/>
    </linearGradient>
    </defs><rect width="1392" height="764" fill="url(#sky)"/>
    ${rays()}
    <circle cx="1010" cy="323" r="297" fill="none" stroke="#90d5ed" stroke-width="2"/>
    <circle cx="1010" cy="323" r="280" fill="url(#sun)"/>
    ${streamers()}
    ${title("BERLIN", 114, 113, 548, 166, cream)}
    ${title("2006", 93, 301, 540, 191, gold)}
    ${stadium()}
    ${star(709, 134, 20, cream)}${star(1340, 244, 19, cream)}${star(782, 492, 26, gold)}
    ${star(48, 296, 13, gold)}${star(600, 537, 13, cream)}`,
  )
}
export function confetti(seed, amount) {
  const rng = random(seed)
  const colors = [cream, gold, "#fc543c", "#05cd83", "#62d8ef"]
  let result = ""
  for (let i = 0; i < amount; i++) {
    const x = Math.floor(rng() * 1392),
      y = Math.floor(rng() * 764)
    if ((x < 664 && y < 528) || (x - 1010) ** 2 + (y - 323) ** 2 < 222 ** 2) continue
    const a = Math.floor(rng() * 180)
    const w = 2 + rng() * 6,
      h = w * (1.3 + rng() * 2.2)
    result += path(
      `M0 0l${w} 1l${w * 0.24} ${h}l-${w} -1Z`,
      colors[i % 5],
      `transform="translate(${x} ${y}) rotate(${a})"`,
    )
  }
  return svg(1392, 764, result)
}
