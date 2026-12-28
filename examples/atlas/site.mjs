import { readFileSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { landscape, panorama } from "./landscapes.mjs"
import { terrain } from "./map.mjs"
import { places } from "./places.mjs"
const file = (name, format = "utf8") => readFileSync(new URL(name, import.meta.url), format)
const svgSrc = (source) => "data:image/svg+xml;base64," + Buffer.from(source).toString("base64")
const glyphs = {
  bag: '<path d="M5 7h14l2 14H3L5 7ZM8 9V6a4 4 0 0 1 8 0v3"/>',
  save: '<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z"/>',
  search: '<circle cx="10" cy="10" r="7"/><path d="m15.5 15.5 5 5"/>',
  close: '<path d="M5 5l14 14M5 19 19 5"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  time: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  map: '<path d="m2 5 7-3 6 3 7-3v16l-7 3-6-3-7 3ZM9 2v16M15 5v16"/>',
  filter:
    '<path d="M3 6h4m4 0h10M3 18h10m4 0h4M3 12h10m4 0h4"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="15" cy="18" r="2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1"/>',
  days: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4"/>',
  route:
    '<circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="6" r="2.5"/><path d="M7.5 18H17a3 3 0 0 0 0-6H7a3 3 0 0 1 0-6h9.5"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  print: '<path d="M6 9V3h12v6M6 18H3V9h18v9h-3M6 14h12v7H6Z"/>',
  Lakes: '<path d="M2 10q3-4 6 0t6 0t8 0M2 16q3-4 6 0t6 0t8 0"/>',
  Hikes: '<path d="M2 19 10 5l4 7 3-5 5 12ZM7 11l3 1 2-2"/>',
  Villages: '<path d="m2 11 10-8 10 8M5 9v12h14V9M10 21v-7h4v7"/>',
  Viewpoints: '<path d="M1 12Q12-3 23 12Q12 27 1 12Z"/><circle cx="12" cy="12" r="3.5"/>',
}
function icon(key, color = "#173f36", n = 18, fill = "none") {
  return `<img class="symbol" alt="" width="${n}" height="${n}" src="${svgSrc(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="${fill}" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${glyphs[key]}</svg>`)}">`
}
function bookmark(id) {
  return `<button class="bookmark" data-save="${id}" aria-label="Save ${places.find((p) => p.id === id).name}" aria-pressed="false">${icon("save", "#164b40", 18)}${icon("save", "#ffffff", 18, "#ffffff")}</button>`
}
function cards(urls) {
  return places
    .map(
      (p, i) => `<article class="place" id="card-${p.id}">
 <button class="place-body" data-place="${p.id}">
 <img class="postcard" src="${urls[i]}" alt="">
 <span class="place-copy">
 <span class="place-kind">${p.category.slice(0, -1)}</span>
 <span class="place-title">${p.name}</span>
 <span class="place-meta">${icon("time", "#526960", 15)}${duration(p.minutes)} <span class="separator">·</span> ${p.cost ? "CHF " + p.cost : "Free"}</span>
 </span></button>
 ${bookmark(p.id)}</article>`,
    )
    .join("")
}
function duration(m) {
  return (m >= 60 ? Math.floor(m / 60) + "h " : "") + (m % 60 ? (m % 60) + " min" : "")
}
function details(urls) {
  return places
    .map(
      (p, i) => `<article id="details-${p.id}" hidden><img class="detail-art" src="${urls[i]}" alt="">
 <div class="detail-copy"><span class="kicker">${p.area}</span><h2>${p.name}</h2>
 <div class="place-meta">${p.category} &nbsp; · &nbsp; ${duration(p.minutes)} &nbsp; · &nbsp; ${p.cost ? "CHF " + p.cost : "Free"}</div>
 <p>${p.description}</p></div></article>`,
    )
    .join("")
}
function map() {
  const pins = places
    .map(
      (p) =>
        `<button class="pin" id="pin-${p.id}" data-place="${p.id}" aria-label="Open ${p.name}" style="left:${p.x}%;top:${p.y}%"><span class="disc">${icon(p.category, "#ffffff", 19)}<b></b></span><span class="pin-name">${p.name}</span></button>`,
    )
    .join("")
  return `<aside class="map-frame" aria-label="Map of places">
  <div id="map-world" role="group" aria-label="Place markers. Drag or use arrow keys to pan when zoomed."><img class="terrain" src="${svgSrc(terrain())}" alt="">
  <svg id="route-art" viewBox="0 0 600 510" preserveAspectRatio="none" width="600" height="510" aria-hidden="true"><path id="route-base" stroke="#fff8e8" fill="none" stroke-width="6" d="M0 0"/><path id="route-stroke" stroke="#dc552f" fill="none" stroke-dasharray="7 6" stroke-linecap="round" stroke-width="3.5" d="M0 0"/></svg>
  <span class="map-label town">Interlaken</span><span class="map-label range">JUNGFRAU</span>
  ${pins}</div>
  <button id="route-toggle" class="map-action" aria-pressed="true">${icon("route")}<span>Trip route</span></button>
  <div class="zoom"><button id="closer" aria-label="Zoom in">+</button><button id="farther" aria-label="Zoom out">−</button></div>
  <span class="map-note">Illustrated map</span></aside>`
}
function planner(urls) {
  return `<div class="wrap">
  <div class="trip-hero">
  <img class="panorama" src="${svgSrc(panorama())}" alt="A red gondola passing snow-capped peaks above an Alpine lake">
  <div class="trip-head"><div class="kicker country"><span class="flag">+</span>SWITZERLAND</div>
  <h1>Bernese Oberland</h1>
  <div class="trip-facts">${icon("days")} 3 days <span>·</span> <span id="stops-count"></span> <span>·</span> <span id="stops-value"></span></div>
  </div></div>
  <div class="explorer">
   <div class="catalog">
    <div class="section-title"><h2>Explore places</h2><button id="list-map" class="quiet">${icon("map")}<span>Map</span></button></div>
    <div class="search-tools"><label class="search">${icon("search", "#46685b", 21)}<input id="search" type="search" aria-label="Find a place" placeholder="Find a place or village"></label>
    <button class="quiet" id="filter-toggle" aria-expanded="false" aria-controls="filters">${icon("filter")}<span>Filters</span></button></div>
    <div id="filters" hidden><label><input id="free" type="checkbox"> Free entry</label><label><input id="short" type="checkbox"> Up to 2 hours</label><button class="text-action" data-reset>Reset</button></div>
    <div class="chip-row" aria-label="Place category">${["All", "Lakes", "Hikes", "Villages", "Viewpoints"].map((c) => `<button data-category="${c}" aria-pressed="${c === "All"}">${c}</button>`).join("")}</div>
    <div id="place-list">${cards(urls)}</div>
    <div id="no-hits" hidden><h3>No places match</h3><p>Try another name or clear your filters.</p><button class="primary" data-reset>Show all places</button></div>
   </div>${map()}
  </div></div>`
}
function schedule() {
  return `<div class="wrap">
 <div class="schedule-heading"><div><div class="kicker">BERNESE OBERLAND</div><h1>My trip</h1></div><button class="quiet" id="print-trip">${icon("print")} Print itinerary</button></div>
 <p class="schedule-summary"></p>
 <div class="day-grid">${[1, 2, 3].map((day) => `<article class="day"><h2>Day ${day}</h2><p id="day-meta-${day}"></p><div id="day-${day}"></div><button class="add-stop" data-add="${day}">+ Add a stop</button></article>`).join("")}</div>
 <div class="trip-end"><button class="quiet" data-view="plan">Explore more places</button><button class="primary" data-view="insights">View budget</button></div>
 </div>`
}
const logo = `<svg width="39" height="33" viewBox="0 0 39 33" aria-hidden="true"><circle cx="28" cy="8" r="6" fill="#de5a2c"/><path d="M0 29L15 3L22 15L25 11L38 29H30L24 21L20 27L15 17L8 29Z" fill="#125a43"/></svg>`
export function site() {
  const urls = places.map((_, i) => svgSrc(landscape(i)))
  const font = file("../space-grotesk-latin-700-normal.woff", "base64")
  const sections = [
    ["plan", planner(urls)],
    ["trip", schedule()],
    ["shop", file("shop.html")],
    ["insights", file("insights.html")],
  ]
  const names = ["planner", "shop", "insights"]
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bernese Oberland · Field Atlas</title>
<style>@font-face{font-family:Atlas;src:url(data:font/woff;base64,${font}) format("woff");font-weight:700}</style>
${names.map((n) => "<style>" + file(n + ".css") + "</style>").join("\n")}</head>
<body><header class="mast"><div class="wrap mast-inner">
<button class="brand" data-view="plan" aria-label="Field Atlas home">${logo}Field Atlas</button>
<nav aria-label="Main">${[
    ["plan", "Trip planner"],
    ["shop", "Gear shop"],
    ["insights", "Trip insights"],
  ]
    .map(([n, t]) => `<button data-view="${n}">${t}</button>`)
    .join("")}</nav>
<div class="tools"><button id="bag" aria-label="Open shopping bag">${icon("bag", "#183f34", 23)}<span id="bag-count" hidden></span></button>
<button id="my-trip" class="primary" data-view="trip">${icon("save", "#ffffff", 17)}My trip <b id="trip-count">3</b></button></div>
</div></header>
<main>${sections.map(([id, body]) => `<section id="${id}" class="view"${id === "plan" ? "" : " hidden"}>${body}</section>`).join("")}</main>
<div id="place-detail" class="overlay" hidden>
 <div class="detail-panel" role="dialog" aria-modal="true" aria-label="Place details">
 <button id="dismiss" aria-label="Close details">${icon("close")}</button>${details(urls)}
 <div class="detail-actions"><b>Choose a day</b><div class="day-picker">${[1, 2, 3].map((day) => `<button data-day="${day}">Day ${day}</button>`).join("")}</div>
 <button class="primary" id="assign">Add to trip</button><button class="text-action" id="drop">Remove from trip</button></div></div>
</div>
<footer class="site-foot wrap"><span>Field Atlas</span><span>Illustrated trip planner · Sample routes and prices in CHF</span></footer>
<div id="notice" role="status" aria-live="polite" hidden></div>
<div class="print" id="print"></div>
<script>window.atlasPlaces=${JSON.stringify(places)}</script>
${names.map((n) => "<script>" + file(n + ".js") + "</script>").join("\n")}
<script>window.atlas.start()</script></body></html>`
}
export async function build(dir = "build/atlas") {
  await mkdir(dir, { recursive: true })
  const out = resolve(dir, "index.html")
  await writeFile(out, site())
  return pathToFileURL(out)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log((await build()).href)
