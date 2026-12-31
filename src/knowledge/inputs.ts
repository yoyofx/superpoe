export const generatorVersion = 9
export async function digest(bytes: Uint8Array | string) {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
  const hash = await crypto.subtle.digest('SHA-256', data as BufferSource)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

interface FileEntry { path: string; hash: string; size: number }

function fileTable(entries: FileEntry[]) {
  const table = new Map<string, FileEntry>()
  for (const entry of entries) {
    if (table.has(entry.path)) throw new Error('Duplicate manifest path: ' + entry.path)
    table.set(entry.path, entry)
  }
  return table
}

export async function openInputs(read: (path: string) => Uint8Array | Promise<Uint8Array>, requestedTree?: string) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const resource = JSON.parse(decoder.decode(await read('data/resource-manifest.json')))
  const commit = resource.sources.pathOfBuilding.commit
  if (resource.schemaVersion !== 1 || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('Unsupported resource manifest')
  const table = fileTable(resource.files)
  const sources: Array<{ category: string; path: string; size: number; hash: string }> = []
  async function load(category: string, path: string) {
    const entry = table.get(path)
    if (!entry) throw new Error('Resource missing from manifest: ' + path)
    const bytes = await read(path)
    if (entry.size !== bytes.length || entry.hash !== await digest(bytes)) throw new Error('Invalid resource: ' + path)
    sources.push({ category, path, size: entry.size, hash: entry.hash })
    return { path, digest: entry.hash, text: decoder.decode(bytes) }
  }

  const lua = JSON.parse((await load('manifest', 'pob-lua/manifest.json')).text)
  if (lua.pob.commit !== commit) throw new Error('Mismatched PoB versions')
  const versions: string[] = JSON.parse((await load('versions', 'data/tree-versions.json')).text)
  const treeVersion = requestedTree ?? resource.dataVersion
  if (!Array.isArray(versions) || !versions.includes(treeVersion) || !/^\d+_\d+$/.test(treeVersion)) {
    throw new Error('Unknown tree version: ' + treeVersion)
  }
  const luaFiles = fileTable(lua.files)
  async function checkedLua(category: string, path: string) {
    const source = await load(category, 'pob-lua/' + path)
    if (luaFiles.get(path)?.hash !== source.digest) throw new Error('PoB manifest mismatch: ' + path)
    return source
  }
  const pob = (category: string, file: string) => checkedLua(category, 'Data/' + file + '.lua')
  const registry = await checkedLua('registry', 'Modules/Data.lua')
  const types = Array.from((registry.text.match(/local itemTypes = \{([^}]+)\}/)?.[1] ?? '').matchAll(/"(\w+)"/g), m => m[1])
  if (!types.length) throw new Error('Missing PoB item types')
  const extraNames = ['Uniques/Special/Generated','Essence', 'LiquidEmotions', 'Affinities', 'CharmEmpowerments', 'VerisiumCrafts',
    'FlavourText', 'Bosses', 'BossSkills', 'WorldAreas', 'Minions', 'Spectres', 'ModMap', 'Costs', 'Gems',
    'TradeSiteStats', 'ModScalability', 'SkillStatMap', 'StatLookups', 'CharacterSkillDisplayMods',
    'StatDescriptions/stat_descriptions', ...types.flatMap(t => ['Bases/' + t, 'Uniques/' + t]),
    ...Array.from(luaFiles.keys()).filter(p => /^Data\/Skills\/\w+\.lua$/.test(p) && !p.endsWith('/SkillAssets.lua'))
      .map(p => p.slice(5, -4))]
  const extra: Record<string, Awaited<ReturnType<typeof pob>>> = {}
  for (let i = 0; i < extraNames.length; i += 8) {
    await Promise.all(extraNames.slice(i, i + 8).map(async key => { extra[key] = await pob(key.split('/')[0], key) }))
  }
  const keyword = await pob('keyword', 'KeywordPopups')
  // Xiletrade is updated independently of the generic resource manifest.
  const tradePath = 'data/xiletrade/manifest.json'
  const tradeBytes = await read(tradePath)
  const trade = JSON.parse(decoder.decode(tradeBytes))
  if (trade.schemaVersion !== 2 || !/^[a-f0-9]{40}$/.test(trade.upstreamCommit)) throw new Error('Unsupported Xiletrade manifest')
  sources.push({ category: 'manifest', path: tradePath, size: tradeBytes.length, hash: await digest(tradeBytes) })
  async function tradeFile(lang: string, file: string) {
    const path = 'data/xiletrade/' + lang + '/' + file
    const bytes = await read(path)
    const hash = await digest(bytes)
    if (hash !== trade.languages[lang].files[file]) throw new Error('Invalid resource: ' + path)
    sources.push({ category: 'trade', path, size: bytes.length, hash })
    return { path, digest: hash, text: decoder.decode(bytes) }
  }
  const translation = (file: string) => load('zh-rCN', 'data/Translate/zh-rCN/' + file + '.csv')
  const inputs = {
    keyword,
    extra,
    uniqueNames: [await translation('Uniques.txt')],
    modifier: await Promise.all(['ModItem', 'ModFlask', 'ModCharm', 'ModJewel', 'ModCorrupted', 'ModItemExclusive',
      'ModAssassinCoin', 'ModBloodmarked', 'ModVeiled'].map(name => pob('modifier', name))),
    currency: await pob('currency', 'CurrencyNames'),
    currencyEn: await tradeFile('en-US', 'CurrencyTwo.json'),
    currencyZh: await tradeFile('zh-CN', 'CurrencyTwo.json'),
    filtersZh: await tradeFile('zh-CN', 'FiltersTwo.json'),
    skill: await load('skill', 'data/skill-catalog.json'),
    passive: await load('passive', 'data/tree-web-' + treeVersion + '.json'),
    base: await load('base', 'data/item-bases.json'),
    unique: await load('unique', 'data/poe2db-unique-catalog.json'),
    augment: await load('augment', 'data/rune-details.json'),
    gemNames: [await translation('Gems_data.txt'), await translation('Items_Gems.txt')],
    passiveNames: [await translation('tree_dn')],
    bodyTranslations:await Promise.all(['superpoe-statDescriptions','statDescriptions','tree_sd','tree_rt'].map(translation)),
    baseNames: await Promise.all(['Accessories', 'Armour', 'Flasks', 'Jewels', 'Weapons'].map(name => translation('Items_' + name + '.txt'))),
  }
  const requiredFields = {
    craft: ['source', 'id', 'name'], minion: ['id', 'name'], area: ['id', 'name'],
    boss: ['source', 'id'], map: ['id'], rule: ['source', 'id'],
    modifier: ['table', 'id', 'group', 'level', 'weightKey', 'weightVal', 'stats'],
    currency: ['id', 'name'],
    skill: ['id', 'name', 'type', 'userVisible', 'tags', 'gameIds', 'gemIds', 'variantIds', 'aliases'],
    passive: ['id', 'name', 'type', 'x', 'y', 'in', 'out'],
    keyword: ['id', 'name', 'description'],
    base: ['type'],
    unique: ['id', 'en.name', 'en.base'],
    augment: ['name', 'variants'],
  }
  sources.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  const manifest = { schemaVersion: 1, generatorVersion, tradeCommit: trade.upstreamCommit, pobVersion: String(lua.pob.version), commit, treeVersion, locale: 'zh-rCN', sources, requiredFields }
  return { ...inputs, manifest: { ...manifest, fingerprint: await digest(JSON.stringify(manifest)) } }
}
