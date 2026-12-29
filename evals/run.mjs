// Does the code that answers a question reach the AI? No AI is needed to find out.
//
//   npm run eval
//
// questions.json has questions about three well-known repos, each with the line of code that answers
// it. The answers were written down before the first run. This runs the real Worker on every question,
// reads the files from GitHub like the live site does, and looks for that line in what the AI is given.
// For comparison it does the same with the files the guide reads, which are chosen without a question.

import { readFile } from 'node:fs/promises'
import { chooseFiles, fewerPaths, sourcePaths } from '../public/repo.js'
import worker from '../src/worker.js'

const set = process.argv.includes('--fresh') ? 'fresh' : 'practice'
const repos = JSON.parse(await readFile(new URL(`./${set}.json`, import.meta.url), 'utf8'))

// Every file is fetched once, however many questions need it
const real = globalThis.fetch
const kept = new Map()
globalThis.fetch = async (url, options) => {
  const key = `${url} ${options?.headers?.Range}`
  if (!kept.has(key)) kept.set(key, real(url, options).then(async (r) => ({ status: r.status, headers: r.headers.get('Content-Range'), body: await r.arrayBuffer() })))
  const { status, headers, body } = await kept.get(key)
  return new Response(body, { status, headers: headers ? { 'Content-Range': headers } : {} })
}

async function given(route, body) {
  let text = ''
  const env = {
    MODEL: 'none',
    BURST: { limit: async () => ({ success: true }) },
    STORE: { get: async () => null, put: async () => {} },
    AI: { run: async (_, input) => { text = input.messages[1].content; return { response: 'ok' } } },
  }
  const request = new Request(`https://eval.local/api/${route}`, { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify(body) })
  const { read } = await (await worker.fetch(request, env, { waitUntil() {} })).json()
  return { text, read: read ?? [] }
}

const results = []
const realError = console.error
console.error = () => {} // the pretend AI's "ok" is not a guide, and the Worker says so
for (const { repo, sha, questions } of repos) {
  const response = await real(`https://api.github.com/repos/${repo}/git/trees/${sha}?recursive=1`)
  if (!response.ok) throw new Error(`GitHub said ${response.status} for ${repo}. It allows 60 lookups an hour.`)
  const paths = fewerPaths(sourcePaths((await response.json()).tree.filter((f) => f.type === 'blob').map((f) => f.path)))
  const guide = await given('guide', { repo, sha, paths, read: chooseFiles(paths) })
  for (const { ask, file, line } of questions) {
    const { text, read } = await given('ask', { repo, sha, paths, question: ask, read: chooseFiles(paths, { question: ask, limit: 18 }) })
    results.push({ repo, ask, file, files: paths.length, read, found: text.includes(line), fileRead: read.includes(file), without: guide.text.includes(line) })
  }
}
console.error = realError

if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 1))
else {
  let repo = ''
  for (const r of results) {
    if (r.repo !== repo) console.log(`\n${repo = r.repo}, ${r.files} files`)
    console.log(`  ${r.found ? 'found ' : 'MISSED'}  ${r.ask}  (${r.file}${r.found ? '' : r.fileRead ? ', wrong part' : ', not read'})`)
  }
  const count = (key) => results.filter((r) => r[key]).length
  console.log(`\nThe answer reached the AI for ${count('found')} of ${results.length} questions.`)
  console.log(`With the guide's files, chosen without the question: ${count('without')} of ${results.length}.`)
}
