// A schematic Swiss travel map. Successive contour rings share a ridge line.
export function terrain() {
  const contours = [
    [46, 420, 152, 194, 30],
    [322, 420, 115, 123, -30],
    [539, 412, 136, 169, -60],
    [173, 52, 152, 97, -25],
    [377, 239, 86, 50, -40],
    [553, 27, 102, 81, 25],
    [-12, 119, 103, 69, -62],
  ]
  let art = '<rect width="600" height="510" fill="#ecedda"/>'
  for (const [x, y, w, h, angle] of contours) {
    art += '<g transform="translate(' + x + " " + y + ") rotate(" + angle + ')">'
    let rings = ""
    for (let j = 14; j >= 1; j--) {
      let d = ""
      for (let i = 0; i < 64; i++) {
        const t = (i * Math.PI) / 32
        const r =
          (j +
            0.52 * Math.sin(t * 4 + x / 100) +
            0.39 * Math.cos(t * 7 + y / 90) +
            0.27 * Math.sin(t * 13 + j / 6) +
            1) /
          14
        d += (i ? "L" : "M") + Math.round(Math.sin(t) * w * r) + " " + Math.round(Math.cos(t) * h * r)
      }
      if (j === 14 || j === 9 || j === 4)
        art += '<path d="' + d + 'Z" fill="' + { 14: "#dce8cc", 9: "#cadebb", 4: "#b8d4ac" }[j] + '"/>'
      rings += d + "Z"
    }
    art += '<path d="' + rings + '" fill="none" stroke="#94b291" stroke-width=".7" opacity=".64"/></g>'
  }
  const trees = [
    [38, 126],
    [75, 385],
    [156, 257],
    [140, 312],
    [236, 55],
    [295, 201],
    [348, 263],
    [355, 319],
    [367, 423],
    [465, 195],
    [489, 295],
    [536, 446],
    [61, 40],
    [6, 238],
    [465, 41],
  ]
  for (const [x, y] of trees) {
    let d = ""
    for (let i = 1; i < 15; i++) {
      d += "M" + (x + ((i * 7) % 43)) + " " + (y + Math.floor(i / 5) * 8 + ((i * 5) % 4)) + "l-3 6h6Z"
    }
    art += '<path fill="#75a17c" opacity=".62" d="' + d + '"/>'
  }
  art += `<g stroke="#7bbfc0" fill="none"><path stroke-width="4" d="M48 197L95 184L116 185L156 171L189 176L210 158L252 153L290 121L307 119M181 172L210 191L215 221L230 260L229 280L247 311L245 330L256 382L270 390L285 444L315 510M220 237L243 245L265 243L307 288L335 295L380 277L395 291L432 294L455 326L489 340L533 396L607 423M523 74L576 64L606 44"/>
 <path stroke-width="2" d="M401 290L403 254L413 232L431 222L427 193M232 280L206 289L201 317L161 341M214 221L186 220L178 209L144 214L123 246L87 253L43 301L25 329M245 327L206 370L207 391L151 417L125 415M257 385L308 374L310 353L367 311"/></g>
 <g fill="#7bcac8" stroke="#60b0b3" stroke-width="1.6">
 <path d="M-5 88L28 108L45 138L79 156L82 174L105 182L90 199L30 220L-10 247Z"/>
 <path d="M273 138L300 110L329 99L374 71L402 75L424 61L443 63L469 46L530 35L554 45L538 73L525 76L501 90L482 91L471 103L448 106L424 119L402 120L354 142L325 143L309 156L286 152Z"/>
 <path d="M76 416L88 395L120 391L139 401L131 414L108 424L86 421Z"/>
 </g>
 <path d="M0 80L45 102L75 108L101 146L118 153L144 171L207 152L231 165L269 147L296 87L377 55L420 51L462 25L496 25L521 19L600 10M-2 271L72 235L130 188L157 164L168 137L214 93L294 -4M194 167L195 211L218 249L216 285L227 311L221 345L234 401L228 460L250 515M218 233L260 229L286 234L320 278L351 277L376 260L427 274L460 306L508 302L599 327" stroke="#ccbd99" stroke-width="7" fill="none"/>
 <path d="M0 80L45 102L75 108L101 146L118 153L144 171L207 152L231 165L269 147L296 87L377 55L420 51L462 25L496 25L521 19L600 10M-2 271L72 235L130 188L157 164L168 137L214 93L294 -4M194 167L195 211L218 249L216 285L227 311L221 345L234 401L228 460L250 515M218 233L260 229L286 234L320 278L351 277L376 260L427 274L460 306L508 302L599 327" stroke="#fffdf3" stroke-width="4.5" fill="none"/>
 <g fill="none" stroke-width="2" stroke="#fffefa"><path d="M125 181L121 199L175 224L175 276L192 304L223 315L267 313L314 348L385 397L438 450L456 515M115 199L166 190L218 170L262 166L285 177L345 158L378 161L429 134L463 134L510 106L600 97M230 172L327 233L368 229L417 270M487 299L497 229L482 218L538 169L600 176M100 222L135 260L124 326L154 350L126 396M290 131L284 75L315 41L296 0M0 347L107 273L175 262L236 301M0 348L60 399L92 391L126 402L159 469L191 484L226 454M510 310L553 278L600 280"/></g>`
  for (const [x, y] of [
    [150, 165],
    [176, 171],
    [185, 170],
    [466, 287],
    [511, 308],
    [234, 321],
    [357, 285],
    [250, 157],
    [147, 255],
    [43, 115],
    [533, 102],
    [328, 158],
  ]) {
    art +=
      '<g transform="translate(' +
      x +
      " " +
      y +
      ') rotate(-19)" fill="#c3bda4"><path d="M0 0h12v8H0ZM2 11h6v4H2ZM16 4h5v11h-5ZM-8-8h9v6h-9ZM-5 6h4v7h-4Z"/></g>'
  }
  for (const [x, y] of [
    [69, 307],
    [290, 415],
    [347, 390],
    [318, 371],
    [487, 424],
    [547, 377],
    [581, 258],
    [102, 63],
    [321, 49],
    [383, 184],
    [29, 469],
  ]) {
    art +=
      '<g transform="translate(' +
      x +
      " " +
      y +
      ')"><path d="M-10 8L0-7L10 8Z" fill="#789783"/><path d="M-5 0L0-7L5 0L1-1L-1 2L-2-1Z" fill="#fffef6"/></g>'
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="510" preserveAspectRatio="none" viewBox="0 0 600 510">' +
    art +
    "</svg>"
  )
}
