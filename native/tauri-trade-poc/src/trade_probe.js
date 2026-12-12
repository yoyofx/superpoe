const signal = AbortSignal.timeout(10_000)
let stage = 'Leagues'

async function json(path, body) {
  const headers = { Accept: 'application/json' }
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(new URL(path, origin), {
    method: body ? 'POST' : 'GET', headers, body,
    credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal,
  })
  if (response.status === 0) return { error: '重定向（未跟随）' }
  if (response.headers.get('cf-mitigated') === 'challenge') return { error: `HTTP ${response.status} · Cloudflare 验证` }
  if (!response.ok) {
    const json = (response.headers.get('content-type') || '').includes('application/json')
    return { error: `HTTP ${response.status} · ${json ? 'JSON' : '非 JSON'}` }
  }
  if (!(response.headers.get('content-type') || '').includes('application/json')) {
    return { error: `HTTP ${response.status} · 非 JSON` }
  }
  return { status: response.status, data: await response.json() }
}

function validLeague(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 &&
    id !== '.' && id !== '..' && !/[/\\?#\x00-\x1f]/.test(id)
}

try {
  let leagueId = requestedLeague
  if (leagueId && !validLeague(leagueId)) return 'Leagues：无效赛季 ID；未发送请求。'
  if (!leagueId) {
    const leagues = await json('/api/trade2/data/leagues')
    if (leagues.error) return `Leagues：${leagues.error}；未执行 Search / Fetch。`
    const league = Array.isArray(leagues.data?.result) && leagues.data.result.find(entry =>
      typeof entry?.id === 'string' && validLeague(entry.id.trim()),
    )
    if (!league) return 'Leagues：缺少可用的赛季 ID；未执行 Search / Fetch。'
    leagueId = league.id.trim()
  }

  stage = 'Search'
  const query = {
    query: {
      status: { option: 'securable' }, stats: [],
      filters: { trade_filters: { filters: { sale_type: { option: 'priced' }, indexed: { option: '3days' } } } },
    },
    sort: { price: 'asc' },
  }
  const search = await json(`/api/trade2/search/poe2/${encodeURIComponent(leagueId)}`, JSON.stringify(query))
  if (search.error) return `Search：${search.error}（${leagueId}）；未执行 Fetch。`
  const { id, result, total } = search.data ?? {}
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,8192}$/.test(id) || !Array.isArray(result)) {
    return `Search HTTP ${search.status}：响应缺少有效查询 ID 或结果列表；未执行 Fetch。`
  }
  const summary = `Search HTTP ${search.status} · ${leagueId} · 命中 ${Number.isSafeInteger(total) && total >= 0 ? total : result.length}`
  const first = result.find(value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value))
  if (!first) return `${summary}；无有效挂单 ID，未执行 Fetch。`

  stage = 'Fetch'
  const detail = await json(`/api/trade2/fetch/${first}?query=${id}&realm=poe2`)
  if (detail.error) return `${summary}；Fetch：${detail.error}。`
  const matched = Array.isArray(detail.data?.result) && detail.data.result.some(entry =>
    entry?.id === first && entry.item && entry.listing,
  )
  return matched
    ? `${summary}；Fetch HTTP ${detail.status} · 已核对 1 条挂单。`
    : `${summary}；Fetch HTTP ${detail.status} · 未返回匹配的完整挂单。`
} catch {
  return `${stage}：网络错误、超时或响应不是有效 JSON。`
}
