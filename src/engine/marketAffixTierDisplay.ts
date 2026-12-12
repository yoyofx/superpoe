import { MARKET_AFFIX_TIER_PALETTE } from './marketAffixTierPalette.js'
import { normalizeMarketText } from './marketPageTranslation.js'

export interface AffixTierLabels { prefix: string; suffix: string }

export const AFFIX_TIER_BADGE_CLASS = 'superpoe-market-affix-tier-badge'
const AFFIX_TIER_GROUP_CLASS = 'superpoe-market-affix-tier-group'
const AFFIX_TIER_RANGE_CLASS = 'superpoe-market-affix-tier-range'
const AFFIX_TIER_ROW_MARKER = 'data-superpoe-affix-tier-row'
const AFFIX_TIER_SELECTOR = '.item-mod > .lc.l.pr, .item-mod > .lc.l.su'

function affixTierBand(tier: number): string {
  return String(Math.min(tier, MARKET_AFFIX_TIER_PALETTE.length - 1))
}

function decorateAffixTier(element: Element, labels: AffixTierLabels): void {
  const existing = element.querySelector<HTMLElement>(
    `:scope > :is(.${AFFIX_TIER_BADGE_CLASS}, .${AFFIX_TIER_GROUP_CLASS})`,
  )
  const ranges = Array.from(element.querySelectorAll(':scope > .d'), (range) =>
    normalizeMarketText(range.textContent || ''))
  const label = normalizeMarketText(Array.from(element.childNodes)
    .filter((node) => node !== existing && !(node instanceof Element && node.matches('.d')))
    .map((node) => node.textContent).join(''))
  const matches = label.split(/\s*\+\s*/u).map((part) => part.match(/^([PS])?\s*(\d{1,3})$/iu))
  const compound = matches.length > 1
  const row = element.parentElement
  if (matches.some((match) => !match) || (compound && ranges.length > 0 && ranges.length !== matches.length)) {
    element.removeAttribute('data-superpoe-affix-tier')
    element.removeAttribute('data-superpoe-affix-tier-band')
    element.removeAttribute('data-superpoe-affix-kind')
    element.removeAttribute('data-superpoe-affix-tier-compound')
    existing?.remove()
    if (!row?.querySelector(':scope > .lc.l[data-superpoe-affix-tier]')) row?.removeAttribute(AFFIX_TIER_ROW_MARKER)
    return
  }
  const parts = matches.map((match, index) => {
    const [, marker, number] = match!
    const tier = Number(number)
    const prefix = marker ? marker.toUpperCase() === 'P' : element.classList.contains('pr')
    const kindLabel = prefix ? labels.prefix : labels.suffix
    return { tier, kind: prefix ? 'prefix' : 'suffix', kindLabel, range: ranges[index] || '' }
  })
  const first = parts[0]
  element.setAttribute('data-superpoe-affix-tier', String(first.tier))
  element.setAttribute('data-superpoe-affix-tier-band', affixTierBand(first.tier))
  element.setAttribute('data-superpoe-affix-kind', first.kind)
  element.toggleAttribute('data-superpoe-affix-tier-compound', compound)
  row?.setAttribute(AFFIX_TIER_ROW_MARKER, 'true')

  const signature = JSON.stringify(parts)
  if (existing?.dataset.superpoeAffixDisplay === signature) return
  const group = document.createElement('span')
  const badges: Array<{ kind: string; tier: number; label: string }> = []
  for (const part of parts) {
    const previous = badges[badges.length - 1]
    if (previous?.kind === part.kind) {
      previous.label += ` T${part.tier}`
    } else {
      badges.push({ kind: part.kind, tier: part.tier, label: `${part.kindLabel} T${part.tier}` })
    }
  }
  for (const { tier, label } of badges) {
    const badge = compound ? document.createElement('span') : group
    badge.className = AFFIX_TIER_BADGE_CLASS
    badge.textContent = label
    badge.title = label
    if (compound) {
      badge.dataset.superpoeAffixTierBand = affixTierBand(tier)
      group.append(badge)
    }
  }
  if (compound) {
    group.className = AFFIX_TIER_GROUP_CLASS
    for (const part of parts) {
      if (!part.range) continue
      const range = document.createElement('span')
      range.className = AFFIX_TIER_RANGE_CLASS
      range.dataset.superpoeAffixTierBand = affixTierBand(part.tier)
      range.textContent = part.range
      group.append(range)
    }
  }
  group.dataset.superpoeMarketOwned = 'true'
  group.dataset.superpoeAffixDisplay = signature
  group.setAttribute('aria-hidden', 'true')
  if (existing) existing.replaceWith(group)
  else element.append(group)
}

export function decorateAffixTiers(root: ParentNode, labels: AffixTierLabels): void {
  if (root instanceof Element && root.matches(AFFIX_TIER_SELECTOR)) decorateAffixTier(root, labels)
  for (const element of Array.from(root.querySelectorAll(AFFIX_TIER_SELECTOR))) decorateAffixTier(element, labels)
}

export const marketAffixTierStyles = `
    .item-mod[${AFFIX_TIER_ROW_MARKER}] {
      position: relative !important;
    }
    .item-mod[${AFFIX_TIER_ROW_MARKER}] > .lc.l,
    .item-mod[${AFFIX_TIER_ROW_MARKER}] > .lc.r {
      top: 0 !important;
    }
    .item-mod[${AFFIX_TIER_ROW_MARKER}]::after {
      content: "" !important;
      position: absolute !important;
      left: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      height: 1px !important;
      background: linear-gradient(90deg, transparent, rgba(190, 164, 111, .2) 10%, rgba(190, 164, 111, .2) 90%, transparent) !important;
      pointer-events: none !important;
    }
    .item-mod > .lc.l.pr[data-superpoe-affix-tier],
    .item-mod > .lc.l.su[data-superpoe-affix-tier] {
      display: block !important;
      width: 170px !important;
      min-width: 170px !important;
      max-width: 170px !important;
      height: 100% !important;
      padding: 0 !important;
      border: 0 !important;
      background: none !important;
      color: transparent !important;
      font-size: 0 !important;
      line-height: 1 !important;
      letter-spacing: 0 !important;
      text-shadow: none !important;
      white-space: nowrap !important;
      overflow: visible !important;
      transition: none !important;
    }
    ${MARKET_AFFIX_TIER_PALETTE.map(({ color, background, border, glow }, band) => `
    .item-mod > .lc.l.pr[data-superpoe-affix-tier-band="${band}"],
    .item-mod > .lc.l.su[data-superpoe-affix-tier-band="${band}"],
    .${AFFIX_TIER_GROUP_CLASS} > [data-superpoe-affix-tier-band="${band}"] {
      --superpoe-affix-tier-color: ${color};
      --superpoe-affix-tier-bg: ${background};
      --superpoe-affix-tier-border: ${border};
      --superpoe-affix-tier-glow: ${glow};
    }`).join('\n')}
    .${AFFIX_TIER_BADGE_CLASS} {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      position: absolute !important;
      left: 0 !important;
      top: 50% !important;
      right: auto !important;
      bottom: auto !important;
      box-sizing: border-box !important;
      min-width: 30px !important;
      height: 19px !important;
      padding: 0 6px !important;
      border: 1px solid var(--superpoe-affix-tier-border) !important;
      border-radius: 4px !important;
      background: var(--superpoe-affix-tier-bg) !important;
      color: var(--superpoe-affix-tier-color) !important;
      font: 700 10.5px/1 "Segoe UI", Arial, sans-serif !important;
      letter-spacing: .15px !important;
      text-shadow: 0 0 7px var(--superpoe-affix-tier-glow) !important;
      box-shadow: inset 0 1px rgba(255, 255, 255, .06), 0 0 7px var(--superpoe-affix-tier-glow) !important;
      white-space: nowrap !important;
      transform: translateY(-50%) !important;
    }
    .item-mod > .lc.l[data-superpoe-affix-tier]:not([data-superpoe-affix-tier-compound]) > .d {
      display: inline-block !important;
      position: absolute !important;
      left: 62px !important;
      top: 50% !important;
      right: auto !important;
      bottom: auto !important;
      width: auto !important;
      min-width: 0 !important;
      height: auto !important;
      margin: 0 !important;
      padding: 0 !important;
      overflow: visible !important;
      color: var(--superpoe-affix-tier-color) !important;
      font: 500 10.5px/1 "Segoe UI", Arial, sans-serif !important;
      letter-spacing: 0 !important;
      text-shadow: none !important;
      white-space: nowrap !important;
      visibility: visible !important;
      opacity: .78 !important;
      transform: translateY(-50%) !important;
      transition: none !important;
    }
    .item-mod > .lc.l[data-superpoe-affix-tier-compound] > .d {
      display: none !important;
    }
    .${AFFIX_TIER_GROUP_CLASS} {
      position: absolute !important;
      left: 0 !important;
      top: 50% !important;
      transform: translateY(-50%) !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 6px !important;
      white-space: nowrap !important;
    }
    .${AFFIX_TIER_RANGE_CLASS} {
      color: var(--superpoe-affix-tier-color) !important;
      font: 500 10.5px/1 "Segoe UI", Arial, sans-serif !important;
    }
    .${AFFIX_TIER_GROUP_CLASS} .${AFFIX_TIER_BADGE_CLASS} {
      position: static !important;
      transform: none !important;
      padding: 0 3px !important;
      min-width: 24px !important;
    }
`
