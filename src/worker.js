// Two endpoints: POST /api/guide and POST /api/ask. Everything else is a static
// file. The page sends a repo name, a commit, its file list and which files to
// read; the Worker reads them from GitHub itself, so nobody can feed the AI
// made-up "source". Work the page can do stays there: a free Worker gets 10 ms.

import { bestPieces, chooseFiles, MAX_PATHS, parseRepo, readCommands } from '../public/repo.js'
import { answerQuestion, explainRepo } from './ai.js'

const MAX_BODY = 250_000
const MAX_FILE = 7_000 // what the AI sees of one file
const MAX_READ = 64_000 // how far a question looks into a file
const MAX_FILES = 18
const MAX_SOURCE = 44_000
const MAIN = 3 // files whose start always goes along with a question
const DAY = 86_400
const DAILY = { guide: 8, ask: 25 }

class Refusal extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code }
}

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

/** Read at most `max` bytes of a body, then stop the download. */
async function readUpTo(body, max) {
  if (!body) return { text: '', cut: false }
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  while (size <= max) {
    const { done, value } = await reader.read()
    if (done) return { text: text + decoder.decode(), cut: false }
    size += value.byteLength
    text += decoder.decode(value, { stream: true })
  }
  await reader.cancel()
  return { text: text.slice(0, max), cut: true }
}

async function readRequest(request) {
  const { text, cut } = await readUpTo(request.body, MAX_BODY)
  if (cut) throw new Refusal(413, 'too_big')
  let body
  try { body = JSON.parse(text) } catch { throw new Refusal(400, 'bad_request') }
  const repo = parseRepo(body?.repo)
  const paths = Array.isArray(body?.paths) ? body.paths : []
  const good = repo && /^[0-9a-f]{40}$/.test(body.sha ?? '') && paths.length > 0 && paths.length <= MAX_PATHS &&
    paths.every((p) => typeof p === 'string' && p.length < 300 && !/[\n\r]|(^|\/)\.{1,2}(\/|$)/.test(p))
  if (!good) throw new Refusal(400, 'bad_request')
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 400) : ''
  const read = body.read ?? chooseFiles(paths, { question })
  if (!Array.isArray(read) || !read.length || read.length > MAX_FILES || !read.every((p) => paths.includes(p))) throw new Refusal(400, 'bad_request')
  return {
    repo,
    sha: body.sha,
    paths,
    read: [...new Set(read)],
    question,
    about: typeof body.about === 'string' ? body.about.replace(/\s+/g, ' ').slice(0, 300) : '',
  }
}

/** The start of a file. Asking GitHub for only that much keeps the work small. */
async function readStart(url, max) {
  const response = await fetch(url, { headers: { Range: `bytes=0-${max - 1}`, 'Accept-Encoding': 'identity' } })
  if (!response.ok) { await response.body?.cancel(); return { text: '', cut: false } }
  if (response.status !== 206) return readUpTo(response.body, max)
  const size = Number(response.headers.get('Content-Range')?.split('/')[1])
  return { text: (await response.text()).replace(/\uFFFD+$/, ''), cut: !(size <= max) }
}

async function readFile({ repo, sha }, path, max) {
  try {
    const url = `https://raw.githubusercontent.com/${repo}/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`
    const { text, cut } = await readStart(url, max)
    return text.trim() && !text.includes('\0') ? { path, text, cut } : null
  } catch { return null }
}

/** Reads the files in order, a few at a time, until there is no room for more. */
async function readFiles(wanted) {
  const files = []
  let room = MAX_SOURCE
  for (let i = 0; i < wanted.read.length && room >= 400; i += 4) {
    const some = await Promise.all(wanted.read.slice(i, i + 4).map((path) => readFile(wanted, path, MAX_FILE)))
    for (const file of some) {
      if (!file || room < 400) continue
      const text = file.text.slice(0, room)
      files.push({ path: file.path, text, cut: file.cut || text.length < file.text.length })
      room -= text.length
    }
  }
  if (!files.length) throw new Refusal(404, 'unreadable')
  return files
}

/** For a question: look further into every file, then keep only the pieces that fit it best. */
async function readPieces(wanted) {
  const files = (await Promise.all(wanted.read.map((path) => readFile(wanted, path, MAX_READ)))).filter(Boolean)
  const best = bestPieces(files, wanted.question, { room: MAX_SOURCE, always: chooseFiles(wanted.paths, { limit: MAIN }) })
  if (!best.length) throw new Refusal(404, 'unreadable')
  return best
}

async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const visitorOf = (request) => request.headers.get('CF-Connecting-IP') ?? 'local'

/** A fair share each, so one visitor can't use up the day's free AI. */
async function takeTurn(request, env, kind) {
  const day = new Date().toISOString().slice(0, 10)
  const key = `share:${kind}:${await hash(`${day}:${visitorOf(request)}`)}`
  const used = Number(await env.STORE.get(key)) || 0
  if (used >= DAILY[kind]) throw new Refusal(429, 'daily_share')
  await env.STORE.put(key, String(used + 1), { expirationTtl: DAY })
}

/** Why the AI didn't answer: out for the day, or something else. */
function aiTrouble(error) {
  const text = String(error?.message ?? error)
  console.error(JSON.stringify({ event: 'ai_failed', message: text.slice(0, 300) }))
  return /neuron|allocation|\b(4006|3036)\b/i.test(text) ? 'resting' : 'ai_failed'
}

async function guide(request, env, ctx) {
  const wanted = await readRequest(request)
  const key = `guide:3:${await hash(JSON.stringify([env.MODEL, wanted.repo.toLowerCase(), wanted.sha, wanted.about, wanted.paths, wanted.read]))}`
  const saved = await env.STORE.get(key, 'json')
  if (saved) return json({ ...saved, saved: true })

  const files = await readFiles(wanted)
  const base = { commands: readCommands(wanted.paths, files), read: files.map((f) => f.path) }
  let trouble
  try {
    await takeTurn(request, env, 'guide')
    const result = { ...base, guide: await explainRepo(env, { ...wanted, files }) }
    ctx.waitUntil(env.STORE.put(key, JSON.stringify(result), { expirationTtl: 30 * DAY }))
    return json(result)
  } catch (error) {
    // The facts are still worth showing when the AI can't help.
    trouble = error instanceof Refusal ? error.code : aiTrouble(error)
  }
  return json({ ...base, guide: null, trouble })
}

async function ask(request, env) {
  const wanted = await readRequest(request)
  if (wanted.question.length < 3) throw new Refusal(400, 'no_question')
  await takeTurn(request, env, 'ask')
  const files = await readPieces(wanted)
  try {
    return json({ answer: await answerQuestion(env, { ...wanted, files }, wanted.question), read: files.map((f) => f.path) })
  } catch (error) {
    throw new Refusal(503, aiTrouble(error))
  }
}

const ROUTES = { '/api/guide': guide, '/api/ask': ask }

export default {
  async fetch(request, env, ctx) {
    const route = ROUTES[new URL(request.url).pathname]
    try {
      if (!route) throw new Refusal(404, 'not_found')
      if (request.method !== 'POST') throw new Refusal(405, 'post_only')
      if (request.headers.get('Sec-Fetch-Site') !== 'same-origin') throw new Refusal(403, 'not_from_here')
      const { success } = await env.BURST.limit({ key: visitorOf(request) })
      if (!success) throw new Refusal(429, 'slow_down')
      return await route(request, env, ctx)
    } catch (error) {
      if (error instanceof Refusal) return json({ error: error.code }, error.status)
      console.error(JSON.stringify({ event: 'crash', message: String(error?.message ?? error) }))
      return json({ error: 'broken' }, 500)
    }
  },
}
