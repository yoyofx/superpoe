import { cleanup, signal, View } from 'nsh'
import { defaultFilterPlan } from '@/engine/filterPlanDefaults'
import type { Language } from '@/i18n/translationLoader'
import type { FilterPlan, FilterPlanItem } from '@/types/filterPlan'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { pickFilterBase, type FilterBaseFile } from './liveFilterInputs'
import { LiveFilterRuleEditor } from './LiveFilterRuleEditor'
import { NeverSinkPicker } from './NeverSinkPicker'

export function LiveFilterNewPlan(props: {
  t: Translate; realm: MarketRealm; language: Language; initialLeague: string; catalog: FilterPlanItem[]; locked: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  save: (name: string, league: string, plan: FilterPlan, base: FilterBaseFile) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = props
  const name = signal('')
  const league = signal(props.initialLeague)
  const base = signal<FilterBaseFile | null>(null)
  const draft = signal(defaultFilterPlan(props.catalog))
  const choosingNeverSink = signal(false)
  let mounted = true
  cleanup(() => { mounted = false })

  function chooseBase() {
    void props.run(async () => {
      const file = await pickFilterBase()
      if (mounted && file) base.set(file)
    })
  }

  function save() {
    const selectedBase = base()
    if (!selectedBase) return
    void props.run(() => props.save(name(), league().trim(), draft(), selectedBase))
  }

  return <View style={{ flex: 1, gap: 8 }}>
    <Caption value={props.realm === 'cn' ? t('New filter plan · China realm', '新建过滤器方案 · 国服', '新建過濾器方案 · 國服', '새 필터 계획 · 중국 서버')
      : t('New filter plan · Global realm', '新建过滤器方案 · 国际服', '新建過濾器方案 · 國際服', '새 필터 계획 · 글로벌 서버')} />
    <View style={row}>
      <Field label={t('New plan name', '新方案名称', '新方案名稱', '새 계획 이름')} value={name()} onChange={name.set} disabled={props.locked} autoFocus />
      <Field label={t('Plan league', '方案赛季', '方案賽季', '계획 리그')} value={league()} onChange={league.set} disabled={props.locked} />
      <Action label={t('Save new filter plan', '保存新过滤器方案', '儲存新過濾器方案', '새 필터 계획 저장')} onPress={save}
        disabled={props.locked || choosingNeverSink() || !name().trim() || !league().trim() || !base()} />
      <Action label={t('Cancel new filter plan', '取消新建方案', '取消新建方案', '새 계획 취소')} onPress={props.onCancel} disabled={props.locked} />
    </View>
    <Caption value={t('Choose a base filter, then review the four preset price tiers. Installation is available after saving.',
      '先选择基础过滤器，再检查预置的四个价格档。保存方案后可另行安装。',
      '先選擇基礎過濾器，再檢查預設的四個價格檔。儲存方案後可另行安裝。',
      '기본 필터를 고르고 기본 가격 구간 네 개를 확인하세요. 저장한 뒤 설치할 수 있습니다.')} />
    <View style={row}>
      <Caption value={t('Base filter: ', '基础过滤器：', '基礎過濾器：', '기본 필터: ') + (base()?.name ?? '—')} />
      <Action label={t('Choose base .filter…', '选择基础 .filter…', '選擇基礎 .filter…', '기본 .filter 선택…')}
        disabled={props.locked || choosingNeverSink()} onPress={chooseBase} />
      <Action label={t('Download NeverSink base', '下载 NeverSink 底滤', '下載 NeverSink 底濾', 'NeverSink 기본 필터 다운로드')}
        disabled={props.locked || choosingNeverSink()} onPress={() => choosingNeverSink.set(true)} />
    </View>
    <If when={choosingNeverSink()}>
      <NeverSinkPicker t={t} language={props.language} locked={props.locked} onClose={() => choosingNeverSink.set(false)}
        onUse={file => { base.set(file); choosingNeverSink.set(false) }} />
    </If>
    <If when={!choosingNeverSink()}>
      <LiveFilterRuleEditor rules={draft().rules} catalog={props.catalog} base={base()?.text ?? null} t={t}
        locked={props.locked} onChange={rules => draft.set({ ...draft(), rules })} />
    </If>
  </View>
}
