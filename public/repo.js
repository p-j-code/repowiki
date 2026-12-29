// What RepoWiki knows about a repo without any AI: how to recognise one, which
// files are worth reading, and the plain facts in them. Shared by the page and
// the Worker.

const NAME = /^[\w.-]{1,100}$/

/** Accepts owner/repo or a github.com address. Returns null for anything else. */
export function parseRepo(input) {
  const text = String(input ?? '').trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
  const [owner, rawName] = text.split(/[/?#\s]/)
  const name = rawName?.replace(/\.git$/i, '')
  if (!NAME.test(owner ?? '') || !NAME.test(name ?? '') || /^\.+$/.test(name)) return null
  // A bare word pair such as "either/or question" is not a repo.
  if (/\s/.test(text)) return null
  return `${owner}/${name}`
}

const SKIP_FOLDER = /(^|\/)(node_modules|bower_components|dist|build|out|vendor|third_party|coverage|__pycache__|\.?venv|target|Pods|\.git|\.next|\.turbo|\.idea|\.vscode)\//i
const SKIP_FILE = /\.(png|jpe?g|gif|webp|avif|svg|ico|pdf|zip|gz|tgz|tar|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|otf|eot|glb|gltf|wasm|so|dll|dylib|exe|class|jar|pyc|min\.(js|css)|map|snap)$/i
const LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/i

export const MAX_PATHS = 800
const depth = (path) => path.split('/').length

/** Leaves out images, build output and other people's code. */
export const sourcePaths = (paths) => paths.filter((p) => !SKIP_FOLDER.test(p) && !SKIP_FILE.test(p))

/** At most MAX_PATHS of them, shallow ones first. */
export function fewerPaths(paths) {
  if (paths.length <= MAX_PATHS) return paths
  return paths.map((p, i) => [p, i]).sort((a, b) => depth(a[0]) - depth(b[0]) || a[1] - b[1])
    .slice(0, MAX_PATHS).map(([p]) => p).sort()
}

const MANIFEST = /^(package\.json|pyproject\.toml|requirements\.txt|setup\.py|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|composer\.json|Gemfile|pubspec\.yaml|deno\.jsonc?)$/i
const FIRST = [
  /^readme(\.\w+)?$/i,
  MANIFEST,
  /^(docs?\/)?(architecture|design|overview)\.\w+$/i,
  /^(src|lib|app|cmd|server|cli)?\/?(index|main|app|server|cli|__main__|__init__|mod|lib)\.\w+$/i,
  /(^|\/)(src|lib|app|server|cli)\/(index|main|app|server|cli|__main__|routes?|config|types)\.\w+$/i,
  /^(dockerfile|docker-compose\.ya?ml|compose\.ya?ml|makefile|wrangler\.(toml|jsonc?)|\.env\.example)$/i,
  /(^|\/)(index|main|app|server|cli|__init__)\.\w+$/i,
]
const CODE = /\.(m?[jt]sx?|cjs|py|go|rs|rb|java|kt|swift|php|cs|cpp|cc|c|h|hpp|ex|exs|clj|scala|vue|svelte|dart|lua|sh|sql)$/i
const PROSE = /\.(md|mdx|rst|txt|ya?ml|toml|json|html?|css|scss)$/i
const SIDE = /(^|\/)(tests?|__tests__|spec|examples?|fixtures?|benchmarks?|docs?|\.github)\/|\.(test|spec)\./i

const STOP = new Set('the and for with what where which how does this that are from into code file files work works repo project use used using when why can you explain about there find right make made need happen happens'.split(' '))
export const words = (text) => [...new Set(String(text).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)))]

/** "posting", "posters" and "posted" all become "post". */
const stem = (word) => { const short = word.replace(/(ings?|ers?|ures?|ed|es|s)$/, ''); return short.length >= 4 ? short : word }

/** How well a file's name fits the question: 0 when it doesn't. */
function nameFit(path, terms) {
  const parts = words(path.replace(/([a-z])([A-Z])/g, '$1 $2'))
  let fit = 0
  for (const t of terms) {
    if (parts.includes(t)) fit += 55
    else if (t.length > 3 && parts.some((w) => w.startsWith(stem(t)))) fit += 40
  }
  return fit
}

/** How likely a file is to explain the repo, from its name and place alone. */
function importance(path) {
  const tier = FIRST.findIndex((r) => r.test(path))
  const base = tier >= 0 ? 60 - tier * 6 : CODE.test(path) ? 14 : PROSE.test(path) ? 2 : -20
  return base - depth(path) * 2 - (SIDE.test(path) ? 20 : 0)
}

const inOrder = (paths, score) => paths.map((p) => [p, score(p)]).filter(([, s]) => s > -12)
  .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([p]) => p)

/**
 * The files to read, most useful first. For a question, half are the repo's
 * main code and half have names that match, with tests and examples last.
 */
export function chooseFiles(paths, { question = '', limit = 16 } = {}) {
  const readable = paths.filter((p) => !LOCK.test(p))
  const main = inOrder(readable, importance)
  const terms = words(question)
  if (!terms.length) return main.slice(0, limit)
  const aboutSide = /\b(test|example|sample|doc|benchmark)/i.test(question)
  const named = readable.filter((p) => nameFit(p, terms) > 0 && (aboutSide || !SIDE.test(p)))
  const best = inOrder(named, (p) => nameFit(p, terms) + importance(p)).slice(0, Math.ceil(limit / 2))
  return [...new Set([...best, ...main])].slice(0, limit)
}

/** Cuts a file into pieces of up to about 1,500 characters, where a new top-level part begins if possible. */
export function splitCode(text, size = 1500) {
  const pieces = []
  let start = 0
  let end = 0
  let edge = 0 // the last good place to cut
  while (end < text.length) {
    const next = text.indexOf('\n', end) + 1 || text.length
    // A line that isn't indented, after an empty one, begins something new
    if (end > start && /\S/.test(text[end]) && text[end - 1] === '\n' && (end < 2 || text[end - 2] === '\n')) edge = end
    if (next - start > size && end > start) {
      const at = edge > start + size / 4 ? edge : end
      pieces.push({ at: start, text: text.slice(start, at) })
      start = at
    }
    end = next
  }
  if (start < text.length) pieces.push({ at: start, text: text.slice(start) })
  return pieces
}

const MAKES = /^\s*(export |default |public |private |static |async |pub )*(function|class|def|func|fn|const|type|interface|struct|module|impl)\b|^\s*[\w.]+\s*=\s*(async )?(function|\()/
const K = 1.2 // how soon more of the same word stops counting
const B = 0.6 // how much a long piece is held back

/**
 * Scores every piece of every file against the question with BM25: a word counts for more when few
 * pieces have it, and for less each time it comes again. A word in the line that makes something,
 * such as `function redirect`, counts as four, and one in the file's name as two.
 */
export function rankPieces(files, question) {
  const terms = words(question).map(stem)
  const pieces = files.flatMap((file, f) => splitCode(file.text).map((piece) => ({ ...piece, file: f, counts: [], score: 0 })))
  const usual = pieces.reduce((sum, p) => sum + p.text.length, 0) / (pieces.length || 1)
  const names = files.map((f) => f.path.toLowerCase())
  for (const term of terms) {
    let having = 0
    for (const p of pieces) {
      const lower = (p.lower ??= p.text.toLowerCase())
      let count = names[p.file].includes(term) ? 2 : 0
      for (let at = lower.indexOf(term), n = 0; at >= 0 && n < 12; at = lower.indexOf(term, at + term.length), n++) {
        const line = p.text.slice(lower.lastIndexOf('\n', at) + 1, at + term.length)
        count += MAKES.test(line) ? 4 : 1
      }
      p.counts.push(count)
      if (count) having++
    }
    const rare = Math.log(1 + (pieces.length - having + 0.5) / (having + 0.5))
    const which = pieces[0]?.counts.length - 1
    for (const p of pieces) {
      const count = p.counts[which]
      if (count) p.score += (rare * count * (K + 1)) / (count + K * (1 - B + (B * p.text.length) / usual))
    }
  }
  return pieces.sort((a, b) => b.score - a.score || a.file - b.file || a.at - b.at)
}

/** The best pieces that fit in `room`, back in their own order. `always` names files whose start is kept. */
export function bestPieces(files, question, { room, always = [] }) {
  const keep = new Set()
  let left = room
  const take = (p) => { if (!keep.has(p) && p.text.length <= left) { keep.add(p); left -= p.text.length } }
  const ranked = rankPieces(files, question)
  for (const p of ranked) if (p.at === 0 && always.includes(files[p.file].path)) take(p)
  ranked.forEach(take) // pieces without any of the words come last, and only if there is room
  return files.map((file, f) => {
    const mine = [...keep].filter((p) => p.file === f).sort((a, b) => a.at - b.at)
    let text = ''
    let end = 0
    for (const p of mine) { text += (p.at > end ? '\n[...]\n' : '') + p.text; end = p.at + p.text.length }
    return { path: file.path, text, cut: file.cut || end < file.text.length || mine.length < 1 }
  }).filter((f) => f.text.trim())
}

const LANGUAGE = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript',
  py: 'Python', go: 'Go', rs: 'Rust', rb: 'Ruby', java: 'Java', kt: 'Kotlin', swift: 'Swift', php: 'PHP', cs: 'C#', c: 'C', h: 'C',
  cpp: 'C++', cc: 'C++', hpp: 'C++', ex: 'Elixir', exs: 'Elixir', scala: 'Scala', dart: 'Dart', vue: 'Vue', svelte: 'Svelte',
  sh: 'Shell', sql: 'SQL', css: 'CSS', scss: 'CSS', html: 'HTML',
}

const tally = (items) => {
  const counts = new Map()
  for (const item of items) if (item) counts.set(item, (counts.get(item) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

/** The usual commands for this kind of repo, taken from its own manifest. */
export function readCommands(paths, files) {
  const has = (name) => paths.includes(name)
  const text = (name) => files.find((f) => f.path === name)?.text ?? ''
  if (has('package.json')) {
    const tool = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm'
    let scripts = {}
    try { scripts = JSON.parse(text('package.json')).scripts ?? {} } catch { /* unreadable manifest: no scripts to show */ }
    const run = ['dev', 'start', 'build', 'test'].filter((s) => scripts[s])
    return [`${tool} install`, ...run.map((s) => `${tool} run ${s}`)]
  }
  if (has('pyproject.toml') || has('setup.py')) return ['pip install .']
  if (has('requirements.txt')) return ['pip install -r requirements.txt']
  if (has('go.mod')) return ['go build ./...', 'go test ./...']
  if (has('Cargo.toml')) return ['cargo build', 'cargo test']
  if (has('Gemfile')) return ['bundle install']
  if (has('composer.json')) return ['composer install']
  if (has('compose.yaml') || has('docker-compose.yml')) return ['docker compose up']
  return []
}

/** Counts taken straight from the file list. Nothing here is written by AI. */
export function readFacts(paths) {
  const languages = tally(paths.map((p) => LANGUAGE[p.split('.').pop().toLowerCase()])).slice(0, 5)
  const folders = tally(paths.filter((p) => p.includes('/')).map((p) => p.split('/')[0])).slice(0, 10)
  return {
    languages: languages.map(([name, count]) => ({ name, count })),
    folders: folders.map(([name, count]) => ({ name, count })),
  }
}

/** True when `path` is a file in the repo, or a folder that holds one. */
export function inRepo(paths, path) {
  const clean = String(path ?? '').replace(/^\.?\//, '').replace(/\/+$/, '')
  if (!clean) return null
  if (paths.includes(clean)) return clean
  return paths.some((p) => p.startsWith(`${clean}/`)) ? `${clean}/` : null
}
