import { View } from 'nsh'
import type { inspectCurrentSkill } from '@/agent/core/tools/buildSummary'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

type SkillReport = NonNullable<ReturnType<typeof inspectCurrentSkill>>

export function AgentSkillReport(props: {
  skill: SkillReport | null; configured: boolean; disabled: boolean; t: Translate; openSkills: () => void
}) {
  const { t } = props
  const source = () => ({
    skill: t('agent.skill'),
    mainHand: t('agent.mainHand'),
    offHand: t('agent.offHand'),
  })[props.skill?.damageSource ?? 'skill']
  const kind = () => ({
    attack: t('common.attack'),
    spell: t('agent.spell'),
    other: t('common.other'),
  })[props.skill?.skillType ?? 'other']
  const status = (flag: boolean | null | undefined) => flag == null
    ? t('agent.unknown')
    : flag ? t('agent.included') : t('agent.notIncluded')
  const actor = () => props.skill?.actor === 'minion'
    ? t('agent.minion') : t('agent.player')
  const metric = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—'

  return <If when={props.skill} else={<Caption value={t('agent.pob2DidNotReturnDetailsForTheMainSkill')} />}>
    <Caption value={t('agent.mainSkillLabel') + props.skill?.name} />
    <View style={row}>
      <Caption value={t('agent.skillGroupLabel') + props.skill?.groupId} />
      <Caption value={t('common.damageSourceLabel') + source()} />
      <Caption value={t('agent.damageActorLabel') + actor()} />
      <Caption value={t('agent.skillTypeLabel') + kind()} />
      <Caption value={t('agent.calculationModeLabel') + props.skill?.mode} />
    </View>
    <View style={row}>
      <If when={props.skill?.parentSkillName}><Caption value={t('agent.grantedByLabel') + props.skill?.parentSkillName} /></If>
      <If when={props.skill?.trigger}><Caption value={t('agent.triggerLabel') + props.skill?.trigger} /></If>
      <If when={props.skill?.skillPart}><Caption value={t('agent.skillPartLabel') + props.skill?.skillPart} /></If>
    </View>
    <View style={row}>
      <Caption value={t('agent.groupFullDpsSettingLabel') + status(props.configured)} />
      <Caption value={t('agent.skillInPoB2FullDpsLabel') + status(props.skill?.included)} />
      <Caption value={t('agent.skillDpsLabel') + metric(props.skill?.dps)} />
      <Caption value={t('agent.averageHitLabel') + metric(props.skill?.averageHit)} />
    </View>
    <Action label={t('agent.reviewSkillGroup')} disabled={props.disabled} onPress={props.openSkills} />
  </If>
}
