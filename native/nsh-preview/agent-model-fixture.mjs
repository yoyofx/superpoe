import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const directory = process.argv[2]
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

const server = createServer(async (request, response) => {
  try {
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

server.listen(0, '127.0.0.1', () => writeFileSync(join(directory, 'model-port.txt'), String(server.address().port)))
