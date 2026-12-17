import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getGrantedSkillInfo } from '@/i18n/grantedSkills'
import {
  LANGUAGE_OPTIONS,
  decodeDisplayEntities,
  getLocalizedNodeDisplay,
  getLocalizedSearchText,
  isTranslationLoaded,
  loadTranslations,
  normalizeDisplayTags,
  resetTranslationsForTest,
  translateGameText,
  translateJewelRadiusLabel,
} from '@/i18n/translationLoader'
import type { TreeNode } from '@/types/tree'

const node = {
  id: '1',
  name: 'Energy Shield',
  icon: '',
  stats: [
    '+10 to Intelligence',
    '12% increased Mana Regeneration Rate',
    '15% increased chance to Shock',
    'Adds 2 to 5 Fire Damage',
  ],
  type: 'Normal',
  group: '1',
  orbit: 0,
  orbitIndex: 0,
  x: 0,
  y: 0,
  out: [],
  in: [],
} satisfies TreeNode

const TEST_TRANSLATION_FILES = [
  'tree_dn.csv',
  'tree_sd.csv',
  'tree_rt.csv',
  'passiveTree.csv',
  'statDescriptions.csv',
  'GUI.csv',
  'Query_Mod.csv',
  'Gems_data.txt.csv',
]

function testManifest() {
  return {
    schemaVersion: 1,
    languages: {
      'zh-rCN': TEST_TRANSLATION_FILES,
      'zh-rTW': TEST_TRANSLATION_FILES,
      'ko-KR': TEST_TRANSLATION_FILES,
    },
  }
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    const next = text[i + 1]
    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"'
        i += 1
      } else if (char === '"') {
        quoted = false
      } else {
        field += char
      }
      continue
    }
    if (char === '"') quoted = true
    else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }

  if (field || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows.filter((item) => item.length >= 2 && item[0] && item[1])
}

afterEach(() => {
  vi.restoreAllMocks()
  resetTranslationsForTest()
})

describe('translationLoader', () => {
  it('streams complete CSV records in manifest order without publishing a partial dictionary', async () => {
    const pause = vi.fn(async () => {
      expect(isTranslationLoaded('zh-rCN')).toBe(false)
      expect(translateGameText('Shield', 'zh-rCN')).toBe('Shield')
    })
    let clock = 0
    vi.spyOn(Date, 'now').mockImplementation(() => clock += 30)
    const first = ['Shield,护盾', ...Array(98).fill('Mana,魔力'), '"quoted, ""text""\nline","翻译\n多行"'].join('\n')
    await loadTranslations('zh-rCN', async path => ({
      ok: true, json: async () => ({ 'zh-rCN': ['first.csv', 'second.csv'] }),
      text: async () => path.endsWith('first.csv') ? first : 'Shield,第二项\nGrants #.,获得 #。',
    }), pause)
    expect(pause).toHaveBeenCalled()
    expect(translateGameText('Shield', 'zh-rCN')).toBe('护盾')
    expect(translateGameText('quoted, "text"\nline', 'zh-rCN')).toBe('翻译\n多行')
    expect(translateGameText('Grants Mana.', 'zh-rCN')).toBe('获得 魔力。')
  })

  it('previews passive names without caching partial search results or exposing a partial planner table', async () => {
    const preview = vi.fn((lookup: (text: string) => string) => {
      expect(getLocalizedNodeDisplay(node, 'zh-rCN', lookup).name).toBe('能量护盾')
      expect(getLocalizedSearchText(node, 'zh-rCN', lookup)).toContain('能量护盾')
      expect(translateGameText(node.name, 'zh-rCN')).toBe(node.name)
      expect(isTranslationLoaded('zh-rCN')).toBe(false)
    })
    await loadTranslations('zh-rCN', async path => ({
      ok: true, json: async () => ({ 'zh-rCN': ['passiveTree.csv', 'statDescriptions.csv'] }),
      text: async () => path.endsWith('passiveTree.csv') ? 'Energy Shield,能量护盾' : '+10 to Intelligence,+10 智慧',
    }), async () => {}, preview)
    expect(preview).toHaveBeenCalledOnce()
    expect(getLocalizedSearchText(node, 'zh-rCN')).toContain('智慧')
  })

  it('keeps literal specificity and manifest order across template buckets', async () => {
    await loadTranslations('zh-rCN', async () => ({
      ok: true, json: async () => ({ 'zh-rCN': ['templates.csv'] }),
      text: async () => ['# magic,后缀 #', 'Extra #,前缀 #', 'Extra # magic,完整 #', '火焰+#,短 #'].join('\n'),
    }))
    expect(translateGameText('EXTRA cold MAGIC', 'zh-rCN')).toBe('完整 cold')
    expect(translateGameText('Extra magic', 'zh-rCN')).toBe('后缀 Extra')
    expect(translateGameText('火焰+Mana', 'zh-rCN')).toBe('短 Mana')
  })

  it('decodes web-rendered item entities before translation lookup', () => {
    expect(decodeDisplayEntities('Sorceress&apos;s &amp; Warrior&#39;s')).toBe("Sorceress's & Warrior's")
    expect(normalizeDisplayTags('Can Allocate Passive Skills from the Sorceress&apos;s starting point'))
      .toBe("Can Allocate Passive Skills from the Sorceress's starting point")
  })

  it('removes PoB internal display tags while preserving localized labels', () => {
    expect(normalizeDisplayTags('[Attack|攻击]速度提高 8%')).toBe('攻击速度提高 8%')
    expect(normalizeDisplayTags('[ShamanOnlyMods|羁绊]： [Projectile|投射物]伤害提高 20%')).toBe('羁绊：投射物伤害提高 20%')
    expect(normalizeDisplayTags('获得相当于[Evasion|闪避值] 23% 的[Deflect|偏转值]')).toBe('获得相当于闪避值 23% 的偏转值')
    expect(normalizeDisplayTags('[Attack]附加 10 [Physical|物理]伤害')).toBe('Attack附加 10 物理伤害')
    expect(normalizeDisplayTags('<colour>{攻击速度提高 8%}')).toBe('攻击速度提高 8%')
  })

  it('loads CSV translations and localizes passive node display/search text', async () => {
    const csvByFile: Record<string, string> = {
      'tree_dn.csv': '"Energy Shield",能量护盾\n',
      'tree_sd.csv': '"+10 to Intelligence","+10 智慧"\n"12% increased Mana Regeneration Rate","魔力再生率提高 12%"\n"+10% to all Elemental Resistances","+10% 所有元素抗性"\n',
      'tree_rt.csv': '',
      'passiveTree.csv': '',
      'statDescriptions.csv': '"{0}% increased chance to Shock","感电几率提高 {0}%"\n"Energy Shield does not Recharge","能量护盾无法充能"\n',
      'Query_Mod.csv': '"Adds # to # Fire Damage","附加 # - # 火焰伤害"\n',
    }

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      return {
        ok: true,
        text: async () => csvByFile[file] ?? '',
      }
    }))

    await loadTranslations('zh-rCN')

    expect(isTranslationLoaded('zh-rCN')).toBe(true)
    expect(getLocalizedNodeDisplay(node, 'zh-rCN')).toMatchObject({
      name: '能量护盾',
      stats: ['+10 智慧', '魔力再生率提高 12%', '感电几率提高 15%', '附加 2 - 5 火焰伤害'],
    })
    expect(getLocalizedSearchText(node, 'zh-rCN')).toContain('能量护盾')
    expect(getLocalizedSearchText(node, 'zh-rCN')).toContain('魔力再生率提高 12%')
    expect(getLocalizedSearchText(node, 'zh-rCN')).toContain('感电几率提高 15%')
  })

  it('loads the supplemental stat templates in every bundled language', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      try {
        const text = readFileSync(resolve(process.cwd(), `public${url}`), 'utf8')
        return { ok: true, json: async () => JSON.parse(text), text: async () => text }
      } catch {
        return { ok: false, status: 404 }
      }
    }))

    for (const language of ['zh-rCN', 'zh-rTW', 'ko-KR'] as const) {
      await loadTranslations(language)
      const csv = readFileSync(resolve(process.cwd(), `public/data/Translate/${language}/superpoe-statDescriptions.csv`), 'utf8')
      for (const [template] of parseCsvRows(csv)) {
        if (!template) continue
        const line = template.replace('{0:+d}', '+7').replace('{0}', '7')
        const translated = translateGameText(line, language)
        expect(translated, `${language} ${template}`).not.toBe(line)
        if (template.includes('{0')) expect(translated, `${language} ${template}`).toContain('7')
      }
    }
    expect(translateGameText('+3 to Level of all Grenade Skill Gems', 'zh-rCN')).toBe('所有榴弹技能宝石等级 +3')
    expect(translateGameText('-2% to Chaos Resistance for each Corrupted Item Equipped', 'zh-rCN')).toBe('每装备一件腐化物品，混沌抗性 -2%')
    expect(translateGameText('Gain 4% of damage as Fire damage per 2% Chance to Block', 'zh-rCN')).toBe('每 2% 格挡几率获得相当于伤害 4% 的火焰伤害')
  }, 15000)

  it('derives variable jewel radius labels from translated stat descriptions', async () => {
    const labels = [
      ['Very Small Ring', '极小环形范围'],
      ['Small Ring', '小型环形范围'],
      ['Medium-Small Ring', '中小环形范围'],
      ['Medium Ring', '中型环形范围'],
      ['Medium-Large Ring', '中大环形范围'],
      ['Large Ring', '大型环形范围'],
      ['Very Large Ring', '极大环形范围'],
      ['Massive Ring', '巨大环形范围'],
    ] as const

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      const rows = file === 'statDescriptions.csv'
        ? labels.map(([source, translated]) => `"Only affects Passives in ${source}","只影响${translated}内的天赋"`).join('\n')
        : ''
      return { ok: true, status: 200, text: async () => rows }
    }))

    await loadTranslations('zh-rCN')

    expect(translateJewelRadiusLabel('Very Large Ring', 'zh-rCN')).toBe('极大环形范围')
    expect(translateJewelRadiusLabel('Medium-Small Ring', 'zh-rCN')).toBe('中小环形范围')
    expect(translateJewelRadiusLabel('Very Large Ring', 'en')).toBe('Very Large Ring')
  })

  it('reuses numeric translation patterns for matching stat lines', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      return {
        ok: true,
        status: 200,
        json: async () => ({ 'zh-rCN': [] }),
        text: async () => file === 'tree_sd.csv' ? '"+10% to all Elemental Resistances","+10% 所有元素抗性"\n' : '',
      }
    }))

    await loadTranslations('zh-rCN')

    expect(getLocalizedNodeDisplay({
      ...node,
      stats: ['-4% to all Elemental Resistances'],
    }, 'zh-rCN').stats[0]).toBe('-4% 所有元素抗性')
  })

  it('prefers specific item stat templates over broad placeholders', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      return {
        ok: true,
        status: 200,
        json: async () => ({ 'zh-rCN': [] }),
        text: async () => file === 'statDescriptions.csv'
          ? '"{0}","{0}"\n"Has {0} Charm Slots","具有 {0} 个咒符位"\n'
          : '',
      }
    }))

    await loadTranslations('zh-rCN')
    expect(translateGameText('Has 2 Charm Slots', 'zh-rCN')).toBe('具有 2 个咒符位')
  })

  it('translates compound enchantment templates and structured limits', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      const rows = file === 'statDescriptions.csv'
        ? '"Allocates {0}","配置 {0}"\n'
        : file === 'tree_dn.csv'
          ? '"Efficient Inscriptions",高效铭文\n"Paragon",典范\n'
          : file === 'GUI.csv' ? '"Limited to",仅限\n' : ''
      return { ok: true, status: 200, text: async () => rows }
    }))

    await loadTranslations('zh-rCN')

    expect(translateGameText('Allocates Efficient Inscriptions', 'zh-rCN')).toBe('配置 高效铭文')
    expect(translateGameText('Allocates Paragon', 'zh-rCN')).toBe('配置 典范')
    expect(translateGameText('Limited to: 1', 'zh-rCN')).toBe('仅限: 1')
  })

  it('falls back to translating multi-line passive text line by line', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      const rows = file === 'statDescriptions.csv'
        ? '"Excess Life Recovery from Regeneration is applied to Energy Shield","过量生命再生回复应用于能量护盾"\n"Energy Shield does not Recharge","能量护盾无法充能"\n'
        : ''
      return {
        ok: true,
        text: async () => rows,
      }
    }))

    await loadTranslations('zh-rTW')

    expect(getLocalizedNodeDisplay({
      ...node,
      stats: ['Excess Life Recovery from Regeneration is applied to Energy Shield\nEnergy Shield does not Recharge'],
    }, 'zh-rTW').stats[0]).toBe('过量生命再生回复应用于能量护盾\n能量护盾无法充能')
  })

  it('fills values into existing translations for compound item modifiers', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      const rows = file === 'statDescriptions.csv'
        ? '"{0}% increased Effect of Jewel Socket Passive Skills",含有被腐化的魔法珠宝的\n"containing Corrupted Magic Jewels","珠宝插槽天赋效果降低 {0}%"\n'
        : ''
      return { ok: true, status: 200, text: async () => rows }
    }))

    await loadTranslations('zh-rCN')

    expect(translateGameText('150% increased Effect of Jewel Socket Passive Skills\ncontaining Corrupted Magic Jewels', 'zh-rCN'))
      .toBe('含有被腐化的魔法珠宝的\n珠宝插槽天赋效果降低 150%')
  })

  it('recognizes every bundled non-English language option', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const parts = url.split('/')
      const language = parts[parts.length - 2]
      const file = parts[parts.length - 1] || ''
      const rows = file === 'tree_dn.csv' ? `"Energy Shield","${language} Energy Shield"\n` : ''
      return {
        ok: true,
        text: async () => rows,
      }
    }))

    expect(LANGUAGE_OPTIONS.map((option) => option.value)).toEqual(['en', 'zh-rCN', 'zh-rTW', 'ko-KR'])

    for (const option of LANGUAGE_OPTIONS.filter((item) => item.value === 'zh-rTW' || item.value === 'ko-KR')) {
      await loadTranslations(option.value)
      expect(isTranslationLoaded(option.value)).toBe(true)
      expect(getLocalizedNodeDisplay(node, option.value).name).toBe(`${option.value} Energy Shield`)
    }
  })

  it('ignores missing optional translation CSV files', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      return {
        ok: file !== 'tree_rt.csv',
        status: file === 'tree_rt.csv' ? 404 : 200,
        text: async () => file === 'tree_dn.csv' ? '"Energy Shield","能量護盾"\n' : '',
      }
    }))

    await loadTranslations('zh-rTW')

    expect(isTranslationLoaded('zh-rTW')).toBe(true)
    expect(getLocalizedNodeDisplay(node, 'zh-rTW').name).toBe('能量護盾')
  })

  it('falls back to source text when the optional translation manifest is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))

    await expect(loadTranslations('zh-rCN')).resolves.toBeUndefined()
    expect(isTranslationLoaded('zh-rCN')).toBe(true)
    expect(getLocalizedNodeDisplay(node, 'zh-rCN').name).toBe('Energy Shield')
  })

  it('localizes granted ascendancy skill details from node stats', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return { ok: true, status: 200, json: async () => testManifest(), text: async () => JSON.stringify(testManifest()) }
      }
      const file = url.split('/').pop() || ''
      const rows = file === 'Gems_data.txt.csv'
        ? [
          '"Grants Skill: Hollow Form","获得技能：空洞形态"',
          '"Hollow Form","空洞形态"',
          '"Attack","攻击"',
          '"Melee, Sustained, Channelling, Meta","近战、持续、引导、元技能"',
          '"Any Melee Martial Weapon","任意近战武术武器"',
          '"Channel to create fleeting images of your astral self near the target location. The images perform a Socketed Melee Attack once then vanish, targeting the closest enemy if possible. The images cannot perform Channelled Skills or Conditional Skills. Consuming a Power Charge creates additional images.","引导以在目标位置附近创造短暂的星体幻影。幻影会施放一次镶嵌的近战攻击后消失。"',
        ].join('\n')
        : ''
      return {
        ok: true,
        status: 200,
        text: async () => rows,
      }
    }))

    await loadTranslations('zh-rCN')

    const display = getLocalizedNodeDisplay({
      ...node,
      stats: ['Grants Skill: Hollow Form'],
    }, 'zh-rCN')

    expect(display.stats[0]).toBe('获得技能：空洞形态')
    expect(display.grantedSkills[0]).toMatchObject({
      skillId: 'MetaHollowFormPlayer',
      name: '空洞形态',
      gemType: '攻击',
      tags: '近战、持续、引导、元技能',
      weaponRequirements: '任意近战武术武器',
      description: '引导以在目标位置附近创造短暂的星体幻影。幻影会施放一次镶嵌的近战攻击后消失。',
    })
  })

  it('leaves ordinary stats unchanged when no granted skill detail exists', () => {
    const display = getLocalizedNodeDisplay({
      ...node,
      stats: ['12% increased Mana Regeneration Rate'],
    }, 'en')

    expect(display.stats).toEqual(['12% increased Mana Regeneration Rate'])
    expect(display.grantedSkills).toEqual([])
  })

  it('falls back to English granted skill details when a language has no matching translation', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/data/Translate/translation-files.json') {
        return {
          ok: true,
          status: 200,
          json: async () => testManifest(),
          text: async (): Promise<string> => JSON.stringify(testManifest()),
        }
      }
      return { ok: true, status: 200, text: async (): Promise<string> => '' }
    }))

    await loadTranslations('zh-rTW')

    const display = getLocalizedNodeDisplay({
      ...node,
      stats: ['Grants Skill: Hollow Form'],
    }, 'zh-rTW')

    expect(display.stats[0]).toBe('Grants Skill: Hollow Form')
    expect(display.grantedSkills[0]).toMatchObject({
      skillId: 'MetaHollowFormPlayer',
      name: 'Hollow Form',
    })
  })

  it('has granted skill details for every 0.5 ascendancy granted skill stat', () => {
    const tree = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/tree-web-0_5.json'), 'utf8')) as {
      nodes: Record<string, TreeNode>
    }
    const missing = Object.values(tree.nodes)
      .filter((item) => item.ascendancyName)
      .flatMap((item) => item.stats || [])
      .filter((stat) => stat.startsWith('Grants Skill: '))
      .filter((stat) => !getGrantedSkillInfo(stat))

    expect(missing).toEqual([])
  })

  it('declares only synced PoeCharm2 CSV assets', () => {
    const manifestPath = resolve(process.cwd(), 'public/data/Translate/translation-files.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      schemaVersion: number
      source: { repository?: string; commit?: string }
      languages: Record<string, string[]>
    }

    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.source.repository).toBeTruthy()
    expect(manifest.source.commit).toMatch(/^[0-9a-f]{40}$/)

    for (const language of ['zh-rCN', 'zh-rTW', 'ko-KR']) {
      const files = manifest.languages[language]
      expect(files.length, `${language} has no synchronized CSV files`).toBeGreaterThan(0)
      expect(new Set(files).size, `${language} has duplicate manifest entries`).toBe(files.length)
      expect(files.some((file) => file.startsWith('superpoe_'))).toBe(false)
      for (const file of files) {
        expect(file.endsWith('.csv')).toBe(true)
        expect(readFileSync(resolve(process.cwd(), `public/data/Translate/${language}/${file}`), 'utf8').length).toBeGreaterThan(0)
      }
    }
  })
})
