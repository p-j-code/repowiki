import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planLines } from '../public/map.js'

const parts = 'abcdefgh'.split('').map((id) => ({ id }))

test('lines that run side by side never share a lane', () => {
  const links = []
  for (const from of parts) for (const to of parts) if (from !== to) links.push({ from: from.id, to: to.id })
  const { lines, lanes } = planLines(parts, links)
  for (const a of lines) for (const b of lines) {
    if (a !== b && a.lane === b.lane) assert.ok(Math.max(a.top, b.top) >= Math.min(a.end, b.end))
  }
  assert.equal(lanes, 1 + Math.max(...lines.map((l) => l.lane)))
})

test('a simple chain needs one lane', () => {
  assert.equal(planLines(parts, [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]).lanes, 1)
  assert.equal(planLines(parts, []).lanes, 0)
})
