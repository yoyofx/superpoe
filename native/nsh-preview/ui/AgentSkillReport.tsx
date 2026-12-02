import { View } from 'nsh'
import type { inspectCurrentSkill } from '@/agent/core/tools/buildSummary'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

type SkillReport = NonNullable<ReturnType<typeof inspectCurrentSkill>>

export function AgentSkillReport(props: {
  skill: SkillReport | null; configured: boolean; disabled: boolean; t: Translate; openSkills: () => void
}) {
  const { t } = props
  const source = () => ({
    skill: t('Skill', '技能', '技能', '스킬'),
    mainHand: t('Main hand', '主手', '主手', '주 무기'),
    offHand: t('Off hand', '副手', '副手', '보조 무기'),
  })[props.skill?.damageSource ?? 'skill']
  const kind = () => ({
    attack: t('Attack', '攻击', '攻擊', '공격'),
    spell: t('Spell', '法术', '法術', '주문'),
    other: t('Other', '其他', '其他', '기타'),
  })[props.skill?.skillType ?? 'other']
  const status = (flag: boolean | null | undefined) => flag == null
    ? t('Unknown', '未知', '未知', '알 수 없음')
    : flag ? t('Included', '计入', '計入', '포함') : t('Not included', '未计入', '未計入', '미포함')
  const actor = () => props.skill?.actor === 'minion'
    ? t('Minion', '召唤物', '召喚物', '소환수') : t('Player', '玩家', '玩家', '플레이어')
  const metric = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—'

  return <If when={props.skill} else={<Caption value={t('PoB2 did not return details for the main skill.', 'PoB2 未返回主技能明细。', 'PoB2 未傳回主技能明細。', 'PoB2에서 주 스킬 세부 정보를 반환하지 않았습니다.')} />}>
    <Caption value={t('Main skill: ', '主技能：', '主技能：', '주 스킬: ') + props.skill?.name} />
    <View style={row}>
      <Caption value={t('Skill group: ', '技能组：', '技能組：', '스킬 그룹: ') + props.skill?.groupId} />
      <Caption value={t('Damage source: ', '伤害来源：', '傷害來源：', '피해 출처: ') + source()} />
      <Caption value={t('Damage actor: ', '伤害对象：', '傷害對象：', '피해 주체: ') + actor()} />
      <Caption value={t('Skill type: ', '技能类型：', '技能類型：', '스킬 유형: ') + kind()} />
      <Caption value={t('Calculation mode: ', '计算模式：', '計算模式：', '계산 모드: ') + props.skill?.mode} />
    </View>
    <View style={row}>
      <If when={props.skill?.parentSkillName}><Caption value={t('Granted by: ', '来源技能：', '來源技能：', '부여 스킬: ') + props.skill?.parentSkillName} /></If>
      <If when={props.skill?.trigger}><Caption value={t('Trigger: ', '触发：', '觸發：', '발동: ') + props.skill?.trigger} /></If>
      <If when={props.skill?.skillPart}><Caption value={t('Skill part: ', '技能阶段：', '技能階段：', '스킬 단계: ') + props.skill?.skillPart} /></If>
    </View>
    <View style={row}>
      <Caption value={t('Group Full DPS setting: ', '技能组总 DPS 设置：', '技能組總 DPS 設定：', '그룹 총 DPS 설정: ') + status(props.configured)} />
      <Caption value={t('Skill in PoB2 Full DPS: ', '技能实际计入 PoB2 总 DPS：', '技能實際計入 PoB2 總 DPS：', 'PoB2 총 DPS에 포함: ') + status(props.skill?.included)} />
      <Caption value={t('Skill DPS: ', '技能 DPS：', '技能 DPS：', '스킬 DPS: ') + metric(props.skill?.dps)} />
      <Caption value={t('Average hit: ', '平均击中：', '平均擊中：', '평균 타격: ') + metric(props.skill?.averageHit)} />
    </View>
    <Action label={t('Review skill group', '查看技能组', '查看技能組', '스킬 그룹 보기')} disabled={props.disabled} onPress={props.openSkills} />
  </If>
}
