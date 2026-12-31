import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { revise, readTree, route } from '../dist-electron/src/agent/core/lab.js'
for (const version of ['0_5', '1_0']) {
  const tree = JSON.parse(readFileSync('public/data/tree-web-' + version + '.json', 'utf8'))
  const xml =
    '<PathOfBuilding2><Build level="80"/><Tree><Spec treeVersion="' +
    version +
    '" classId="0" nodes="13828,56651"/></Tree></PathOfBuilding2>'
  const state = readTree(xml)
  const paths = Object.values(tree.nodes)
    .filter((n) => n.isJewelSocket)
    .flatMap((n) => {
      try {
        const r = route(state, tree, { targets: [String(n.id)], budget: 35 })
        return r.path.length >= 4 ? [r.path] : []
      } catch {
        return []
      }
    })
    .sort((a, b) => a.length - b.length)
  assert.ok(paths.length)
  const path = paths[0],
    jewel = path[path.length - 1]
  const start = revise(xml, { targets: [jewel], budget: path.length }, tree)
  const bound = start.xml.replace('</Spec>', '<Sockets><Socket nodeId="' + jewel + '" itemId="7"/></Sockets></Spec>')
  assert.equal(readTree(bound).jewelSockets[jewel], '7')
  assert.throws(() => revise(bound, { refunds: [jewel] }, tree), /安全/)
  assert.throws(() => revise(bound, { refunds: [path[path.length - 2]] }, tree), /断开/)
  let result = bound
  for (const allocation of [1, 2]) {
    const snapshot = readTree(result)
    assert.throws(() => route(snapshot, tree, { allocation, targets: [paths[1][paths[1].length - 1]], budget: 35 }))
    const next = paths
      .map((p) => p.slice(0, -1))
      .find((p) => {
        if (!p.length || snapshot.nodes.includes(p[p.length - 1])) return false
        try {
          return !!route(snapshot, tree, { allocation, targets: [p[p.length - 1]], budget: 35 }).path.length
        } catch {
          return false
        }
      })
    assert.ok(next)
    const copy = revise(result, { targets: [next[next.length - 1]], budget: 35, allocation }, tree)
    assert.ok(copy.path.length)
    result = copy.xml
  }
  const last = readTree(result)
  assert.ok(last.weaponSet1Nodes.length && last.weaponSet2Nodes.length)
  assert.ok(last.weaponSet1Nodes.every((n) => !last.weaponSet2Nodes.includes(n)))
  assert.equal(last.jewelSockets[jewel], '7')
  assert.deepEqual(readTree(xml).nodes, state.nodes)
  console.log(version, jewel, path.length, last.weaponSet1Nodes.length, last.weaponSet2Nodes.length)
}
