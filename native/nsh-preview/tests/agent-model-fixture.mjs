import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const directory = process.argv[2]
const fixtureMode = process.argv[3]
const draftFixture = fixtureMode === 'price-draft' || fixtureMode === 'weighted-draft'
const mark = (name) => writeFileSync(join(directory, name), 'ok')
const waitForRelease = (name, response, callback) => {
  const timer = setInterval(() => {
    if (existsSync(join(directory, name))) {
      clearInterval(timer)
      callback()
    }
  }, 30)
  response.once('close', () => clearInterval(timer))
}

const knowledgePaths = []
const articles = {
  '/us/Deflect': ['text/html', '<div class="keyword-body"><div class="ItemRareSeparator"></div>Deflection Rating reduces the damage from a successfully deflected hit.<script>INJECTED_SCRIPT_FIXTURE</script></div>'],
  '/us/': ['text/html', '<script src="https://cdn.poe2db.tw/js/poedb_header.a1.js"></script>'],
  '/js/poedb_header.a1.js': ['application/javascript', '{"autocomplete_us.json":"autocomplete_us.b2.json"}'],
  '/json/autocomplete_us.b2.json': ['application/json', JSON.stringify([{ label: 'Spark', value: 'Spark' }, { label: 'Spark', value: 'bad%2Fpath' }])],
  '/us/Spark': ['text/html', '<meta property="og:description" content="Spark releases lightning projectiles that travel along the ground.">'],
}

const marketRequests = []
const priceDraftSearches = []
const draftHomeVisits = { global: 0, cn: 0 }
const marketQuotes = {
  global: { league: 'Global Trade Fixture', amounts: [7, 8, 2], currencies: ['exalted', 'exalted', 'divine'] },
  cn: { league: 'China Trade Fixture', amounts: [11], currencies: ['chaos'] },
}
const emptyLeague = 'Empty Trade Fixture'

function orderedWeightedQuery(query) {
  query.query.stats[0].filters.sort((left, right) => left.id.localeCompare(right.id))
  return query
}

async function marketFixture(request, response) {
  const url = new URL(request.url, 'http://localhost')
  const [, realm, ...rest] = url.pathname.split('/')
  const route = rest.join('/')
  const { league, amounts, currencies } = marketQuotes[realm]
  const json = (value) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
  assert.equal(request.headers.authorization, undefined)
  if (route === 'trade2') {
    const ready = draftFixture
      ? `<script>addEventListener('load', () => fetch(location.pathname + '/draft-ready'))</script>` : ''
    response.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'fixture_realm=' + realm + '; Path=/' }).end('<h1>Trade fixture</h1>' + ready)
    return
  }
  assert.equal(request.headers.cookie, 'fixture_realm=' + realm)
  if (draftFixture && route === 'trade2/draft-ready') {
    mark(`agent-${fixtureMode}-home-${realm}-${++draftHomeVisits[realm]}.ok`)
    return response.writeHead(204).end()
  }
  marketRequests.push(`${realm}/${route}`)
  writeFileSync(join(directory, 'agent-market-requests.json'), JSON.stringify(marketRequests))
  const base = realm === 'cn' ? '紫晶戒指' : 'Amethyst Ring'
  if (route === 'api/trade2/data/leagues') return json({ result: [league, ...(realm === 'global' ? [emptyLeague] : [])].map(id => ({ id })) })
  if (fixtureMode === 'weighted-draft') {
    assert.equal(realm, 'cn')
    assert.ok(existsSync(join(directory, 'weighted-draft-submit.ready')), 'Search or Fetch before explicit submit')
    const id = 'weighted-fixture'
    if (route.startsWith('api/trade2/search/poe2/')) {
      assert.equal(request.method, 'POST')
      assert.equal(decodeURIComponent(rest.at(-1)), league)
      let text = ''
      for await (const chunk of request) text += chunk
      const body = JSON.parse(text)
      const reference = JSON.parse(readFileSync(join(directory, `find-better-${realm}-reference.json`), 'utf8'))
      assert.deepEqual(orderedWeightedQuery(structuredClone(body)), orderedWeightedQuery(reference.query))
      writeFileSync(join(directory, 'agent-weighted-draft-search.json'), JSON.stringify({ realm, league, body }))
      return json({ id: 'weighted-cn', total: 125, result: [id] })
    }
    assert.equal(route, 'api/trade2/fetch/' + id)
    assert.equal(url.searchParams.get('query'), 'weighted-cn')
    return json({ result: [{ id, item: { name: 'Weighted fixture', baseType: base, frameType: 2, league },
      listing: { price: { amount: 11, currency: 'chaos' } } }] })
  }
  if (route === 'api/trade2/data/items') return json({ result: [{ id: 'accessory', entries: [{ type: base }] }] })
  const ids = [...amounts.map((_, index) => 'trade-' + index), 'wrong-league']
  if (route.startsWith('api/trade2/search/poe2/')) {
    assert.equal(request.method, 'POST')
    let body = ''
    for await (const chunk of request) body += chunk
    const query = JSON.parse(body)
    assert.equal(query.query.type, base)
    const selected = decodeURIComponent(rest.at(-1))
    if (fixtureMode === 'price-draft') {
      priceDraftSearches.push({ realm, league: selected, body: query })
      writeFileSync(join(directory, 'agent-price-draft-searches.json'), JSON.stringify(priceDraftSearches))
    }
    if (selected === emptyLeague && realm === 'global') return json({ id: 'empty', total: 0, result: [] })
    assert.equal(selected, league)
    return json({ id: 'quote-' + realm, total: 12, result: ids })
  }
  assert.equal(route, 'api/trade2/fetch/' + ids.join(','))
  assert.equal(url.searchParams.get('query'), 'quote-' + realm)
  const row = (id, amount, currency, itemLeague) => ({ id, item: { baseType: base, frameType: 2, league: itemLeague },
    listing: { price: { amount, currency }, account: { name: 'private-seller-fixture' } } })
  return json({ result: [...amounts.map((amount, index) => row(ids[index], amount, currencies[index], league)), row(ids.at(-1), 999, 'wrong-quote', 'Foreign Trade Fixture')] })
}

const server = createServer(async (request, response) => {
  try {
    if (/^\/start\/(cn|global)$/.test(request.url)) {
      return response.writeHead(302, { Location: '/' + request.url.split('/').at(-1) + '/trade2' }).end()
    }
    if (/^\/(cn|global)\//.test(request.url)) return await marketFixture(request, response)
    if (request.url === '/favicon.ico') return response.writeHead(204).end()
    if (request.method === 'GET') {
      assert.equal(request.headers.authorization, undefined)
      assert.equal(request.headers.cookie, undefined)
      const resource = articles[request.url]
      assert.ok(resource, 'Unexpected public knowledge path')
      knowledgePaths.push(request.url)
      writeFileSync(join(directory, 'knowledge-paths.json'), JSON.stringify(knowledgePaths))
      response.writeHead(200, { 'Content-Type': resource[0] }).end(resource[1])
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const { model, stream, messages, tools } = JSON.parse(body)
    assert.equal(request.method, 'POST')
    assert.equal(stream, true)
    assert.ok(!body.includes('Stormweaver file fixture') && !body.includes('PathOfBuilding') && !body.includes('fixture-session-key'))
    const users = messages.filter(({ role }) => role === 'user').map(({ content }) => content)
    const question = users.at(-1)
    if (question === 'Use the connection_check tool now to verify the connection. Do not answer in text.') {
      assert.equal(messages.length, 1)
      assert.deepEqual(tools.map(({ function: tool }) => tool.name), ['connection_check'])
      if (request.url === '/other/chat/completions') {
        assert.equal(request.headers.authorization, undefined, 'Saved key must never follow a changed service URL')
      } else {
        assert.equal(request.url, '/v1/chat/completions')
        if (!request.headers.authorization) { response.writeHead(401).end(); return }
        assert.equal(request.headers.authorization, 'Bearer fixture-session-key')
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const writeDelta = (delta, finish_reason = null) => response.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\r\n\r\n')
      if (request.url === '/other/chat/completions') {
        writeDelta({ content: 'Text-only fixture.' }); writeDelta({}, 'stop')
      } else {
        writeDelta({ tool_calls: [{ index: 0, id: 'probe', type: 'function', function: { name: 'connection_', arguments: '{' } }] })
        writeDelta({ tool_calls: [{ index: 0, function: { name: 'check', arguments: '}' } }] })
        writeDelta({}, 'tool_calls')
      }
      response.end('data: [DONE]\r\n\r\n')
      return
    }
    assert.equal(request.url, '/v1/chat/completions')
    assert.equal(request.headers.authorization, 'Bearer fixture-session-key')
    assert.equal(model, question === 'History other model' ? 'fixture-other-model' : 'fixture-model')
    if (question === 'Rate limit fixture') {
      response.writeHead(429).end('raw-private-provider-error')
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const frame = (delta, reason = null) => {
      response.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] }) + '\r\n\r\n')
    }
    const finish = (reason = 'stop') => { frame({}, reason); response.end('data: [DONE]\r\n\r\n') }

    const historyCases = {
      'History A start': { prior: [], text: 'Session A was answered.' },
      'History B start': { prior: [], text: 'Session B was answered.' },
      'History A continue': { prior: ['History A start'], previous: 'Session A was answered.', text: 'Session A context restored.' },
      'History B continue': { prior: ['History B start'], previous: 'Session B was answered.', text: 'Session B context restored.' },
      'Saved connection cold question': { prior: [], text: 'Protected key worked after restart.' },
      'Quick main start': { prior: [], text: 'Main window answered.' },
      'Quick cross reply': { prior: ['Quick main start'], answers: ['Main window answered.'], text: 'Quick window continued the same conversation.' },
      'Quick return to main': { prior: ['Quick main start', 'Quick cross reply'], answers: ['Main window answered.', 'Quick window continued the same conversation.'], text: 'Main window continued the same conversation.' },
      'History other model': { prior: [], text: 'Other model received no previous turns.' },
    }
    const history = historyCases[question]
    if (history) {
      assert.deepEqual(users, [...history.prior, question])
      const answers = messages.filter(({ role }) => role === 'assistant').map(({ content }) => content)
      assert.deepEqual(answers, history.answers ?? (history.previous ? [history.previous] : []))
      frame({ content: history.text }); finish()
    } else if (question.startsWith('Workflow ')) {
      const exposed = tools?.map(({ function: tool }) => tool.name) ?? []
      const observations = Object.fromEntries(messages.filter(m => m.role === 'tool').map(m => [m.tool_call_id, JSON.parse(m.content)]))
      const call = (...calls) => {
        frame({ tool_calls: calls.map(([id, name, args], index) => ({ index, id, type: 'function', function: { name, arguments: JSON.stringify(args) } })) })
        finish('tool_calls')
      }
      const done = () => {
        writeFileSync(join(directory, question.replace(' ', '-') + '.json'), JSON.stringify({ exposed, observations }, null, 2))
        frame({ content: question + ' verified.' }); finish()
      }
      const slotName = 'Ring 1'
      const search = ['library', 'search_equipment_library', { root: 'custom', query: 'Comparison rings' }]
      assert.ok(!/agent-custom-ember|agent-market-listing|Rarity: RARE|fixture-price-draft|poe.ninja\/poe2\/profile/.test(body))
      const o = observations
      if (question === 'Workflow denied') {
        for (const tool of ['search_equipment_library', 'skill_compare_equipment', 'prepare_build_update']) assert.ok(!exposed.includes(tool), tool)
        for (const tool of ['inspect_equipped_item', 'read_currency_market', 'lookup_trade_modifiers', 'simulate_build_plan', 'evaluate_equipment_removal', 'prepare_trade_query']) assert.ok(exposed.includes(tool), tool)
        if (!o.library) return call(search, ['forged', 'simulate_build_plan', { slotName, itemId: 'made-up' }], ['badSlot', 'prepare_trade_query', { slotName: 'unknown', mode: 'price-check' }])
        assert.equal(o.library.error, 'unsupported_tool'); assert.equal(o.forged.error, 'invalid_arguments'); assert.equal(o.badSlot.error, 'slot_not_equipped')
      } else if (question === 'Workflow candidates') {
        if (!o.library) {
          assert.deepEqual(users, [question])
          assert.ok(exposed.includes('skill_compare_equipment'))
          return call(search, ['wrong', 'search_equipment_library', { root: 'market', query: 'Fixture' }], ['slot', 'inspect_equipped_item', { slotName }])
        }
        assert.equal(o.wrong.error, 'source_not_authorized')
        assert.equal(o.slot.slots[0].name, slotName)
        assert.deepEqual(o.library.items.map(item => item.name).sort(), ['Fixture Ember', 'Fixture Tide'])
        const ids = ['Fixture Ember', 'Fixture Tide'].map(name => o.library.items.find(item => item.name === name).id)
        if (!o.compare) return call(['forged', 'skill_compare_equipment', { slotName, ids: [ids[0], 'fake'] }],
          ['compare', 'skill_compare_equipment', { slotName, ids }], ['plan', 'simulate_build_plan', { slotName, itemId: ids[0], mode: 'COMBAT' }])
        assert.equal(o.forged.error, 'invalid_arguments')
        assert.deepEqual(o.compare.candidates.map(c => c.result.evidence.slots[0].id), [slotName, slotName])
        assert.equal(o.plan.item, 'Fixture Ember'); assert.ok(o.plan.values.some(row => Math.abs(row.delta) > 1))
      } else if (question === 'Workflow cancelled') {
        if (!o.library) return call(search, ['draft', 'prepare_trade_query', { slotName, mode: 'price-check' }])
        assert.equal(o.library.count, 2)
        response.once('close', () => { if (!response.writableFinished) mark('workflow-cancelled.ok') })
        frame({ content: 'Waiting after tool results.' })
        return
      } else if (question === 'Workflow navigation') {
        const old = JSON.parse(readFileSync(join(directory, 'Workflow-candidates.json'))).observations.library.items[0].id
        if (!o.node) return call(['node', 'find_build_passive', { query: '47359' }], ['skills', 'get_skill_breakdown', {}],
          ['investment', 'compare_affix_investment', { dimension: 'defense' }], ['removal', 'evaluate_equipment_removal', { slotName }],
          ['stale', 'simulate_build_plan', { itemId: old, slotName }])
        if (!o.damage) return call(['damage', 'get_damage_structure', { groupId: o.skills.skills[0]?.groupId }])
        assert.ok(o.node.nodes.some(n => n.id === '47359' && n.allocated))
        assert.ok(o.skills.matchingCount, 'missing skill'); assert.ok(o.investment.calculatedCount, 'missing probes'); assert.equal(o.damage.source, 'PoB2')
        assert.equal(o.removal.result.status, 'equipment'); assert.equal(o.stale.error, 'invalid_arguments')
      } else if (question === 'Workflow china' || question === 'Workflow global') {
        const china = question === 'Workflow china'
        assert.deepEqual(users, [question])
        if (!o.library) {
          const calls = [['library', 'search_equipment_library', { root: 'market', query: 'Fixture' }],
            ['modifiers', 'lookup_trade_modifiers', { query: 'maximum life' }]]
          if (china) calls.push(['currency', 'read_currency_market', { query: 'chaos' }])
          return call(...calls)
        }
        assert.deepEqual(o.library.items.map(item => item.name).sort(), china ? ['Fixture China Only'] : ['Fixture Ember', 'Fixture Tide'])
        assert.equal(o.modifiers.realm, china ? 'cn' : 'global')
        assert.ok(o.modifiers.modifiers.length > 0 && o.modifiers.modifiers.length <= 12)
        if (china) {
          assert.equal(o.currency.source, 'poecurrency'); assert.equal(o.currency.divineInExalted, 169)
          assert.equal(o.currency.quotes[0].priceExalted, 3)
        }
      } else if (question === 'Workflow drafts') {
        if (!o.price) return call(['price', 'prepare_trade_query', { slotName, mode: 'price-check', maxPrice: 12.5, currency: 'divine' }],
          ['weighted', 'prepare_trade_query', { slotName, mode: 'find-better', maxPrice: 40, currency: 'chaos' }],
          ['modifiers', 'lookup_trade_modifiers', { query: 'maximum life' }])
        assert.ok(o.modifiers.modifiers.length); assert.equal(o.price.realm, 'global'); assert.equal(o.weighted.status, 'draft')
      } else if (question === 'Workflow update') {
        if (!o.update) return call(['update', 'prepare_build_update', { sections: ['equipment', 'skills'] }])
        assert.equal(o.update.status, 'preview_available')
      } else throw new Error('Unknown workflow')
      done()
    } else if (question === 'Stream fixture') {
      assert.ok(tools.some(({ function: tool }) => tool.name === 'get_build_summary'))
      frame({ content: 'First reply segment.' })
      waitForRelease('release-first', response, () => { frame({ content: ' Second reply segment.' }); finish() })
    } else if (question === 'Cancel fixture') {
      response.once('close', () => { if (!response.writableFinished) mark('cancel-disconnected') })
      frame({ content: 'Partial reply to cancel.' })
      waitForRelease('release-cancel', response, () => { frame({ content: ' Late reply after cancel.' }); finish() })
    } else if (question === 'Quick main cancellation') {
      response.once('close', () => { if (!response.writableFinished) mark('quick-main-cancelled') })
      frame({ content: 'Quick reply waiting for cancellation.' })
    } else if (question === 'Quick held reply') {
      assert.deepEqual(users, ['Quick main start', 'Quick cross reply', 'Quick return to main', 'Quick held reply'])
      frame({ content: 'Reply continues after closing the quick window.' })
      waitForRelease('release-quick-reply', response, () => { frame({ content: ' Completed in main.' }); finish() })
    } else if (question.startsWith('Trade fixture ')) {
      assert.ok(users.slice(0, -1).every(prior => ['Trade fixture changed-league', 'Trade fixture changed-realm'].includes(prior)), 'Prior quote scope must not be sent')
      assert.doesNotMatch(body, /wrong-quote|private-seller-fixture|trade-0/)
      const trade = messages.find(({ role }) => role === 'tool')
      if (!trade) {
        assert.ok(tools.some(({ function: tool }) => tool.name === 'read_trade_results'))
        frame({ tool_calls: [{ index: 0, id: 'read_sample', type: 'function', function: { name: 'read_trade_results', arguments: '{}' } }] })
        finish('tool_calls')
      } else {
        const result = JSON.parse(trade.content)
        const expected = {
          global: { realm: 'global', league: marketQuotes.global.league, item: 'Amethyst Ring', fetched: 3, total: 12,
            prices: [{ currency: 'exalted', min: 7, max: 8, count: 2 }, { currency: 'divine', min: 2, max: 2, count: 1 }] },
          empty: { realm: 'global', league: emptyLeague, item: 'Amethyst Ring', fetched: 0, total: 0, prices: [] },
          cn: { realm: 'cn', league: marketQuotes.cn.league, item: '紫晶戒指', fetched: 1, total: 12,
            prices: [{ currency: 'chaos', min: 11, max: 11, count: 1 }] },
        }[question.split(' ').at(-1)]
        if (expected) {
          const { fetchedAt, ...fields } = result
          assert.ok(Number.isFinite(Date.parse(fetchedAt)))
          assert.deepEqual(fields, { source: 'PoE2 trade', affixCount: 0, ...expected })
        } else {
          assert.deepEqual(result, { error: 'no_current_trade_results' })
        }
        frame({ content: 'Sample checked: ' + question.split(' ').at(-1) + '.' }); finish()
        mark(question.replaceAll(' ', '-') + '.ok')
      }
    } else if (question === 'Knowledge lookup fixture') {
      const readTool = (id) => messages.find(({ role, tool_call_id }) => role === 'tool' && tool_call_id === id)
      const mechanic = readTool('fixture_deflect')
      if (!mechanic) {
        assert.ok(tools.some(({ function: tool }) => tool.name === 'lookup_game_knowledge'))
        assert.ok(tools.some(({ function: tool }) => tool.name === 'search_poe2db'))
        frame({ tool_calls: [
          { index: 0, id: 'fixture_deflect', type: 'function', function: { name: 'lookup_game_knowledge', arguments: '{"topic":"Deflect"}' } },
          { index: 1, id: 'fixture_spark', type: 'function', function: { name: 'search_poe2db', arguments: '{"query":"Spark"}' } },
        ] })
        finish('tool_calls')
      } else {
        assert.deepEqual(JSON.parse(mechanic.content), {
          title: 'Deflect', url: 'https://poe2db.tw/us/Deflect', description: 'Deflection Rating reduces the damage from a successfully deflected hit.',
        })
        assert.deepEqual(JSON.parse(readTool('fixture_spark').content), { results: [{
          title: 'Spark', url: 'https://poe2db.tw/us/Spark', description: 'Spark releases lightning projectiles that travel along the ground.',
        }] })
        frame({ content: 'Deflect and Spark explained from PoE2DB evidence.' }); finish()
        mark('knowledge-evidence-confirmed')
      }
    } else if (question === 'Truncated fixture') {
      frame({ content: 'Incomplete text.' })
      response.end()
    } else if (question === 'Tool follow-up fixture') {
      assert.deepEqual(users, ['Stream fixture', 'Tool follow-up fixture'])
      assert.ok(messages.some(({ role, content }) => role === 'assistant' && content === 'First reply segment. Second reply segment.'))
      const observation = messages.find(({ role }) => role === 'tool')
      if (!observation) {
        frame({ tool_calls: [{ index: 0, id: 'fixture_ehp', type: 'function', function: { name: 'get_build_', arguments: '{"metrics":[' } }] })
        frame({ tool_calls: [{ index: 0, function: { name: 'summary', arguments: '"TotalEHP"]}' } }] })
        finish('tool_calls')
      } else {
        assert.equal(observation.tool_call_id, 'fixture_ehp')
        const result = JSON.parse(observation.content)
        assert.equal(result.source, 'PoB2')
        assert.ok(result.values.TotalEHP > 0)
        writeFileSync(join(directory, 'reference-ehp.txt'), result.values.TotalEHP.toFixed(2))
        frame({ content: 'Verified effective hit pool: ' })
        frame({ content: '[[metric:TotalEHP]].' })
        finish()
        mark('tool-evidence-confirmed')
      }
    } else throw new Error('Unexpected fixture question')
  } catch (error) {
    writeFileSync(join(directory, 'fixture-error.txt'), String(error))
    response.destroy()
  }
})

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address()
  writeFileSync(join(directory, 'model-port.txt'), String(port))
  process.send?.(port)
})
