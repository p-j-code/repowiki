// The metro map: stations are parts of the repo, lines are what passes between
// them. The text of every line is also written under its station, so the
// drawing is a help and never the only way to read it.

const COLOURS = ['#e4312b', '#0a7cff', '#00a05a', '#f08a00', '#9b51c9', '#00a3b4', '#d6478f', '#8a7a00', '#7a5a43']
const SVG = 'http://www.w3.org/2000/svg'
export const colourOf = (index) => COLOURS[index % COLOURS.length]

/** Give every link a lane, so lines that run side by side never overlap. */
export function planLines(parts, links) {
  const at = new Map(parts.map((p, i) => [p.id, i]))
  const lines = links.map((l) => {
    const from = at.get(l.from)
    const to = at.get(l.to)
    return { from, to, top: Math.min(from, to), end: Math.max(from, to), lane: 0 }
  })
  const placed = []
  for (const line of [...lines].sort((a, b) => (a.end - a.top) - (b.end - b.top) || a.top - b.top)) {
    while (placed.some((p) => p.lane === line.lane && Math.max(p.top, line.top) < Math.min(p.end, line.end))) line.lane++
    placed.push(line)
  }
  // Where each line meets each station: lines from above first, inner lanes
  // nearest the join, so they fan out without crossing.
  const ports = parts.map((_, i) => [
    ...lines.filter((l) => l.end === i).sort((a, b) => a.lane - b.lane),
    ...lines.filter((l) => l.top === i).sort((a, b) => b.lane - a.lane),
  ])
  return { lines, ports, lanes: Math.max(0, ...lines.map((l) => l.lane + 1)) }
}

function shape(name, attributes) {
  const node = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  return node
}

export function drawMap(box, parts, links) {
  const { lines, ports, lanes } = planLines(parts, links)
  const narrow = box.clientWidth < 520
  const gap = narrow ? 9 : 15
  const step = 12
  const inner = narrow ? 26 : 34 // room for a bend and an arrowhead
  const x = Math.max(0, lanes - 1) * gap + inner + 4
  box.style.setProperty('--gutter', `${x + 14}px`)

  const top = box.getBoundingClientRect().top
  const middle = [...box.querySelectorAll('.station h3')].map((h, i) => {
    const r = h.getBoundingClientRect()
    return r.top - top + Math.max(r.height / 2, ((ports[i].length - 1) * step) / 2 + 9)
  })
  const portY = (station, line) => middle[station] + (ports[station].indexOf(line) - (ports[station].length - 1) / 2) * step

  const svg = shape('svg', { width: x + 14, height: box.clientHeight, 'aria-hidden': 'true' })
  for (const line of lines) {
    const colour = colourOf(line.from)
    const lane = x - inner - line.lane * gap
    const y1 = portY(line.from, line)
    const y2 = portY(line.to, line)
    const r = Math.min(8, Math.abs(y2 - y1) / 2) * Math.sign(y2 - y1)
    const data = { 'data-from': line.from, 'data-to': line.to }
    svg.append(shape('path', { ...data, fill: 'none', stroke: colour, d: `M${x} ${y1}H${lane + 8}L${lane} ${y1 + r}V${y2 - r}L${lane + 8} ${y2}H${x - 14}` }))
    svg.append(shape('path', { ...data, fill: colour, d: `M${x - 18} ${y2 - 6}L${x - 8} ${y2}L${x - 18} ${y2 + 6}Z` }))
  }
  middle.forEach((y, i) => {
    const tall = Math.max(0, ports[i].length - 1) * step
    svg.append(shape('rect', { class: 'stop', x: x - 7, y: y - tall / 2 - 7, width: 14, height: tall + 14, rx: 7 }))
  })
  box.querySelector('svg')?.remove()
  box.prepend(svg)
}

/** Fade the lines that don't touch the station being looked at. */
export function focusStation(box, index) {
  for (const p of box.querySelectorAll('svg path')) {
    p.classList.toggle('dim', index !== null && p.dataset.from !== String(index) && p.dataset.to !== String(index))
  }
}
