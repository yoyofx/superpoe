import { computed, signal, Text, View } from 'nsh'
import { newPlanGuideContent } from '@/components/market/currency/filter/shared/newPlanGuide'
import { Action, row } from './controls'
import type { Translate } from '@/i18n/desktop'

function GuideStep(props: {
  number: number; title: string; description: string; wide: boolean; active?: boolean; badge?: string; children?: JSX.Element;
}) {
  return <View style={{ flexGrow: 1, flexBasis: props.wide ? '23%' : '46%', minWidth: 0, padding: 8, gap: 5,
    borderRadius: 3, borderWidth: 1, borderColor: props.active ? '#3c6270' : '#263b44',
    backgroundColor: props.active ? '#15242b' : '#0f171b' }}>
    <View style={{ ...row, gap: 5 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1,
        borderColor: props.active ? '#4d8fa7' : '#3c5661', backgroundColor: props.active ? '#173440' : '#121d22',
        alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: props.active ? '#9bdcf0' : '#7f929a', fontSize: 13 }}>{props.number}</Text>
      </View>
      <Text style={{ color: props.active ? '#d3ebf2' : '#b9d2db', fontSize: 14, fontWeight: 600 }}>{props.title}</Text>
      <If when={props.badge}><Text style={{ color: '#aedfcc', fontSize: 12 }}>{props.badge}</Text></If>
    </View>
    <Text style={{ color: '#91a7b0', fontSize: 13 }}>{props.description}</Text>
    {props.children}
  </View>
}

export type PlanInstallBlocker = 'unsaved' | 'base' | 'quotes'

export function LiveFilterPlanGuide(props: {
  t: Translate; baseName?: string; standalone?: boolean; hasPresetRules: boolean; ruleCount: number; enabled: boolean; canSave: boolean;
  expanded: boolean; onToggle: () => void;
  onNeverSink: () => void; onScan: () => void; onReviewRules: () => void; onSave: () => void;
  saved?: { dirty: boolean; installBlocker?: PlanInstallBlocker; onInstall: () => void; onRefreshQuotes: () => void };
}) {
  const { t } = props
  const guide = computed(() => newPlanGuideContent(t.language()))
  const wide = signal(false)
  const baseReady = () => !!props.baseName || !!props.standalone
  const baseDescription = () => props.standalone
    ? t('liveFilter.thisPlanGeneratesAFilterWithoutABaseFilter')
    : props.baseName ? guide().base.chosen : guide().base.required
  const savedAndClean = () => !!props.saved && !props.saved.dirty
  const intro = () => {
    if (!baseReady()) return guide().chooseBase
    if (props.saved) return props.saved.dirty ? guide().saved.needsSave : guide().saved.nextInstall
    if (props.hasPresetRules) return guide().review
    return { title: guide().review.title, description: t('liveFilter.reviewTheDraftRulesSaveThePlanThenInstallIt') }
  }
  const reviewDescription = () => props.hasPresetRules ? guide().rules.presetDescription : props.ruleCount === 0
    ? guide().rules.emptyDescription
    : t('liveFilter.reviewWhichItemsMatchWhetherToShowThemAnd')
  const saveDescription = () => {
    if (!savedAndClean()) return guide().save.description
    if (!props.saved?.installBlocker) return guide().saved.savedDescription
    return t('liveFilter.theLatestVersionOfThePlanIsSaved')
  }
  const installReason = () => {
    switch (props.saved?.installBlocker) {
      case 'unsaved': return t('liveFilter.saveYourChangesFirst')
      case 'base': return t('liveFilter.baseRequired')
      case 'quotes': return t('liveFilter.installingRequiresFreshQuotesForThisRealmAnd')
    }
  }

  return <View onLayout={({ bounds }) => wide.set(bounds.size.width > 1120)}
    style={{ padding: 9, gap: 7, borderRadius: 4, borderWidth: 1, borderColor: '#2b424c',
      borderLeftWidth: 3, borderLeftColor: '#5d9fb6', backgroundColor: '#0f171b' }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 8, backgroundColor: '#121d22' }}>
      <View style={{ width: 26, height: 26, flexShrink: 0, borderWidth: 1, borderColor: '#3b6270', borderRadius: 3,
        backgroundColor: '#11242c', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#8acadd', fontSize: 15 }}>✦</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: '#c9e4ed', fontSize: 16, fontWeight: 600 }}>{intro().title}</Text>
        <Text style={{ color: '#91a7b0', fontSize: 13 }}>{intro().description}</Text>
      </View>
      <Action label={props.expanded ? guide().collapse : guide().expand} onPress={props.onToggle} />
    </View>
    <If when={props.expanded}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <GuideStep number={1} title={guide().base.title} wide={wide()} active={!baseReady()}
          badge={baseReady() ? guide().base.ready : undefined} description={baseDescription()}>
          <If when={baseReady()} else={<View style={row}>
            <Action label="NeverSink" onPress={props.onNeverSink} disabled={!props.enabled} />
            <Action label={guide().base.scan} onPress={props.onScan} disabled={!props.enabled} />
          </View>}>
            <Text style={{ color: '#a6c7d2', fontSize: 13 }}>{props.standalone
              ? t('liveFilter.customRulesOnly') : props.baseName}</Text>
          </If>
        </GuideStep>
        <GuideStep number={2} title={guide().rules.title} wide={wide()} active={props.ruleCount === 0}
          badge={props.hasPresetRules ? guide().rules.preset : undefined} description={reviewDescription()}>
          <View style={row}><Action label={guide().rules.review} disabled={!props.enabled} onPress={props.onReviewRules} /></View>
        </GuideStep>
        <GuideStep number={3} title={guide().save.title} wide={wide()} active={props.canSave}
          badge={savedAndClean() ? guide().saved.badge : undefined}
          description={saveDescription()}>
          <If when={props.canSave}>
            <View style={row}><Action label={props.saved ? guide().saved.saveChanges : t('liveFilter.savePlan')}
              onPress={props.onSave} /></View>
          </If>
          <If when={!props.canSave && !props.saved}><Text style={{ color: '#748992', fontSize: 12 }}>{t('liveFilter.enterTheNameAndLeagueAndChooseABaseFilterToSave')}</Text></If>
        </GuideStep>
        <GuideStep number={4} title={guide().install} wide={wide()} active={savedAndClean() && !props.saved?.installBlocker}
          description={props.saved ? t('liveFilter.reviewTheSavedFilterPreviewAndConfirmThe') : t('liveFilter.afterSavingChooseInstallInThePlanLibrary')}>
          <If when={props.saved}>
            <If when={installReason()}><Text style={{ color: '#ffcf9c', fontSize: 13 }}>{installReason()}</Text></If>
            <View style={row}>
              <Action label={t('liveFilter.installToGame')}
                disabled={!props.enabled || !!props.saved?.installBlocker} onPress={() => props.saved?.onInstall()} />
              <If when={props.saved?.installBlocker === 'quotes'}>
                <Action label={t('liveFilter.refreshQuotes')}
                  disabled={!props.enabled} onPress={() => props.saved?.onRefreshQuotes()} />
              </If>
            </View>
          </If>
        </GuideStep>
      </View>
      <Text style={{ color: '#748992', fontSize: 12 }}>{t('liveFilter.selectTheInstalledFilterOnceInTheGame')}</Text>
    </If>
  </View>
}
