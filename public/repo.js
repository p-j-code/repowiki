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
const SIDE = /(^|\/)(tests?|__tests__|spec|examples?|fixtures?|benchmarks?|docs?|\.github)\/|\.(test|spec)\./i

const STOP = new Set('the and for with what where which how does this that are from into code file files work works repo project use used using when why can you explain about there'.split(' '))
export const words = (text) => [...new Set(String(text).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)))]

/** The files to read, most useful first. A question pulls matching files up. */
export function chooseFiles(paths, { question = '', limit = 16 } = {}) {
  const terms = words(question)
  const score = (path) => {
    const tier = FIRST.findIndex((r) => r.test(path))
    let s = tier >= 0 ? 60 - tier * 6 : CODE.test(path) ? 14 : 0
    s -= depth(path) * 2
    if (SIDE.test(path)) s -= 20
    const parts = words(path.replace(/([a-z])([A-Z])/g, '$1 $2'))
    for (const t of terms) {
      if (parts.some((w) => w === t)) s += 55
      else if (t.length > 3 && parts.some((w) => w.startsWith(t.slice(0, 5)) || t.startsWith(w) && w.length > 3)) s += 40
    }
    return s
  }
  return paths.filter((p) => !LOCK.test(p)).map((p) => [p, score(p)])
    .filter(([, s]) => s > -12)
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
    .slice(0, limit).map(([p]) => p)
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
