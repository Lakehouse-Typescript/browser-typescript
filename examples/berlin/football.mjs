// Truncate an icosahedron, then project its edges onto a sphere.
// The five edges around each original vertex form a dark leather panel.
function unit(v) {
  const scale = Math.hypot(...v)
  return v.map((x) => x / scale)
}
const blend = (v, w, t) => unit(v.map((x, i) => x * (1 - t) + w[i] * t))
const point = ([x, y]) => [250 + 245 * x, 250 + 245 * y].map((n) => n.toFixed(2)).join(" ")
function rotate([x, y, z]) {
  const a = -0.3,
    b = 0.18
  const u = x * Math.cos(a) + z * Math.sin(a)
  const v = -x * Math.sin(a) + z * Math.cos(a)
  return [u, y * Math.cos(b) - v * Math.sin(b), y * Math.sin(b) + v * Math.cos(b)]
}
function vertices() {
  const ring = Array.from({ length: 5 }, (_, i) => {
    const a = (2 * Math.PI * i) / 5 - 1.15
    return unit([2 * Math.cos(a), 2 * Math.sin(a), 1])
  })
  const front = [[0, 0, 1], ...ring]
  return [...front, ...front.map((p) => p.map((x) => -x))].map(rotate)
}
function arc(start, end) {
  return Array.from({ length: 14 }, (_, i) => blend(start, end, i / 14))
}
function visible(polygon) {
  // A panel that crosses the horizon follows the limb of the ball.
  if (!polygon.some((p) => p[2] >= 0)) return ""
  const contour = polygon.map((p) => point(p[2] < 0 ? unit([p[0], p[1], 0]) : p))
  return "M" + contour.join("L") + "Z"
}
function panels() {
  const corners = vertices()
  const seams = [],
    patches = []
  corners.forEach((v, index) => {
    const neighbors = corners.filter((w) => {
      const d = Math.hypot(...v.map((x, j) => x - w[j]))
      return d > 0 && d < 1.1
    })
    const angle = ([x, y, z]) => Math.atan2(y - (z * v[1]) / v[2], x - (z * v[0]) / v[2])
    neighbors.sort((a, b) => angle(a) - angle(b))
    const panel = neighbors.map((w) => blend(v, w, 1 / 3))
    patches.push(visible(panel.flatMap((p, i) => arc(p, panel[(i + 1) % 5]))))
    neighbors.forEach((w, i) => {
      if (corners.indexOf(w) < index) return
      const end = blend(w, v, 1 / 3)
      const points = [...arc(panel[i], end), end].filter((p) => p[2] >= 0)
      if (points.length) seams.push("M" + points.map(point).join("L"))
    })
  })
  const lines = seams.join("")
  return `<path d="${lines}" fill="none" stroke="#516a95" stroke-width="5.6" stroke-opacity=".39"/>
    <path d="${lines}" fill="none" stroke="#0a2454" stroke-width="1.8"/>
    <path d="${patches.join("")}" fill="url(#ink)" stroke="#061837" stroke-width="3" stroke-linejoin="round"/>`
}
function shade() {
  let dots = ""
  for (let y = 0; y < 500; y += 6)
    for (let x = (y % 12) / 2; x < 500; x += 6) {
      const dx = (x - 250) / 245,
        dy = (y - 250) / 245,
        r = dx * dx + dy * dy
      const a = 0.93 * dy + 0.55 * dx + 0.45 * r - 0.42
      if (r > 0.988 || a < 0) continue
      const h = Math.min(2.4, 0.15 + 2.55 * a).toFixed(1)
      dots += `M${x} ${y}l${h} ${h}-${h} ${h}-${h}-${h}Z`
    }
  return `<path d="${dots}" fill="#021959" fill-opacity=".29"/>`
}
export function football() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 500 500">
  <defs>
    <radialGradient id="leather" cx=".28" cy=".21" r=".82">
      <stop stop-color="#fffef0"/><stop offset=".48" stop-color="#fff8d9"/>
      <stop offset=".67" stop-color="#dfe6d9"/><stop offset=".76" stop-color="#a7cae0"/>
      <stop offset=".81" stop-color="#72a9dc"/><stop offset=".91" stop-color="#2750a5"/><stop offset="1" stop-color="#10337e"/>
    </radialGradient>
    <radialGradient id="ink" cx=".3" cy=".16" r=".72">
      <stop stop-color="#1d5296"/><stop offset=".36" stop-color="#092b5d"/><stop offset=".85" stop-color="#051436"/>
    </radialGradient>
  </defs>
  <circle cx="250" cy="250" r="246" fill="url(#leather)" stroke="#061d59" stroke-width="5"/>
  ${panels()}${shade()}
  <path d="M37 157 Q78 63 169 33 Q92 70 37 157" fill="#ffffff"/>
  <path d="M58 401 A245 245 0 0 0 493 273 Q442 491 242 489 Q141 486 58 401" fill="#7fccf0" fill-opacity=".54"/>
  <circle cx="250" cy="250" r="245" fill="none" stroke="#061c55" stroke-width="3"/>
  </svg>`
}
