import {modelToolText,safeToolCall,toolOutcome} from './toolOutcome.js'
import { createServer } from 'node:http'
import { randomUUID, randomBytes } from 'node:crypto'
import type { AgentBuildSnapshot, AgentGrant } from '../../src/types/agent.js'
import type { CatalogReader } from '../../src/types/agentKnowledge.js'
import type { CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'
import { createAgentToolRegistry, defineAgentTool } from '../../src/agent/core/toolRegistry.js'
import { createLab, skillChoices } from '../../src/agent/core/lab.js'
import { knowledgeTools } from './localKnowledge.js'

export class AgentMcp {
  private generation = 0
  private grants = new Map<string, { info: AgentGrant; stop: () => void }>()
  constructor(
    private read: CatalogReader,
    private calculate: CharacterCalculation,
  ) {}
  list() {
    return Array.from(this.grants.values(), (g) => g.info)
  }
  revoke(id: string) {
    this.grants.get(id)?.stop()
    this.grants.delete(id)
  }
  clear() {
    this.generation++
    for (const id of this.grants.keys()) this.revoke(id)
  }
  async grant(name: string, build?: AgentBuildSnapshot) {
    if (typeof name !== 'string' || !name.trim() || name.length > 64 || this.grants.size >= 5)
      throw new Error('Invalid client')
    const generation = this.generation
    const id = randomUUID(),
      token = randomBytes(32).toString('hex')
    const controller = new AbortController(),
      signal = controller.signal
    const tools = knowledgeTools(
      this.read,
      signal,
      () => {},
      () => {},
    )
    const evaluate = build && createLab(build, this.calculate, signal)
    const choices = build ? skillChoices(build.xml, build.weaponSet) : []
    const registry = createAgentToolRegistry([
      ...tools,
      ...(evaluate && build
        ? [
            defineAgentTool(
              {
                name: 'calculate_snapshot',
                description: 'Compute stats for the authorized snapshot. Optional selected skill ID.',
                parameters: {
                  type: 'object',
                  properties: { groupId: { type: 'string' } },
                  additionalProperties: false,
                },
              },
              (a) =>
                Object.keys(a).every((k) => k === 'groupId') &&
                (a.groupId === undefined || choices.some((c) => c.id === a.groupId))
                  ? { groupId: a.groupId as string | undefined }
                  : undefined,
              async (a) => ({
                values: await evaluate(build.xml, a.groupId),
                skills: choices,
                weaponSet: build.weaponSet,
              }),
            ),
          ]
        : []),
    ])
    let address = '',
      busy = false,
      remaining = 300
    const server = createServer(async (req, res) => {
      const end = (code: number, body?: unknown) => {
        res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(body))
      }
      if (
        signal.aborted ||
        req.headers.host !== address ||
        req.headers.origin ||
        req.url !== '/mcp' ||
        req.headers.authorization !== 'Bearer ' + token
      )
        return end(403)
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        return end(405)
      }
      if (busy || remaining-- <= 0) return end(429)
      busy = true
      try {
        const chunks: Buffer[] = []
        let bytes = 0
        for await (const chunk of req) {
          bytes += chunk.length
          if (bytes > 16384) return end(413)
          chunks.push(chunk)
        }
        const { id: rid, jsonrpc, method, params } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (jsonrpc !== '2.0') return end(400)
        if (rid === undefined) return end(202)
        const reply = (result: unknown) => end(200, { jsonrpc, id: rid, result })
        if (method === 'initialize')
          return reply({
            protocolVersion: '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: 'SuperPoE2', version: '1.0.0' },
          })
        if (method === 'ping') return reply({})
        if (method === 'tools/list')
          return reply({
            tools: registry.schemas.map(({ function: f }) => ({
              name: f.name,
              description: f.description,
              inputSchema: f.parameters,
            })),
          })
        if (method === 'tools/call') {
          const result = await safeToolCall(()=>registry.invoke(params.name, JSON.stringify(params.arguments ?? {})),signal)
          if (signal.aborted) return end(403)
          return reply({
            content: [{ type: 'text', text: modelToolText(params.name,result) }],
            isError: ['blocked','error'].includes(toolOutcome(params.name,result).status),
          })
        }
        end(200, { jsonrpc, id: rid, error: { code: -32601, message: 'Method not found' } })
      } catch {
        end(400)
      } finally {
        busy = false
      }
    })
    server.requestTimeout = 15000
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const socket = server.address()
    if (generation !== this.generation || this.grants.size >= 5) {
      controller.abort()
      server.close()
      server.closeAllConnections()
      throw new Error('Authorization cancelled')
    }
    if (!socket || typeof socket === 'string') {
      server.close()
      throw new Error('No endpoint')
    }
    address = '127.0.0.1:' + socket.port
    const info = {
      id,
      name: name.trim(),
      url: 'http://' + address + '/mcp',
      snapshot: build?.name,
      expires: Date.now() + 3600000,
    }
    const timer = setTimeout(() => this.revoke(id), 3600000)
    this.grants.set(id, {
      info,
      stop: () => {
        clearTimeout(timer)
        controller.abort()
        server.close()
        server.closeAllConnections()
      },
    })
    return { ...info, token }
  }
}
