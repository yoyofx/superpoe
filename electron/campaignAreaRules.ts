import type { CampaignSegmentKey } from './campaignTimerStore.js'

/**
 * SuperPoE-owned campaign classification. PoB supplies the raw area catalog;
 * this table owns the explicit story-chapter boundaries used by the timer.
 */
export const CAMPAIGN_AREA_RULES: Array<{ prefix: string; segment: CampaignSegmentKey }> = [
  { prefix: 'G1_', segment: 'act1' },
  { prefix: 'G2_', segment: 'act2' },
  { prefix: 'G3_', segment: 'act3' },
  { prefix: 'G4_', segment: 'act4' },
  { prefix: 'G5_', segment: 'act5' },
  { prefix: 'G6_', segment: 'act6' },
]

export function campaignSegmentForAreaId(areaId: string): CampaignSegmentKey | null {
  return CAMPAIGN_AREA_RULES.find((rule) => areaId.startsWith(rule.prefix))?.segment || null
}
