export interface AgentToolSchema {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export interface RegisteredAgentTool {
  schema: AgentToolSchema
  invoke: (input: Record<string, unknown>) => Promise<unknown>
}

export function defineAgentTool<T>(definition: AgentToolSchema['function'], parse: (input: Record<string, unknown>) => T | undefined, run: (input: T) => Promise<unknown>): RegisteredAgentTool {
  return {
    schema: { type: 'function', function: definition },
    async invoke(input) {
      const validated = parse(input)
      return validated === undefined ? { error: 'invalid_arguments' } : run(validated)
    },
  }
}

export function createAgentToolRegistry(tools: RegisteredAgentTool[]) {
  const byName = new Map(tools.map((tool) => [tool.schema.function.name, tool]))
  return {
    schemas: tools.map((tool) => tool.schema),
    invoke(name: string, raw: string) {
      const tool = byName.get(name)
      if (!tool) return { error: 'unsupported_tool' }
      let input: unknown
      try { input = JSON.parse(raw) } catch { return { error: 'invalid_arguments' } }
      if (input === null || typeof input !== 'object' || Array.isArray(input)) return { error: 'invalid_arguments' }
      return tool.invoke(input as Record<string, unknown>)
    },
  }
}
