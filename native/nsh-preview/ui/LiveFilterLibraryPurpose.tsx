import { computed, signal, Text, View } from 'nsh'
import { libraryPurposeContent } from '@/components/market/currency/filter/shared/libraryPurpose'
import type { Translate } from './editors'

export function LiveFilterLibraryPurpose({ t }: { t: Translate }) {
  const purpose = computed(() => libraryPurposeContent(t))
  const wide = signal(false)

  return <View onLayout={({ bounds }) => wide.set(bounds.size.width >= 880)}
    style={{ padding: 10, gap: 6, borderRadius: 5, borderLeftWidth: 3, borderLeftColor: '#5590bd', backgroundColor: '#192c40' }}>
    <Text style={{ color: '#a9d4ff', fontSize: 13, fontWeight: 600 }}>{purpose().label}</Text>
    <Text style={{ color: '#e0efff', fontSize: 16, fontWeight: 600 }}>{purpose().title}</Text>
    <Text style={{ color: '#c3d3e3', fontSize: 13 }}>{purpose().description}</Text>
    <View style={{ flexDirection: wide() ? 'row' : 'column', gap: 6 }}>
      {purpose().steps.map(({ title, description }, index) => <View
        style={{ flex: wide() ? 1 : undefined, minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', gap: 8,
          padding: 7, borderRadius: 4, backgroundColor: '#142438' }}>
        <View style={{ width: 22, height: 22, borderRadius: 4, backgroundColor: '#263e55', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#a9d4ff', fontSize: 13 }}>{index + 1}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: '#dbe9f7', fontSize: 13, fontWeight: 600 }}>{title}</Text>
          <Text style={{ color: '#b9c9da', fontSize: 12 }}>{description}</Text>
        </View>
      </View>)}
    </View>
    <Text style={{ color: '#b9c9da', fontSize: 12 }}>{t(
      'In NSH, auto refresh applies to installed plans that use price tiers, when enabled for the realm.',
      '在 NSH 中，本区启用自动刷新后，已安装且使用价格档的方案才会随行情更新。',
      '在 NSH 中，本區啟用自動重新整理後，已安裝且使用價格檔的方案才會隨行情更新。',
      'NSH에서는 서버의 자동 새로고침이 켜져 있을 때 설치된 계획 중 가격 구간을 사용하는 계획이 업데이트됩니다.',
    )}</Text>
  </View>
}
