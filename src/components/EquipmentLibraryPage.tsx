import { useState } from 'react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { EquipmentLibraryWorkspace } from '@/components/market/EquipmentLibraryWorkspace'
import { useTranslation } from '@/i18n/useTranslation'
import type { BuildRealm } from '@/types/tree'
import { uiText } from '@/i18n/uiLocale'
import type { EquipmentCollectionRoot } from '@/types/market'

interface EquipmentLibraryPageProps {
  realm: BuildRealm
  hasOpenBuild?: boolean
  agentFilter?: { root: EquipmentCollectionRoot; query: string }
  onBack: () => void
  onSettings: () => void
  onCommunity: () => void
}

export function EquipmentLibraryPage({ realm, hasOpenBuild = false, agentFilter, onBack, onSettings, onCommunity }: EquipmentLibraryPageProps) {
  const { lang } = useTranslation()
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null)
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  return <>
    <WorkbenchPageHeader
      className="library-page-header"
      title={l('Equipment Library', '装备仓库', '裝備倉庫', '장비 라이브러리')}
      subtitle={l('Market favorites, build imports, and custom items', '集市收藏、构筑导入与自定义装备', '市集收藏、構築匯入與自訂裝備', '거래소 즐겨찾기, 빌드 가져오기 및 사용자 지정 장비')}
      inlineContent={<div ref={setToolbarHost} className="library-page-inline-toolbar" />}
      onBack={onBack} onSettings={onSettings} onCommunity={onCommunity}
    />
    <main className="workspace-view equipment-library-shell-view">
      <EquipmentLibraryWorkspace realm={realm} hasOpenBuild={hasOpenBuild} agentFilter={agentFilter} toolbarHost={toolbarHost} />
    </main>
  </>
}
