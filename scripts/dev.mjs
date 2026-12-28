// Runs the page and the Worker on this computer, without a Cloudflare account.
//
//   npm run dev
//
// AI is off unless one of these is set:
//   AI_URL=http://localhost:11434/v1 AI_MODEL=...   any OpenAI-compatible server (AI_KEY if it needs one)
//   AI_REPLY=tests/fixtures/guide.json              always give this reply

import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import worker from '../src/worker.js'

const PORT = Number(process.env.PORT) || 4151
const ROOT = fileURLToPath(new URL('../public', import.meta.url))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const csp = (await readFile(join(ROOT, '_headers'), 'utf8')).match(/Content-Security-Policy: (.*)/)[1]

const store = new Map()
const env = {
  MODEL: process.env.AI_MODEL ?? 'local',
  BURST: { limit: async () => ({ success: true }) },
  STORE: {
    get: async (key, type) => (type === 'json' ? JSON.parse(store.get(key) ?? 'null') : store.get(key) ?? null),
    put: async (key, value) => void store.set(key, value),
  },
  AI: {
    async run(model, input) {
      if (process.env.AI_REPLY) return { response: await readFile(process.env.AI_REPLY, 'utf8') }
      if (!process.env.AI_URL) throw new Error('no AI is connected')
      const response = await fetch(`${process.env.AI_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.AI_KEY ?? 'none'}` },
        body: JSON.stringify({ model, ...input }),
      })
      if (!response.ok) throw new Error(`AI server said ${response.status}`)
      return response.json()
    },
  },
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)
  if (url.pathname.startsWith('/api/')) {
    const body = req.method === 'POST' ? await new Response(req).arrayBuffer() : undefined
    const reply = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body }), env, { waitUntil: (p) => p.catch(console.error) })
    res.writeHead(reply.status, Object.fromEntries(reply.headers))
    return res.end(await reply.text())
  }
  const file = join(ROOT, normalize(url.pathname))
  const send = (body, type) => { res.writeHead(200, { 'Content-Type': type, 'Content-Security-Policy': csp }); res.end(body) }
  try { send(await readFile(file), TYPES[extname(file)] ?? 'text/plain') } catch { send(await readFile(join(ROOT, 'index.html')), TYPES['.html']) }
}).listen(PORT, '127.0.0.1', () => console.log(`RepoWiki is on http://localhost:${PORT}`))
