import { computed, signal, Text, View } from 'nsh'
import { libraryPurposeContent } from '@/components/market/currency/filter/shared/libraryPurpose'
import type { Translate } from '@/i18n/desktop'

export function LiveFilterLibraryPurpose({ t }: { t: Translate }) {
  const purpose = computed(() => libraryPurposeContent(t.language()))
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
    <Text style={{ color: '#748992', fontSize: 12 }}>{t('liveFilter.inNshAutoRefreshAppliesToInstalledPlansThat')}</Text>
  </View>
}
