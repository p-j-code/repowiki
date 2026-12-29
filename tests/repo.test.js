import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bestPieces, chooseFiles, fewerPaths, inRepo, MAX_PATHS, parseRepo, rankPieces, readCommands, readFacts, sourcePaths, splitCode } from '../public/repo.js'

test('recognises the ways people write a repo', () => {
  for (const input of ['expressjs/express', ' expressjs/express ', 'https://github.com/expressjs/express', 'github.com/expressjs/express/tree/master/lib', 'git@github.com:expressjs/express.git', 'https://www.github.com/expressjs/express.git?tab=readme']) {
    assert.equal(parseRepo(input), 'expressjs/express', input)
  }
})

test('turns away anything else', () => {
  for (const input of ['', null, 'express', 'https://gitlab.com/a/b', 'a/..', 'either/or question', '<b>/x', 'a/b\nc']) {
    assert.equal(parseRepo(input), null, String(input))
  }
})

test('leaves out images, builds and other people\'s code', () => {
  assert.deepEqual(sourcePaths(['src/a.js', 'node_modules/x/a.js', 'docs/shot.png', 'web/dist/a.js', 'a.min.js', 'README.md']), ['src/a.js', 'README.md'])
})

test('keeps the shallow files of a very large repo', () => {
  const deep = Array.from({ length: MAX_PATHS + 50 }, (_, i) => `a/b/c/d/${i}.js`)
  const kept = fewerPaths([...deep, 'README.md', 'src/index.js'])
  assert.equal(kept.length, MAX_PATHS)
  assert.ok(kept.includes('README.md') && kept.includes('src/index.js'))
})

const paths = ['README.md', 'package.json', 'package-lock.json', 'src/index.js', 'src/billing/invoice.js', 'src/authMiddleware.js', 'src/util/deep/er/thing.js', 'tests/index.test.js', 'Dockerfile']

test('reads the readme, manifest and entry point first, and never a lock file', () => {
  const chosen = chooseFiles(paths)
  assert.deepEqual(chosen.slice(0, 3), ['README.md', 'package.json', 'src/index.js'])
  assert.ok(!chosen.includes('package-lock.json'))
})

test('a question pulls in the files it is about', () => {
  assert.ok(chooseFiles(paths, { question: 'How are invoices made?', limit: 3 }).includes('src/billing/invoice.js'))
  assert.ok(chooseFiles(paths, { question: 'where is auth checked', limit: 3 }).includes('src/authMiddleware.js'))
  assert.ok(chooseFiles(paths, { question: 'How is it tested?', limit: 4 }).includes('tests/index.test.js'))
})

test('a question keeps the main code and leaves examples for last', () => {
  const repo = ['Readme.md', 'package.json', 'index.js', 'lib/application.js', 'lib/request.js', 'examples/route-map/index.js', 'examples/route-separation/index.js', 'test/Route.js', 'test/app.route.js', 'lib/view.js']
  const chosen = chooseFiles(repo, { question: 'How does a request find the right route?', limit: 8 })
  assert.equal(chosen[0], 'lib/request.js')
  assert.ok(chosen.includes('lib/application.js') && chosen.includes('index.js'))
})

test('pieces add up to the whole file, and begin where something new begins', () => {
  const code = Array.from({ length: 60 }, (_, i) => `function part${i}() {\n  return ${i}\n${'  // more\n'.repeat(i)}}\n`).join('\n')
  for (const text of [code, 'short', 'x'.repeat(5000), 'a\n\n\nb\r\n\r\nc', '']) {
    const pieces = splitCode(text)
    assert.equal(pieces.map((p) => p.text).join(''), text)
    pieces.forEach((p) => assert.equal(text.slice(p.at, p.at + p.text.length), p.text))
  }
  const pieces = splitCode(code)
  assert.ok(pieces.length > 5 && pieces.every((p) => p.text.length <= 1500 && p.text.startsWith('function part')))
})

const filler = 'const filler = 1\n'.repeat(800)
const long = { path: 'src/server.js', text: `${filler}\nfunction route(request) { return router.handle(request) }\n\n${filler}` }

test('a question finds the piece it is about, however far down it is', () => {
  assert.ok(rankPieces([long], 'How does a request find its route?')[0].text.includes('function route(request)'))
  const [file] = bestPieces([long], 'How does a request find its route?', { room: 3000 })
  assert.ok(file.cut && file.text.length <= 3000 && file.text.includes('function route(request)'))
  assert.ok(bestPieces([long], 'nothing like it', { room: 3000 })[0].text.startsWith('const filler'))
})

test('a rare word counts for more than one that is everywhere, and making a thing for more than using it', () => {
  const [common, rare] = [{ path: 'a.js', text: 'app app app app app app' }, { path: 'b.js', text: 'app cookie' }]
  assert.equal(rankPieces([common, rare, { path: 'c.js', text: 'app' }], 'app cookie')[0].text, rare.text)
  const files = [{ path: 'a.js', text: 'redirect(one); redirect(two)' }, { path: 'b.js', text: 'function redirect(url) {}' }]
  assert.equal(rankPieces(files, 'redirect')[0].file, 1)
})

test('the start of the main files goes along, and pieces stay in order', () => {
  const readme = { path: 'README.md', text: 'About this project' }
  const files = bestPieces([long, readme], 'route', { room: 3000, always: ['README.md'] })
  assert.deepEqual(files.map((f) => f.path), ['src/server.js', 'README.md'])
  const twice = { path: 'x.js', text: `function route() {}\n\n${filler}\nfunction routeAgain() {}\n` }
  assert.match(bestPieces([twice], 'route', { room: 3000 })[0].text, /^function route\(\)[\s\S]*\n\[\.\.\.\]\n[\s\S]*routeAgain/)
})

test('counts languages and folders', () => {
  const facts = readFacts(paths)
  assert.deepEqual(facts.languages, [{ name: 'JavaScript', count: 5 }])
  assert.deepEqual(facts.folders[0], { name: 'src', count: 4 })
})

test('commands come from the repo\'s own manifest', () => {
  const manifest = { path: 'package.json', text: '{"scripts":{"test":"x","dev":"y","deploy":"z"}}' }
  assert.deepEqual(readCommands(['package.json', 'pnpm-lock.yaml'], [manifest]), ['pnpm install', 'pnpm run dev', 'pnpm run test'])
  assert.deepEqual(readCommands(['package.json'], [{ path: 'package.json', text: '{ broken' }]), ['npm install'])
  assert.deepEqual(readCommands(['notes.txt'], []), [])
})

test('knows which paths are real', () => {
  assert.equal(inRepo(paths, './src/index.js'), 'src/index.js')
  assert.equal(inRepo(paths, 'src/billing'), 'src/billing/')
  assert.equal(inRepo(paths, 'src/bill'), null)
  assert.equal(inRepo(paths, ''), null)
})
