import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bestPart, chooseFiles, fewerPaths, inRepo, MAX_PATHS, parseRepo, readCommands, readFacts, sourcePaths } from '../public/repo.js'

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

test('shows the part of a long file that the question is about', () => {
  const text = `${'const filler = 1\n'.repeat(800)}function route(request) { return router.handle(request) }\n${'const more = 2\n'.repeat(800)}`
  const part = bestPart(text, ['request', 'route'], 2000)
  assert.ok(part.cut && part.text.length === 2000 && part.text.includes('function route(request)'))
  assert.deepEqual(bestPart('short', ['request'], 2000), { text: 'short', cut: false })
  assert.ok(bestPart(text, ['nothing'], 2000).text.startsWith('const filler'))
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
