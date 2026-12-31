import { pathFor, slugPattern, type Table } from './sources.ts'

type Group = { label: string; ids: string[] }
export type Entry = {
  id: string; name: string; path: string; tags: string[]; stats: string[]; aliases: string[]
  drops?: { slug: string; name: string }[]
  candidates?: Group[]
  detail?: { updated: number; stats: string[]; groups: Group[] }
}

function text(raw = '') {
  return raw.replace(/<br\s*\/?>/gi, ' / ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&#0*39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
}
function pane(html: string, name: string) {
  const index = html.indexOf('id="' + name + '" class="tab-pane')
  return index < 0 ? '' : html.slice(index).split(/<div id="[^"]+" class="tab-pane/, 1)[0]
}
const columns = (s: string) => s.split('<div class="col">').slice(1)
const block = (s: string, name: string) => text(s.split('class="' + name + '">')[1]?.split('</div>')[0])
function cells(html: string) {
  return html.split(/<tr\b[^>]*>/i).slice(1).map(s => s.split(/<\/tr>|<\/tbody>/i)[0].split(/<td\b[^>]*>/i).slice(1)).filter(a => a.length)
}
function anchors(s: string, cls?: RegExp) {
  return [...s.matchAll(/<a\b([^>]*?)href="(?:\/cn\/)?([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    .filter(m => slugPattern.test(m[2]) && (!cls || cls.test(m[1])))
    .map(m => ({ slug: m[2], name: text(m[3]) }))
}
function title(s: string) {
  return text(s.match(/<title>(.*?) - /)?.[1])
}
function validate(raw: string) {
  if (/<title>[^<]*(Just a moment|Attention Required)|cf-chl-|challenge-platform\/h\/[bg]\/orchestrate/i.test(raw)) {
    throw new Error('PoE2DB 页面不可用或需要验证')
  }
  if (!raw.includes('<title>') || /<title>[^<]*Not Found/i.test(raw)) throw new Error('PoE2DB 页面异常')
}

export function parsePage(key: Table, slug: string, html: string): Entry[] {
  const path = pathFor(slug)
  const rows = new Map<string, Entry>()
  const put = (id: string, name: string, stats: string[], tags: string[] = [], aliases: string[] = []) => {
    const row: Entry = { id, path, name, stats: stats.filter(Boolean), tags: tags.filter(Boolean), aliases: aliases.filter(Boolean) }
    if (name && !name.startsWith('[DNT]') && !rows.has(id)) rows.set(id, row)
    return row
  }
  if (key !== 'atlas_tree') validate(html)
  switch (key) {
    case 'atlas_tree': {
      const data: { nodes: Record<string, { name: string; stats: string[]; isKeystone?: boolean; isNotable?: boolean }> } = JSON.parse(html)
      for (const [id, n] of Object.entries(data.nodes)) {
        if (!n.name || !n.stats?.length || !/^\d+$/.test(id)) continue
        put(id, n.name, n.stats.map(s => s.replace(/\[(?:[^\]|]+\|)?([^\]]+)\]/g, '$1')), [n.isKeystone ? '基石' : n.isNotable ? '显著' : '普通'], [id])
      }
      break
    }
    case 'skills': {
      const support = slug === 'Support_Gems'
      const list = pane(html, support ? '辅助宝石List' : '技能宝石')
      for (const a of anchors(list, /gem(?:_|item)/)) {
        if (a.name) put(a.slug, a.name, [], [support ? '辅助' : '主动'])
      }
      if (support) {
        for (const col of columns(list)) {
          const gem = anchors(col, /gem(?:_|item)/).find(a => a.name)
          const tier = col.match(/<div>等阶:\s*(\d+)(?:\s*\(物品等级\s*(\d+)\))?<\/div>/)
          const entry = gem && rows.get(gem.slug)
          if (entry && tier && Number(tier[1]) > 0) {
            entry.tags.push('辅助等阶')
            entry.stats.push('辅助宝石 · 等阶 ' + tier[1] + (tier[2] ? ' · 物品等级 ' + tier[2] : ''))
          }
        }
        for (const col of columns(pane(html, 'GemTags'))) {
          const drop = text(col.match(/Dropped by:\s*<\/span>([\s\S]*?)<\/div>/i)?.[1])
          if (!drop) continue
          const gem = anchors(col, /gem(?:_|item)/).find(a => a.name)
          const entry = gem && rows.get(gem.slug)
          if (!entry) continue
          const origin = drop === 'Global' ? '全局掉落' : [...new Set(drop.split(/,\s+/))].join('、')
          entry.tags.push('血脉辅助', drop === 'Global' ? '全局掉落' : '指定来源')
          entry.stats.unshift('掉落来源 · ' + origin)
          entry.aliases.push('血统辅助', origin)
        }
      } else {
        for (const [weapon, level, gems] of cells(pane(html, 'SkillGemsGemcutting'))) {
          if (!gems || !/^\d+$/.test(text(level))) continue
          for (const gem of anchors(gems, /gem(?:_|item)/)) {
            const entry = rows.get(gem.slug)
            if (!entry || !gem.name) continue
            if (!entry.tags.includes('宝石切割')) entry.tags.push('宝石切割')
            entry.stats.push('宝石切割 · ' + text(weapon) + ' · 等阶 ' + text(level))
          }
        }
      }
      break
    }
    case 'spectres':
      for (const cellsRow of cells(pane(html, '怪物'))) {
        const a = anchors(cellsRow[0])[0]
        if (!a || !cellsRow[3]?.includes('fa-check')) continue
        put(a.slug, a.name, ['伤害系数 · ' + text(cellsRow[1]) + '%', '生命系数 · ' + text(cellsRow[2]) + '%'])
      }
      break
    case 'bosses': {
      const boss = title(html)
      const section = html.match(/id="([^"]*传奇)" class="tab-pane/)?.[1]
      const drops = section ? columns(pane(html, section)).flatMap(col => {
        const a = anchors(col, /UniqueItem/)[0]
        const name = text(col.match(/class="uniqueName">([^<]+)/)?.[1])
        return a && name ? [{ name, slug: a.slug }] : []
      }) : []
      const vault = slug === 'Atziri%2C_the_Red_Queen' && !drops.length
        ? html.match(/<h3>阿兹里的宝库<\/h3>\s*<p>[^<]*独特物品[^<]*<\/p>\s*<ul>([\s\S]*?)<\/ul>/)?.[1] : undefined
      if (vault) drops.push(...anchors(vault, /UniqueItem/))
      const entry = put(slug, boss, drops.length ? drops.map(d => (vault ? '宝库奖励 · ' : '') + d.name)
        : ['此页未列出专属传奇掉落'], vault ? ['宝库奖励'] : [], drops.map(d => d.name))
      entry.drops = drops
      break
    }
    case 'crafting':
      for (const [items, restriction, effect] of cells(html)) {
        if (!effect) continue
        for (const a of anchors(items, /StackableCurrency|Omen/)) {
          put(a.slug, a.name, [text(restriction) && '限制 · ' + text(restriction), text(effect)], ['制作通货'])
        }
      }
      for (const m of html.matchAll(/<li>(.*?)<\/li>/g)) {
        const a = anchors(m[1], /Omen/)[0]
        if (a) put(a.slug, a.name, [text(m[1]).replace(a.name, '').replace(/^[:：]\s*/, '')], ['预兆'])
      }
      break
    case 'catalysts':
      for (const col of columns(pane(html, 'Catalyst物品'))) {
        const a = anchors(col).find(x => x.name)
        const info = block(col, 'explicitMod')
        const tag = info.match(/强化(.+?)类词缀/)?.[1]
        if (a && info) put(a.slug, a.name, [info], tag ? [tag] : [])
      }
      break
    case 'vaal_enchants':
      if (slug === 'Jewels') {
        for (const [level, kind, description] of cells(pane(html, 'JewelCorruptMods'))) {
          const effect = text(description)
          if (text(kind) !== '被腐化' || !/^\d+$/.test(text(level)) || !effect) continue
          put(slug + ':' + rows.size, '珠宝 · ' + effect, [effect, '等级 · ' + text(level)], ['珠宝', '腐化词缀'])
        }
        break
      }
      for (const part of pane(html, '瓦尔宝珠被腐化附魔').split('<div class="mod-title').slice(1)) {
        const header = part.split('</div>')[0]
        const effect = text(header.split('class="explicitMod">')[1])
        const level = header.match(/title='iLvL'>(\d+)/)?.[1]
        const weight = header.match(/title='weight'>(\d+)/)?.[1]
        const type = slug === 'Crest_Shields' ? '纹章盾' : title(html)
        if (effect && level && weight) put(slug + ':' + rows.size, type + ' · ' + effect,
          [effect, '等级 · ' + level, '权重 · ' + weight], [type])
      }
      break
    case 'quest_rewards':
      for (const col of columns(pane(html, 'QuestChoicePassive'))) {
        const a = anchors(col)[0]
        const reward = block(col, 'implicitMod')
        const location = block(col, 'text-secondary')
        if (a) put(a.slug, a.name, [location, reward], ['永久奖励'], [location, reward])
      }
      for (const [mission, rewards] of cells(pane(html, 'QuestRewards'))) {
        const a = anchors(mission)[0]
        const act = text(mission).match(/Act \d+/)?.[0] || ''
        if (a && text(rewards)) put(a.slug + ':' + rows.size, a.name, [text(rewards)], ['章节奖励', act], [text(rewards), act])
      }
      break
    case 'waystones':
      for (const [tab, label] of [['引路石Mods','引路石词缀'], ['DesecratedWaystoneMods','渎灵引路石'], ['LevelResistPenalty','抗性惩罚'], ['MapDeviceRecipes','地图装置配方']]) {
        for (const [first, second, third] of cells(pane(html, tab))) {
          const name = tab === 'MapDeviceRecipes' ? anchors(first)[0]?.slug.replace(/_/g, ' ')
            : tab === 'LevelResistPenalty' ? '等级 ' + text(first) + ' · 抗性惩罚 ' + text(second) : text(third)
          if (name) put(tab + ':' + rows.size, name, [text(first), text(second), text(third)], [label], [label])
        }
      }
      for (const col of columns(pane(html, '引路石物品'))) {
        const a = anchors(col).find(link => link.name)
        if (a) put(a.slug, a.name, [text(col).slice(0, 400)], ['引路石阶级'])
      }
  }
  return Array.from(rows.values())
}

export function parseDetail(key: Table, html: string): NonNullable<Entry['detail']> {
  validate(html)
  const groups: Group[] = []
  const stats: string[] = []
  if (key === 'skills') {
    const rec = html.split('Recommended Support Gems /')[1]?.split('</table>')[0] || ''
    for (const [tier, gems] of cells(rec)) {
      const ids = anchors(gems || '').map(a => a.slug)
      if (ids.length) groups.push({ label: '推荐辅助 · 阶级 ' + text(tier), ids })
    }
    for (const [tab, label] of [['SupportedBy','可用辅助候选'], ['SupportedGem','可支持技能候选']]) {
      const ids = [...new Set(anchors(pane(html, tab), /gem(?:_|item)/).map(a => a.slug))]
      if (ids.length) groups.push({ label, ids })
    }
    const origin = html.split('来自 /')[1]?.split('</h5>')[1]?.split('</div>')[0]
    if (origin && text(origin)) stats.push('获取来源 · ' + text(origin))
  } else if (key === 'spectres') {
    const areas = [...new Set(anchors(html, /class="WorldAreas"/).map(a => a.name).filter(Boolean))]
    if (areas.length) stats.push('出现区域 · ' + areas.join('、'))
  }
  if (!groups.length && !stats.length) throw new Error('此页暂无可识别的补充资料')
  return { stats, groups, updated: Date.now() }
}
