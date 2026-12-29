import { chooseFiles, fewerPaths, inRepo, parseRepo, readFacts, sourcePaths } from '/repo.js'
import { colourOf, drawMap, focusStation } from '/map.js'

const $ = (selector) => document.querySelector(selector)
const status = $('#status')
const page = $('#guide')
let current = 0
let redraw = () => {}

const MESSAGE = {
  bad_name: 'That doesn\'t look like a GitHub repo. Use owner/repo, for example expressjs/express.',
  no_repo: 'GitHub has no public repo with that name. Check the spelling. Private repos don\'t work here.',
  empty: 'That repo has no source files to read.',
  github_limit: 'GitHub only allows 60 lookups an hour from one address, and yours are used up. Try again in a while.',
  github: 'GitHub didn\'t answer. Try again in a moment.',
  unreadable: 'The main files in that repo couldn\'t be read.',
  slow_down: 'That was a lot of requests at once. Wait a minute, then try again.',
  daily_share: 'You\'ve used today\'s share of the free AI. It starts again tomorrow.',
  resting: 'The free AI has been used up for today. It starts again at midnight UTC.',
  ai_failed: 'The AI didn\'t give a usable answer this time. Try again in a moment.',
  other: 'Something went wrong here. Try again in a moment.',
}
const say = (code) => MESSAGE[code] ?? MESSAGE.other

class Trouble extends Error { constructor(code) { super(code); this.code = code } }

function el(name, props = {}, ...children) {
  const node = Object.assign(document.createElement(name), props)
  node.append(...children.flat().filter((c) => c || c === 0))
  return node
}

function show(text, busy = false) {
  status.textContent = text
  status.classList.toggle('busy', busy)
}

async function github(path) {
  let response
  try { response = await fetch(`https://api.github.com/repos/${path}`) } catch { throw new Trouble('github') }
  if (response.status === 404 || response.status === 451) throw new Trouble('no_repo')
  if (response.status === 409) throw new Trouble('empty')
  if (response.status === 403 || response.status === 429) throw new Trouble('github_limit')
  if (!response.ok) throw new Trouble('github')
  return response.json()
}

async function api(route, body) {
  let response
  try {
    response = await fetch(`/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch { throw new Trouble('other') }
  const reply = await response.json().catch(() => ({ error: 'other' }))
  if (reply.error) throw new Trouble(reply.error)
  return reply
}

const fileUrl = (repo, path) =>
  `https://github.com/${repo.name}/${path.endsWith('/') ? 'tree' : 'blob'}/${repo.sha}/${path.split('/').map(encodeURIComponent).join('/')}`
const fileLink = (repo, path) => el('a', { className: 'path', href: fileUrl(repo, path), textContent: path })

/**
 * What GitHub says about a repo, remembered for ten minutes in this tab.
 * GitHub allows 60 lookups an hour, and each repo needs two.
 */
async function lookUp(name) {
  const key = `repo:${name.toLowerCase()}`
  try {
    const saved = JSON.parse(sessionStorage.getItem(key))
    if (saved && Date.now() - saved.at < 600_000) return saved.repo
  } catch { /* storage is off or damaged: ask GitHub */ }
  const [about, tree] = await Promise.all([github(name), github(`${name}/git/trees/HEAD?recursive=1`)])
  const paths = sourcePaths(tree.tree.filter((f) => f.type === 'blob').map((f) => f.path))
  if (!paths.length) throw new Trouble('empty')
  const licence = about.license?.spdx_id
  const repo = {
    name: about.full_name, sha: tree.sha, paths, count: `${paths.length.toLocaleString('en')}${tree.truncated ? '+' : ''}`,
    about: about.description ?? '', stars: about.stargazers_count, licence: licence && licence !== 'NOASSERTION' ? licence : '',
  }
  try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), repo })) } catch { /* full or off: fine without */ }
  return repo
}

/** Plain text with `code`, **bold** and lists. Everything is added as text, never as HTML. */
function prose(text, repo) {
  const box = el('div', { className: 'prose' })
  const inline = (line) => line.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((bit) => {
    if (/^\*\*.+\*\*$/.test(bit)) return el('b', { textContent: bit.slice(2, -2) })
    if (!/^`.+`$/.test(bit)) return bit
    const word = bit.slice(1, -1)
    const path = inRepo(repo.paths, word)
    return path ? fileLink(repo, path) : el('code', { textContent: word })
  })
  let bullets = null
  for (const line of text.split(/\n+/).map((l) => l.trim()).filter(Boolean)) {
    const item = line.match(/^([-*]|\d+\.)\s+(.*)/)
    if (item) {
      const kind = /\d/.test(item[1]) ? 'OL' : 'UL'
      if (bullets?.tagName !== kind) box.append(bullets = el(kind))
      bullets.append(el('li', {}, inline(item[2])))
    } else {
      bullets = null
      box.append(el('p', {}, inline(line)))
    }
  }
  return box
}

const section = (title, ...children) => el('section', {}, el('h2', { textContent: title }), ...children)

function readList(repo, read) {
  return el('details', {},
    el('summary', { textContent: `Read ${read.length} of ${repo.count} source files` }),
    el('ul', {}, read.map((path) => el('li', {}, fileLink(repo, path)))))
}

function mapSection(repo, { parts, links }) {
  const box = el('ol', { className: 'map' })
  const index = new Map(parts.map((p, i) => [p.id, i]))
  parts.forEach((part, i) => {
    const out = links.filter((l) => l.from === part.id)
    const station = el('li', { className: 'station' },
      el('h3', { textContent: part.name }),
      fileLink(repo, part.path),
      part.does && el('p', { textContent: part.does }),
      out.length > 0 && el('ul', {}, out.map((l) => {
        const dash = el('span', { className: 'dash' })
        dash.style.background = colourOf(i)
        return el('li', {}, dash, el('span', {}, 'to ', el('b', { textContent: parts[index.get(l.to)].name }), l.what && `: ${l.what}`))
      })))
    station.addEventListener('pointerenter', () => focusStation(box, i))
    station.addEventListener('pointerleave', () => focusStation(box, null))
    box.append(station)
  })
  redraw = () => { if (box.isConnected) { drawMap(box, parts, links); drawMap(box, parts, links) } }
  return section('How it fits together', box)
}

function askSection(repo, turn) {
  const answers = el('ol', { className: 'answers' })
  const input = el('input', { id: 'question', maxLength: 400, required: true, autocomplete: 'off', placeholder: 'How does…' })
  const button = el('button', { textContent: 'Ask' })
  const form = el('form', { className: 'row' }, el('label', { htmlFor: 'question', textContent: 'Your question' }), input, button)
  const ask = async (question) => {
    button.disabled = true
    const reply = el('div', { textContent: 'Reading the files…' })
    reply.setAttribute('role', 'status')
    answers.prepend(el('li', {}, el('h3', { textContent: question }), reply))
    try {
      const { answer, read } = await api('ask', { ...repo.request, question, read: chooseFiles(repo.request.paths, { question, limit: 18 }) })
      reply.replaceChildren(prose(answer, repo), readList(repo, read))
      input.value = ''
    } catch (error) { reply.textContent = say(error.code) }
    if (turn === current) button.disabled = false
  }
  form.addEventListener('submit', (event) => { event.preventDefault(); if (input.value.trim()) ask(input.value.trim()) })
  const quick = ['How do I run it on my computer?', 'Where does the main work start?', 'How is it tested?']
    .map((text) => el('button', { type: 'button', textContent: text, onclick: () => { if (!button.disabled) ask(text) } }))
  return section('Ask about the code', form, el('div', { className: 'quick' }, quick), answers)
}

function draw(repo, { commands, guide, read, trouble }, turn) {
  const { languages, folders } = readFacts(repo.paths)
  const fact = (value, label) => el('li', {}, el('b', { textContent: value }), ` ${label}`)
  page.replaceChildren(...[
    el('header', {},
      el('h1', {}, el('a', { href: `https://github.com/${repo.name}`, textContent: repo.name })),
      el('p', { className: 'tagline', textContent: guide?.tagline || repo.about }),
      el('ul', { className: 'facts' },
        languages.length > 0 && el('li', {}, el('b', { textContent: languages.slice(0, 3).map((l) => l.name).join(', ') })),
        fact(repo.count, 'source files'),
        repo.stars > 0 && fact(repo.stars.toLocaleString('en'), repo.stars === 1 ? 'star' : 'stars'),
        repo.licence && el('li', { textContent: `${repo.licence} licence` }),
        el('li', {}, 'version ', el('code', { textContent: repo.sha.slice(0, 7) }))),
      !guide && el('p', { className: 'note', textContent: `${say(trouble)} Here is what the repo itself says.` })),
    guide && section('What it is', prose(guide.overview, repo), readList(repo, read)),
    guide && mapSection(repo, guide),
    !guide && folders.length > 0 && section('Main folders', el('ul', { className: 'folders' }, folders.map((f) =>
      el('li', {}, fileLink(repo, `${f.name}/`), el('span', { textContent: `${f.count} ${f.count === 1 ? 'file' : 'files'}` }))))),
    commands.length > 0 && section('Set it up', el('pre', { textContent: commands.join('\n') })),
    guide?.start.length > 0 && section('Read these first', el('ol', { className: 'start' }, guide.start.map((s) =>
      el('li', {}, el('div', {}, fileLink(repo, s.path), el('p', { textContent: s.why })))))),
    !guide && section('Files to open first', el('ol', { className: 'start' }, read.slice(0, 6).map((p) => el('li', {}, el('div', {}, fileLink(repo, p)))))),
    guide && askSection(repo, turn),
  ].filter(Boolean))
  page.hidden = false
  redraw()
}

async function open(input) {
  const turn = ++current
  const name = parseRepo(input)
  redraw = () => {}
  page.hidden = true
  $('#repo').value = name ?? input
  document.body.classList.toggle('compact', Boolean(name))
  if (!name) return show(say('bad_name'))
  document.title = `${name} · RepoWiki`
  try {
    show('Finding the repo…', true)
    const repo = await lookUp(name)
    if (turn !== current) return
    const paths = fewerPaths(repo.paths)
    repo.request = { repo: repo.name, sha: repo.sha, about: repo.about, paths, read: chooseFiles(paths) }
    show('Reading its main files and writing the guide. This can take up to a minute.', true)
    const result = await api('guide', repo.request)
    if (turn !== current) return
    show('')
    draw(repo, result, turn)
  } catch (error) {
    if (turn !== current) return
    if (!error.code) console.error(error)
    show(say(error.code))
    document.body.classList.remove('compact')
  }
}

const fromAddress = () => location.pathname.slice(1)
function visit() {
  if (fromAddress()) return open(fromAddress())
  current++
  page.hidden = true
  show('')
  document.body.classList.remove('compact')
  document.title = 'RepoWiki: a map of any GitHub repo'
}
function go(input) {
  const name = parseRepo(input)
  if (!name) return open(input)
  history.pushState(null, '', `/${name}`)
  open(name)
}

$('#find').addEventListener('submit', (event) => { event.preventDefault(); go($('#repo').value) })
$('.examples').addEventListener('click', (event) => {
  const link = event.target.closest('a')
  if (!link || event.metaKey || event.ctrlKey) return
  event.preventDefault()
  go(link.textContent)
})
addEventListener('popstate', visit)
let wait
addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(() => redraw(), 120) })
visit()
