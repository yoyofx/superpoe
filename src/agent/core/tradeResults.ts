import { defineAgentTool } from './toolRegistry.js'

export function summarizeListingPrices(prices: readonly { currency: string; amount: number }[]) {
  const byCurrency = new Map<string, { currency: string; count: number; min: number; max: number }>()
  for (const { amount, currency } of prices) {
    if (!Number.isFinite(amount)) continue
    const row = byCurrency.get(currency) ?? { currency, count: 0, min: amount, max: amount }
    row.count += 1
    row.min = Math.min(row.min, amount)
    row.max = Math.max(row.max, amount)
    byCurrency.set(currency, row)
  }
  return [...byCurrency.values()]
}

export function createReadTradeResultsTool(read: () => object | undefined) {
  return defineAgentTool({
    name: 'read_trade_results',
    description: 'Read the current verified price-check sample, with listing price ranges grouped by currency. Only use when the player asks about that search. No listings are fetched by this tool. An empty sample does not establish a price.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  }, (args) => !Object.keys(args).length ? true : undefined, async () => read() ?? { error: 'no_current_trade_results' })
}
