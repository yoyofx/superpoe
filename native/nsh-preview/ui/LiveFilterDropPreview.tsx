import { Canvas, cleanup, computed, createAnimatedValue, effect, Path2D, reduceMotion, Text, View } from 'nsh'
import { rgbaFromHex } from '@/components/market/currency/filter/shared/effects'
import { lootAppearance, lootEffectSummary } from '@/components/market/currency/filter/shared/lootAppearance'
import type { FilterPlanRule } from '@/types/filterPlan'
import { Caption, row } from './controls'
import type { Translate } from './editors'

export function LiveFilterDropPreview(props: { rule: FilterPlanRule; t: Translate }) {
  const { t } = props
  const appearance = computed(() => lootAppearance(props.rule.effects))
  const facts = computed(() => lootEffectSummary((en, cn, tw) => t(en, cn, tw ?? cn, en), props.rule.effects))
  const opacity = createAnimatedValue(0.9)
  effect(() => {
    if (reduceMotion()) return
    void opacity.keyframes([0.55, 0.95, 0.55], { duration: 2600, easing: 'ease-in-out', iterations: 'infinite' })
    cleanup(() => opacity.set(0.9))
  })

  return <View style={{ gap: 6 }}>
    <Caption value={t('Live drop preview', '实时掉落预览', '即時掉落預覽', '실시간 드롭 미리보기')} />
    <View style={{ borderWidth: 1, borderColor: '#34312a', borderRadius: 4, overflow: 'hidden', backgroundColor: '#0c0e0c' }}>
      <Canvas style={{ height: appearance().icon ? 138 : 110 }} draw={(cx, size) => {
        const { beamColor, glowColor, temporary, icon } = appearance()
        const center = size.width / 2
        cx.save()
        cx.translate(center, 44)
        cx.scale(Math.max(1, center) / 65, 0.8)
        const glow = cx.createRadialGradient(0, 0, 0, 0, 0, 65)
        glow.addColorStop(0, rgbaFromHex(glowColor, 0.45))
        glow.addColorStop(1, rgbaFromHex(glowColor, 0))
        cx.fillStyle = glow
        cx.fillRect(-65, -65, 130, 130)
        cx.restore()

        const beam = cx.createLinearGradient(0, 64, 0, 10)
        beam.addColorStop(0, rgbaFromHex(glowColor, 0.95))
        beam.addColorStop(0.55, rgbaFromHex(glowColor, 0.55))
        beam.addColorStop(0.92, rgbaFromHex(glowColor, 0))
        cx.save()
        cx.globalAlpha = opacity
        cx.fillStyle = beam
        cx.fillRect(center - 23, 10, 46, 54)
        if (temporary) {
          cx.fillStyle = beamColor
          cx.font = '9px sans-serif'
          cx.fillText(t('Temp', '临时', '臨時', '임시'), center + 29, 23)
        }
        cx.restore()

        if (icon) {
          cx.translate(center - icon.pixels / 2, 114 - icon.pixels / 2)
          cx.scale(icon.pixels / 24, icon.pixels / 24)
          cx.fillStyle = icon.color
          cx.shadowColor = icon.color
          cx.shadowBlur = 5
          cx.fill(new Path2D(icon.path))
        }
      }} />
      <View style={{ position: 'absolute', left: 8, right: 8, top: 37, height: 30, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ maxWidth: '100%', minWidth: 150, paddingHorizontal: 12, paddingVertical: 4, alignItems: 'center',
          borderWidth: 1, borderRadius: 3, borderColor: appearance().border, backgroundColor: appearance().background }}>
          <Text style={{ color: appearance().text, fontSize: Math.min(23, appearance().fontSize), fontWeight: 600, numberOfLines: 1 }}>
            {props.rule.name || t('Sample item', '示例物品', '範例物品', '예시 아이템')}
          </Text>
        </View>
      </View>
    </View>
    <View style={row}>
      {facts().map(([label, value]) => <Caption value={`${label}: ${value}`} />)}
    </View>
    <If when={props.rule.hidden}><Caption value={t('Hides matching items', '隐藏命中的物品', '隱藏命中的物品', '일치하는 아이템 숨김')} /></If>
    <If when={!props.rule.enabled}><Caption value={t('Rule disabled', '规则已停用', '規則已停用', '규칙 비활성화됨')} /></If>
  </View>
}
