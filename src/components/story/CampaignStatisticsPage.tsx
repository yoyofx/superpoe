import type { ComponentProps } from 'react'
import { BuildCenterNav } from '@/components/BuildCenter'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { uiText } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'
import { CampaignRaceControlBar } from './CampaignRaceControlBar'
import { CampaignStatistics } from './CampaignStatistics'
import './storyGuide.css'

type Props = Omit<ComponentProps<typeof BuildCenterNav>, 'active' | 'showBrand'> & {
  onBack: () => void
  onSettings: () => void
}

export function CampaignStatisticsPage({ onBack, onSettings, ...nav }: Props) {
  const { lang } = useTranslation()
  return <>
    <WorkbenchPageHeader
      title={uiText(lang, 'Campaign statistics', '竞速统计', '競速統計', '캠페인 통계')}
      onBack={onBack}
      onSettings={onSettings}
      onCommunity={nav.onCommunity}
    />
    <div className="story-guide campaign-stats-page">
      <BuildCenterNav {...nav} active="campaign-stats" showBrand={false} />
      <main className="sg-workspace">
        <CampaignRaceControlBar />
        <CampaignStatistics />
      </main>
    </div>
  </>
}
