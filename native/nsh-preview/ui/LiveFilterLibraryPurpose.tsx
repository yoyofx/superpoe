import { computed, signal, Text, View } from 'nsh'
import { libraryPurposeContent } from '@/components/market/currency/filter/shared/libraryPurpose'
import type { Translate } from './editors'

export function LiveFilterLibraryPurpose({ t }: { t: Translate }) {
  const purpose = computed(() => libraryPurposeContent(t))
  const wide = signal(false)

  return <View onLayout={({ bounds }) => wide.set(bounds.size.width >= 660)}
    style={{ padding: 12, gap: 10, borderRadius: 4, borderWidth: 1, borderColor: '#2b424c',
      borderLeftWidth: 3, borderLeftColor: '#5d9fb6', backgroundColor: '#0f171b' }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ width: 29, height: 29, flexShrink: 0, borderWidth: 1, borderColor: '#355661', borderRadius: 3,
        backgroundColor: '#12242b', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#8acadd', fontSize: 16 }}>✦</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: '#7fafc0', fontSize: 12, fontWeight: 600 }}>{purpose().label}</Text>
        <Text style={{ color: '#c9e4ed', fontSize: 16, fontWeight: 600 }}>{purpose().title}</Text>
        <Text style={{ color: '#91a7b0', fontSize: 13 }}>{purpose().description}</Text>
      </View>
    </View>
    <View style={{ flexDirection: wide() ? 'row' : 'column', gap: 6 }}>
      {purpose().steps.map(({ title, description }, index) => <View
        style={{ flex: wide() ? 1 : undefined, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <If when={wide() && index > 0}><Text style={{ color: '#476c7c', fontSize: 13 }}>→</Text></If>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8,
          padding: 7, borderWidth: 1, borderColor: '#253a43', borderRadius: 3, backgroundColor: '#121d22' }}>
          <View style={{ width: 23, height: 23, flexShrink: 0, borderWidth: 1, borderColor: '#36545f', borderRadius: 3,
            backgroundColor: '#14262e', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#8acadd', fontSize: 14 }}>{['↻', '≡', '✓'][index]}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ color: '#bed8e1', fontSize: 13, fontWeight: 600 }}>{title}</Text>
            <Text style={{ color: '#748992', fontSize: 12 }}>{description}</Text>
          </View>
        </View>
      </View>)}
    </View>
    <Text style={{ color: '#748992', fontSize: 12 }}>{t(
      'In NSH, auto refresh applies to installed plans that use price tiers, when enabled for the realm.',
      '在 NSH 中，本区启用自动刷新后，已安装且使用价格档的方案才会随行情更新。',
      '在 NSH 中，本區啟用自動重新整理後，已安裝且使用價格檔的方案才會隨行情更新。',
      'NSH에서는 서버의 자동 새로고침이 켜져 있을 때 설치된 계획 중 가격 구간을 사용하는 계획이 업데이트됩니다.',
    )}</Text>
  </View>
}
