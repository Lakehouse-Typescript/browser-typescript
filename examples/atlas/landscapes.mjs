// The poster artwork is generated once at build time. Each SVG can also be
// decoded independently, so the same picture works in a card and a detail view.
const path = (d, fill, extra = "") => `<path fill="${fill}" d="${d}" ${extra}/>`
const line = (d, color, width = 2) => path(d, "none", `stroke="${color}" stroke-width="${width}"`)
const group = (x, y, s, art) => `<g transform="translate(${x} ${y}) scale(${s})">${art}</g>`
const gradient = (id, a, b, horizontal = false) =>
  `<linearGradient id="${id}" x2="${horizontal ? 1 : 0}" y2="${horizontal ? 0 : 1}"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`
const box = (w, h, defs, art) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${defs}</defs>${art}</svg>`
const rect = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
const disk = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`
function ridge(x, y, w, h, lit, shade, snow = "#fffcdf") {
  return (
    `<g transform="translate(${x} ${y}) scale(${w / 260} ${h / 160})">` +
    path(
      "M-4 160L22 130L36 123L41 113L66 89L71 71L84 65L94 44L104 48L115 30L121 29L139 1L151 20L162 22L166 34L188 58L193 55L222 96L231 100L268 160Z",
      lit,
    ) +
    path(
      "M139 1L152 21L165 33L196 61L217 93L232 101L268 160H176L153 137L161 125L141 89L129 83L149 73L135 47L145 46Z",
      shade,
    ) +
    path(
      "M22 130L91 71L66 103L77 105L0 163ZM71 143L115 86L130 80L110 110L119 105L98 127L98 136L73 160H45ZM146 120L136 135L125 136L142 100L168 160H148Z",
      shade,
    ) +
    path(
      "M61 95L71 71L84 65L94 44L104 48L115 30L121 29L139 1L151 20L162 22L166 34L188 58L193 55L222 96L181 66L188 80L156 48L163 68L147 53L139 27L126 49L132 45L111 76L107 65L79 95L95 63L75 79Z",
      snow,
    ) +
    path(
      "M139 1L151 20L162 22L166 34L188 58L193 55L211 82L190 64L190 69L161 44L151 43Z",
      shade,
      'opacity=".46"',
    ) +
    path("M97 44L105 48L92 60L94 51ZM119 31L110 48L114 47L102 56Z", shade) +
    path("M100 96L125 69L112 91L111 84ZM156 89L175 106L164 102ZM88 121L92 106L109 96Z", snow) +
    "</g>"
  )
}
function cabin(x, y, s, color = "#ae4827") {
  return group(
    x,
    y,
    s,
    path("M-28 0V-30L-5-47L19-30V0Z", "#fff1c4") +
      rect(19, -30, 28, 30, "#c99259") +
      path("M-36-28L-6-53H31L54-29H18L-6-44L-27-28Z", color) +
      rect(-12, -20, 10, 20, "#373c33") +
      rect(-21, -24, 6, 8, "#4e5c49") +
      rect(5, -24, 6, 8, "#4e5c49") +
      rect(28, -23, 7, 10, "#493d38") +
      rect(37, -23, 6, 10, "#493d38") +
      rect(26, -58, 6, 12, "#743a2b"),
  )
}
function forest(x, y, w, count, h, c, dy = 0) {
  let d = ""
  for (let i = 0; i < count; i++) {
    const l = Math.round(x + (w * i) / (count - 1)),
      base = Math.round(y + (dy * i) / (count - 1))
    const b = Math.round(h * (0.38 + 0.62 * Math.abs(Math.sin((i + 1) * 13.019 + x))))
    const a = Math.max(2, Math.round(b * 0.16))
    d += `M${l} ${base - b}l${a} ${Math.round(0.63 * b)}h-${Math.round(0.43 * a)}l${Math.round(0.8 * a)} ${Math.round(0.37 * b)}h-${Math.round(a * 2.74)}l${Math.round(0.8 * a)} -${Math.round(0.37 * b)}h-${Math.round(0.43 * a)}Z`
  }
  return path(d, c)
}
function lake(y, bottom, color) {
  let d = ""
  for (let i = 0; i < 24; i++) {
    const l = (i * 133) % 630,
      t = y + 6 + ((i * 19) % (bottom - y - 9))
    d += `M${l} ${t}h${25 + ((i * 11) % 90)}l-${15 + ((i * 9) % 85)} 3Z`
  }
  return rect(0, y, 640, bottom - y, "url(#water)") + path(d, color, 'opacity=".7"')
}
const clouds = path(
  "M-10 69H117L164 73H0ZM39 92H214L162 95H64ZM380 47H467L529 51H356ZM506 84H660V87H564ZM103 46H157L129 48H70Z",
  "#fff7d8",
  'opacity=".8"',
)
const birds = path(
  "M0 3Q11 -2 18 8Q25-3 38 0Q24 3 18 13Q11 5 0 3ZM36 19Q45 15 49 22Q54 15 61 16Q54 19 49 26Q44 20 36 19Z",
  "#20444a",
)
const car =
  path("M-19-22L-7-47H6L16-22Z", "#213f41") +
  rect(-5, -67, 6, 22, "#213f41") +
  rect(-17, -70, 36, 7, "#213f41") +
  path("M-39-19L-30-30H30L40-19L45 12L40 38L26 46H-26L-40 38L-45 12Z", "#e14325") +
  path("M-34-16H34L38 12H-38Z", "#133f4c") +
  path("M-30-13H8L-18 9H-34Z", "#b3d8cf") +
  rect(-16, -20, 4, 34, "#f8c49d") +
  rect(12, -20, 4, 34, "#f8c49d") +
  rect(-43, 17, 86, 5, "#fff1cc") +
  rect(-26, 43, 52, 5, "#163f43")
export function panorama() {
  const defs = gradient("sky", "#8fc7cc", "#ffecb8") + gradient("mist", "#eff3da", "#b7dfd5", true)
  const art =
    rect(0, 0, 1280, 230, "url(#sky)") +
    disk(975, 89, 62, "#ffe496") +
    group(613, -8, 1.3, clouds) +
    group(728, 28, 0.8, birds) +
    path(
      "M320 189L496 115L553 131L651 70L711 104L814 80L900 168L1040 79L1140 116L1300 43V234H315Z",
      "#81b2ad",
    ) +
    ridge(481, 79, 342, 138, "#6b9fa3", "#52848d") +
    ridge(666, 22, 390, 214, "#5d9397", "#396978") +
    ridge(875, 77, 298, 125, "#619095", "#356074") +
    ridge(965, 6, 377, 237, "#407382", "#254d5c") +
    path(
      "M320 164L532 117L625 157L675 155L762 186L955 163L1031 171L1168 124L1205 141L1280 126V235H320Z",
      "#3c7670",
    ) +
    forest(1109, 160, 188, 57, 33, "#265b51", -42) +
    path("M790 214L942 169L995 166L1077 173L1193 138L1280 134V235H789Z", "#8ba551") +
    path("M530 175L780 192L966 181L1037 187L1014 230H510Z", "#66bab4") +
    path("M730 195L922 193L811 197ZM663 209H909L776 212ZM850 204H964L880 207Z", "#e1e7c1") +
    path("M780 232Q871 208 968 195T1192 150L1280 176V232Z", "#b8c968") +
    path("M823 231L929 213L985 207L948 219L1036 229H1000L927 221L958 210Z", "#ffecb0") +
    cabin(1007, 198, 0.47) +
    cabin(1041, 187, 0.37, "#953b21") +
    cabin(969, 202, 0.29) +
    forest(1121, 197, 162, 32, 58, "#236052", -43) +
    path("M994 231Q1092 187 1280 165V232Z", "#1c5849") +
    forest(1185, 209, 96, 14, 117, "#123b38", -37) +
    forest(1092, 233, 196, 24, 84, "#103835", -20) +
    path("M0 0H480L563 43L609 97L680 131L729 170L810 230H0Z", "url(#mist)") +
    path("M0 215Q182 206 358 210T658 181L735 199L851 230H0Z", "#a6c490") +
    path("M0 225Q269 204 436 219L586 197L729 230H0Z", "#6d9e78") +
    forest(510, 211, 192, 36, 54, "#477d66", 20) +
    forest(612, 236, 140, 13, 76, "#235a4d", -5) +
    path("M480 230L590 205L654 217L684 215L814 230Z", "#2a6051") +
    line("M842 166L1280 -5M842 170L1280 -1", "#173e44", 1.8) +
    group(1115, 111, 0.73, car) +
    group(926, 161, 0.38, car)
  return box(1280, 230, defs, art)
}
const palette = [
  ["#4ba8b5", "#fbe6b0", "#1e7380", "#64dbc7"],
  ["#8ec5cc", "#ffeeae", "#96ad50", "#ced66f"],
  ["#f5ac7e", "#ffe3a5", "#387e85", "#83b7a1"],
  ["#78c2dc", "#fff1c7", "#227092", "#66c9c3"],
  ["#eb9c76", "#f7cc8b", "#458497", "#84b6a3"],
  ["#7cb4cd", "#f7e2bb", "#85b164", "#ced37c"],
  ["#8a9dca", "#ffc39a", "#425979", "#8894b7"],
  ["#85bfc4", "#ffe4a2", "#6a9763", "#99c65d"],
]
export function landscape(index) {
  const [sky, haze, a, b] = palette[index]
  const defs = gradient("sky", sky, haze) + gradient("water", b, a)
  const dusk = index === 4 || index === 6
  const sunny = dusk ? "#ffd1a3" : "#fff6d5"
  let art =
    rect(0, 0, 640, 360, "url(#sky)") +
    disk(
      [411, 211, 144, 400, 297, 420, 177, 407][index],
      dusk ? 126 : 80,
      dusk ? 66 : 45,
      dusk ? "#ffda89" : "#fff1bf",
    ) +
    clouds +
    ridge(
      -81,
      71 + ((index * 29) % 63),
      392,
      173,
      dusk ? "#83647a" : "#78a3aa",
      dusk ? "#544b6d" : "#4e7e8a",
      sunny,
    ) +
    ridge(
      index % 2 ? 119 : 67,
      index === 0 ? 14 : 33,
      391,
      199,
      dusk ? "#78567b" : "#547f86",
      dusk ? "#433c63" : "#29576a",
      sunny,
    ) +
    ridge(353, 76 - index * 7, 352, 172, dusk ? "#846584" : "#7399a2", dusk ? "#5b4d76" : "#416579", sunny)
  const left = path("M0 110L78 140L121 185L194 201L233 227L0 254Z", "#246c66")
  const right = path("M640 97L590 138L527 160L484 186L382 219L334 225L640 276Z", "#23565a")
  const village = (x, y) =>
    cabin(x, y, 0.72) +
    cabin(x + 72, y - 8, 0.64, "#a24827") +
    cabin(x + 127, y + 24, 0.84) +
    rect(x + 40, y - 57, 17, 58, "#fff8d7") +
    path(`M${x + 36} ${y - 57}l12 -42l12 42Z`, "#24414a") +
    disk(x + 48, y - 47, 4, "#25434a")
  if ([0, 3, 4, 6].includes(index)) {
    art += left + right + lake(219, 360, dusk ? "#ffc18e" : "#b9eacf")
    if (index === 0)
      art +=
        path("M287 276L380 273L367 287H302Z", "#e85a28") +
        path("M298 276L372 275L361 280H307Z", "#6e392e") +
        line("M310 262L353 296", "#ffe8aa", 4) +
        group(463, 60, 0.65, birds)
    if (index === 3)
      art +=
        path("M210 268H392L373 292H234Z", "#fff5d3") +
        rect(239, 246, 116, 23, "#d7402e") +
        rect(265, 226, 63, 21, "#fff5d3") +
        rect(291, 207, 12, 18, "#2f4d52") +
        line("M247 255H347M271 238H320", "#223b45", 7) +
        path("M232 293H421L357 298H266ZM329 307H489L422 311H274Z", "#bfe3d1")
    if (index === 4)
      art +=
        path("M0 160H76L193 228L278 280L380 314L441 360H0Z", "#233a4a") +
        path("M127 196L282 217L275 225L185 219Z", "#653e35") +
        line("M126 196V170L282 194V218M233 188V212M183 180V205", "#253540", 4) +
        group(352, 60, 0.92, birds)
    if (index === 6)
      art +=
        path("M48 223L198 233L245 255L280 247L315 264L420 242L481 223Z", "#685278") +
        path("M128 235L259 242L271 254L397 235L233 296Z", "#ffc8a0") +
        path("M126 251H399L268 257ZM223 274H376L292 277Z", "#435c82")
  } else {
    art += left + right + lake(208, 360, "#e5df8d") + path("M0 170Q258 223 397 268L643 164V363H0Z", "#a5bd54")
    if (index === 1) {
      art +=
        path("M0 8L89 23L157 85L150 139L195 201L164 247L3 308Z", "#326464") +
        path("M0 32L65 44L90 159L130 201L88 240L64 166Z", "#5b8f7a") +
        path("M640 16L560 49L512 97L505 137L469 168L468 209L441 249L640 273Z", "#466974") +
        path(
          "M562 60L552 121L529 154L514 216L516 232L502 253L526 234L526 203L538 161L561 127L568 56Z",
          "#e3f6ed",
        ) +
        path("M0 271L136 232L277 256L415 241L514 262L640 237V364H0Z", "#97b958") +
        village(257, 251) +
        path("M189 360L356 262L291 314L311 331L278 360Z", "#f8d283")
    }
    if (index === 2)
      art +=
        line("M0 222L642 -5M0 228L642 1", "#173a3f", 3) +
        group(361, 181, 1.4, car) +
        group(129, 217, 0.59, car)
    if (index === 5)
      art +=
        path("M0 148L190 205L335 254L643 158V364H0Z", "#b1bf58") +
        village(161, 234) +
        cabin(402, 318, 1.57) +
        cabin(536, 285, 1.12) +
        forest(201, 338, 120, 13, 53, "#145449", -24)
    if (index === 7)
      art +=
        path("M0 253L643 166V300H0Z", "#75924e") +
        line("M0 277L647 224", "#323c3a", 14) +
        `<g transform="rotate(-5 315 236)">` +
        rect(103, 201, 411, 49, "#dd4831") +
        rect(104, 194, 407, 8, "#273c41") +
        rect(103, 225, 410, 7, "#ffe5a5") +
        Array.from({ length: 15 }, (_, i) => rect(114 + i * 26, 206, 20, 16, "#213b40")).join("") +
        "</g>"
  }
  art +=
    path(
      "M0 267L67 282L173 348L225 360H0ZM640 294L539 316L498 348L447 360H640Z",
      dusk ? "#213348" : "#144c44",
    ) +
    forest(0, 303, 117, 15, 95, dusk ? "#213348" : "#144c44", 36) +
    forest(518, 353, 123, 19, 91, dusk ? "#213348" : "#144c44", -51) +
    forest(0, 370, 124, 10, index === 1 ? 116 : 183, "#0f3434", -3) +
    forest(566, 380, 84, 9, 148, "#0e3434", -14)
  return box(640, 360, defs, art)
}
