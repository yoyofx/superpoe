import { host, signal, View } from 'nsh'
import { inspectBuildHealth, inspectCurrentSkill } from '@/agent/core/tools/buildSummary'
import { AgentEquipmentForm, AgentEquipmentReport, compareSnapshotEquipment } from './AgentEquipmentComparison'
import { parseEquipmentObject } from '@/engine/equipment'
import type { AgentEquipmentResult } from '@/types/agent'
import { parseSkillsXml } from '@/engine/skills'
import { AgentQuestions, type AgentConversation } from './AgentQuestions'
import { AgentSkillReport } from './AgentSkillReport'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { CalcResult } from '@/types/calc'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

type Report = {
  session: ActiveBuildSession
  revision: number
  name: string
  data: { task: 'health'; health: ReturnType<typeof inspectBuildHealth> }
    | { task: 'equipment'; slot: string; candidates: AgentEquipmentResult[] }
    | { task: 'skill'; skill: ReturnType<typeof inspectCurrentSkill>; configured: boolean }
}

const value = (n: number | null | undefined, unit = '') =>
  typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) + unit : '—'

export function AgentPanel(props: {
  open: boolean; session: ActiveBuildSession | null; revision: number; buildName: string; locked: boolean
  t: Translate; conversation: AgentConversation; questionsOpen: boolean; toggleQuestions: () => void; close: () => void; openEquipment: () => void; openSkills: (groupId?: string) => void
}) {
  const { t } = props
  const report = signal<Report | null>(null)
  const running = signal(false)
  const failed = signal(false)
  const equipmentFormOpen = signal(false)
  const equipmentReport = () => {
    const data = report()?.data
    return data?.task === 'equipment' ? data : undefined
  }
  const equipmentSlots = () => {
    const session = props.session
    props.revision
    const equipment = session && parseEquipmentObject(session.object)
    return equipment ? equipment.itemSets.find(({ id }) => id === equipment.activeItemSetId)?.slots.map(({ name }) => name) ?? [] : []
  }
  const health = () => {
    const data = report()?.data
    return data?.task === 'health' ? data.health : undefined
  }
  const skillReport = () => {
    const data = report()?.data
    return data?.task === 'skill' ? data : undefined
  }
  const stale = () => {
    const current = report()
    return current !== null && (current.session !== props.session || current.revision !== props.revision)
  }
  const resistLabel = (type: 'Fire' | 'Cold' | 'Lightning') => ({
    Fire: t('Fire resistance', '火焰抗性', '火焰抗性', '화염 저항'),
    Cold: t('Cold resistance', '冰霜抗性', '冰霜抗性', '냉기 저항'),
    Lightning: t('Lightning resistance', '闪电抗性', '閃電抗性', '번개 저항'),
  })[type]

  async function runTask(task: 'health' | 'skill' | 'equipment', slot = '', candidates: string[] = []) {
    const session = props.session
    if (!session || running() || props.locked) return
    const snapshot = session.object.snapshot()
    const name = props.buildName
    equipmentFormOpen.set(false)
    running.set(true)
    failed.set(false)
    try {
      const calculate = (characterOnly: boolean) =>
        host.call('build.calculate', { xml: snapshot.xml, characterOnly }, { timeout: 0 }) as Promise<CalcResult>
      const context = { session, revision: snapshot.revision, name }
      if (task === 'health') {
        const [attack, defence] = await Promise.all([calculate(false), calculate(true)])
        report.set({ ...context, data: { task, health: inspectBuildHealth(attack, defence) } })
      } else if (task === 'equipment') {
        const results = await compareSnapshotEquipment(snapshot.xml, snapshot.revision, name, slot, candidates)
        report.set({ ...context, data: { task, slot, candidates: results } })
      } else {
        const skills = parseSkillsXml(snapshot.xml)
        const group = skills.groups.find((item) => item.id === skills.activeGroupId)
        const skill = group ? inspectCurrentSkill(await calculate(false), group.id) : null
        report.set({ ...context, data: { task, skill, configured: group?.includeInFullDps ?? false } })
      }
    } catch {
      failed.set(true)
    } finally {
      running.set(false)
    }
  }

  return <>
  <If when={props.open}>
    <View style={{ gap: 5, padding: 10, backgroundColor: '#192536', borderRadius: 6 }}>
      <View style={row}>
        <Caption value={t('PoE2 Assistant · offline tasks', 'PoE2 助手 · 离线任务', 'PoE2 助手 · 離線任務', 'PoE2 도우미 · 오프라인 작업')} />
        <Action label={t('Run build health check', '运行构筑体检', '執行構築體檢', '빌드 점검 실행')}
          disabled={!props.session || props.locked || running()} onPress={() => void runTask('health')} />
        <Action label={t('Explain current skill', '解释当前技能', '解釋目前技能', '현재 스킬 설명')}
          disabled={!props.session || props.locked || running()} onPress={() => void runTask('skill')} />
        <Action label={t('Compare selected equipment', '比较所选装备', '比較所選裝備', '선택 장비 비교')}
          disabled={!props.session || props.locked || running()} selected={equipmentFormOpen()}
          onPress={() => equipmentFormOpen.set(!equipmentFormOpen())} />
        <Action label={t('Ask the model', '向模型提问', '向模型提問', '모델에게 질문')}
          selected={props.questionsOpen} onPress={props.toggleQuestions} />
        <Action label={t('Close assistant', '关闭助手', '關閉助手', '도우미 닫기')} onPress={props.close} />
      </View>
      <Caption value={props.session
        ? t('Current build: ', '当前构筑：', '目前構築：', '현재 빌드: ') + props.buildName
        : t('Open a build to run the health check.', '请先打开构筑再运行体检。', '請先開啟構築再執行體檢。', '빌드를 열어 점검을 실행하세요.')} />
      <If when={running()}><Caption value={t('Reading the build snapshot…', '正在计算构筑快照…', '正在計算構築快照…', '빌드 스냅샷 계산 중…')} /></If>
      <If when={failed()}><Caption value={t('PoB2 could not calculate this snapshot. Try again.', 'PoB2 无法计算此快照，请重试。', 'PoB2 無法計算此快照，請重試。', 'PoB2에서 이 스냅샷을 계산하지 못했습니다. 다시 시도하세요.')} /></If>
      <If when={equipmentFormOpen() && props.session}>
        <AgentEquipmentForm t={t} slots={equipmentSlots()} disabled={props.locked || running()}
          submit={(slot, candidates) => void runTask('equipment', slot, candidates)} />
      </If>
      <If when={report() && !equipmentFormOpen()}>
        <Caption value={t('Observed · PoB2 · snapshot: ', '观测结果 · PoB2 · 快照：', '觀測結果 · PoB2 · 快照：', '관측 · PoB2 · 스냅샷: ')
          + report()?.name + ' · r' + report()?.revision} />
        <If when={stale()}><Caption value={t('Based on a previous build revision.', '基于上一版构筑。', '基於上一版構築。', '이전 빌드 버전 기준입니다.')} /></If>
        <If when={equipmentReport()}>
          <AgentEquipmentReport t={t} slot={equipmentReport()?.slot ?? ''} candidates={equipmentReport()?.candidates ?? []} />
        </If>
        <If when={skillReport()}>
          <AgentSkillReport skill={skillReport()?.skill ?? null} configured={skillReport()?.configured ?? false}
            disabled={stale() || props.locked} t={t} openSkills={() => props.openSkills(skillReport()?.skill?.groupId)} />
        </If>
        <If when={health()}>
          <View style={row}>
            <Caption value={t('EHP', '有效生命', '有效生命', '유효 생명력') + ': ' + value(health()?.ehp)} />
            <Caption value={'Full DPS: ' + value(health()?.fullDps)} />
            <Caption value={t('Full DPS entries', '计入总 DPS 的技能条目', '計入總 DPS 的技能項目', '총 DPS 항목') + ': ' + health()?.fullDpsCount} />
            <Caption value={t('Unreserved mana', '未保留魔力', '未保留魔力', '미점유 마나') + ': ' + value(health()?.resources.unreservedMana)} />
            <Caption value={t('Unreserved life', '未保留生命', '未保留生命', '미점유 생명력') + ': ' + value(health()?.resources.unreservedLife)} />
            <Caption value={t('Spirit', '精魂', '精魂', '정신력') + ': ' + value(health()?.resources.spirit)} />
          </View>
          <View style={row}>
            {health()?.resistance.map(({ type, current, cap, gap }) => <Caption value={resistLabel(type) + ': '
              + value(current, '%') + ' / ' + value(cap, '%') + ' · '
              + t('gap', '缺口', '缺口', '부족') + ' ' + value(gap, ' pp')} />)}
          </View>
          <Caption value={t('Uses the conditions in this snapshot. These results do not establish a cause of death.',
            '按快照中的配置计算，不能据此确定实战死亡原因。', '按快照中的設定計算，不能據此確定實戰死亡原因。',
            '스냅샷 설정을 사용하며, 실제 사망 원인을 뜻하지 않습니다.')} />
          <View style={row}>
            <Action label={t('Review equipment', '查看装备', '查看裝備', '장비 보기')} disabled={stale() || props.locked} onPress={props.openEquipment} />
            <Action label={t('Review skills', '查看技能', '查看技能', '스킬 보기')} disabled={stale() || props.locked} onPress={() => props.openSkills()} />
          </View>
        </If>
      </If>
    </View>
  </If>
  <AgentQuestions open={props.open && props.questionsOpen} t={t} conversation={props.conversation} />
  </>
}
