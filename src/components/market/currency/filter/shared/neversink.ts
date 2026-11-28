/** NeverSink 各档位（strictness tier）的展示信息与本地化文案。 */
export interface NeverSinkTierInfo {
  /** 档位编号，0 最宽松，越大越严格。 */
  tier: number
  /** 含编号的档位代码，如 2-SEMI-STRICT。 */
  code: string
  label: { en: string; cn: string; tw: string }
  description: { en: string; cn: string; tw: string }
  /** recommended=官方推荐新手；caution=官方不建议练级期使用。 */
  badge?: 'recommended' | 'caution'
}

export const NEVER_SINK_TIERS: NeverSinkTierInfo[] = [
  {
    tier: 0,
    code: '0-SOFT',
    label: { en: 'Soft', cn: '宽松', tw: '寬鬆' },
    description: {
      en: 'Hides almost nothing — great for learning what is worth picking up.',
      cn: '几乎不隐藏任何掉落，适合新手熟悉掉落价值。',
      tw: '幾乎不隱藏任何掉落，適合新手熟悉掉落價值。',
    },
  },
  {
    tier: 1,
    code: '1-REGULAR',
    label: { en: 'Regular', cn: '普通', tw: '普通' },
    description: {
      en: 'Hides a few worthless items; a comfortable middle ground for general play.',
      cn: '只隐藏少量无价值物品，适合正常练级和剧情阶段。',
      tw: '只隱藏少量無價值物品，適合一般練級與劇情階段。',
    },
  },
  {
    tier: 2,
    code: '2-SEMI-STRICT',
    label: { en: 'Semi-Strict', cn: '半严格', tw: '半嚴格' },
    description: {
      en: 'Official recommendation for beginners: balanced hiding and highlighting.',
      cn: '官方推荐新手的平衡档：隐藏垃圾、高亮有价值的掉落。',
      tw: '官方推薦新手的平衡檔：隱藏垃圾、高亮有價值的掉落。',
    },
    badge: 'recommended',
  },
  {
    tier: 3,
    code: '3-STRICT',
    label: { en: 'Strict', cn: '严格', tw: '嚴格' },
    description: {
      en: 'Hides most clutter; suited for players already mapping in the endgame.',
      cn: '隐藏大部分杂物，适合已进入异界刷图的玩家。',
      tw: '隱藏大部分雜物，適合已進入異界刷圖的玩家。',
    },
  },
  {
    tier: 4,
    code: '4-VERY-STRICT',
    label: { en: 'Very Strict', cn: '非常严格', tw: '非常嚴格' },
    description: {
      en: 'For efficient endgame farming. The author advises against using it while leveling.',
      cn: '面向熟练玩家的高效刷图档，作者不建议练级期间使用。',
      tw: '面向熟練玩家的高效刷圖檔，作者不建議練級期間使用。',
    },
    badge: 'caution',
  },
  {
    tier: 5,
    code: '5-UBER-STRICT',
    label: { en: 'Uber Strict', cn: '极严格', tw: '極嚴格' },
    description: {
      en: 'Tightened further for fast endgame farming.',
      cn: '显示进一步收紧，适合高速终局刷图。',
      tw: '顯示進一步收緊，適合高速終局刷圖。',
    },
    badge: 'caution',
  },
  {
    tier: 6,
    code: '6-UBER-PLUS-STRICT',
    label: { en: 'Uber Plus Strict', cn: '极严格+', tw: '極嚴格+' },
    description: {
      en: 'Strictest — almost only valuable drops; for veteran endgame players.',
      cn: '最严格：几乎只显示高价值掉落，仅推荐给熟练的终局玩家。',
      tw: '最嚴格：幾乎只顯示高價值掉落，僅推薦給熟練的終局玩家。',
    },
    badge: 'caution',
  },
]

/** 从 NeverSink 文件名（如 "NeverSink's filter 2 - 2-SEMI-STRICT.filter"）解析档位编号；无法识别时返回 undefined。 */
export function parseNeverSinkTier(name: string): number | undefined {
  const match = /(\d)-(?:SOFT|REGULAR|SEMI-STRICT|STRICT|VERY-STRICT|UBER-STRICT|UBER-PLUS-STRICT)\.filter$/i.exec(name.trim())
  const tier = match ? Number(match[1]) : undefined
  return tier !== undefined && NEVER_SINK_TIERS.some((info) => info.tier === tier) ? tier : undefined
}

/** 基础过滤器的展示名：NeverSink 档位文件显示为 “NeverSink · 1-REGULAR” 等短格式，其它文件显示原文件名。 */
export function baseFileLabel(path?: string): string | undefined {
  const name = path?.split(/[\\/]/).pop()
  if (!name) return undefined
  const tier = parseNeverSinkTier(name)
  return tier === undefined ? name : `NeverSink · ${NEVER_SINK_TIERS[tier].code}`
}
