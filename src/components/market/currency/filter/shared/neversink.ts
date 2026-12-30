import type { filterSharedMessages } from '@/i18n/messages/filterShared'

/** NeverSink 各档位（strictness tier）的展示信息与本地化文案。 */
export interface NeverSinkTierInfo {
  /** 档位编号，0 最宽松，越大越严格。 */
  tier: number
  /** 含编号的档位代码，如 2-SEMI-STRICT。 */
  code: string
  labelKey: Extract<keyof typeof filterSharedMessages, `filterShared.neverSink.${string}.label`>
  descriptionKey: Extract<keyof typeof filterSharedMessages, `filterShared.neverSink.${string}.description`>
  /** recommended=官方推荐新手；caution=官方不建议练级期使用。 */
  badge?: 'recommended' | 'caution'
}

export const NEVER_SINK_TIERS: NeverSinkTierInfo[] = [
  {
    tier: 0,
    code: '0-SOFT',
    labelKey: 'filterShared.neverSink.soft.label',
    descriptionKey: 'filterShared.neverSink.soft.description',
  },
  {
    tier: 1,
    code: '1-REGULAR',
    labelKey: 'filterShared.neverSink.regular.label',
    descriptionKey: 'filterShared.neverSink.regular.description',
  },
  {
    tier: 2,
    code: '2-SEMI-STRICT',
    labelKey: 'filterShared.neverSink.semiStrict.label',
    descriptionKey: 'filterShared.neverSink.semiStrict.description',
    badge: 'recommended',
  },
  {
    tier: 3,
    code: '3-STRICT',
    labelKey: 'filterShared.neverSink.strict.label',
    descriptionKey: 'filterShared.neverSink.strict.description',
  },
  {
    tier: 4,
    code: '4-VERY-STRICT',
    labelKey: 'filterShared.neverSink.veryStrict.label',
    descriptionKey: 'filterShared.neverSink.veryStrict.description',
    badge: 'caution',
  },
  {
    tier: 5,
    code: '5-UBER-STRICT',
    labelKey: 'filterShared.neverSink.uberStrict.label',
    descriptionKey: 'filterShared.neverSink.uberStrict.description',
    badge: 'caution',
  },
  {
    tier: 6,
    code: '6-UBER-PLUS-STRICT',
    labelKey: 'filterShared.neverSink.uberPlusStrict.label',
    descriptionKey: 'filterShared.neverSink.uberPlusStrict.description',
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
