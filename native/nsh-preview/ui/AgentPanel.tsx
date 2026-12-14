import { cleanup, effect, host, Scroll, signal, Text, View } from 'nsh'
import { Command, Icon } from './WorkbenchShell'
import { inspectBuildHealth, inspectCurrentSkill } from '@/agent/core/tools/buildSummary'
import { AgentEquipmentForm, AgentEquipmentReport, compareSnapshotEquipment, type AgentCandidateOrigin } from './AgentEquipmentComparison'
import { AgentEquipmentLibrary } from './AgentEquipmentLibrary'
import { AgentSlotTradeDraft, type AgentFindBetterDraft, type AgentPriceDraft, type AgentSlotTradeContext } from './AgentSlotTradeDraft'
import { parseEquipmentObject } from '@/engine/equipment'
import type { AgentEquipmentResult } from '@/types/agent'
import { parseSkillsXml } from '@/engine/skills'
import { AgentQuestions, type AgentConversation } from './AgentQuestions'
import { AgentSkillReport } from './AgentSkillReport'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { CalcResult } from '@/types/calc'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

declare const __SUPERPOE_NSH_MARKET__: boolean

type BuildRevision = { session: ActiveBuildSession; revision: number }
type TradeMode = 'price' | 'weighted'
type Report = {
  session: ActiveBuildSession
  revision: number
  name: string
  data: { task: 'health'; health: ReturnType<typeof inspectBuildHealth> }
    | { task: 'equipment'; slot: string; candidates: AgentEquipmentResult[]; origins?: AgentCandidateOrigin[] }
    | { task: 'skill'; skill: ReturnType<typeof inspectCurrentSkill>; configured: boolean }
}

const value = (n: number | null | undefined, unit = '') =>
  typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) + unit : '—'

export function AgentPanel(props: {
  sideBySide: boolean; settings: () => void; open: boolean; session: ActiveBuildSession | null; revision: number; buildName: string; locked: boolean
  tradeRealm: AgentSlotTradeContext['realm']; openPriceCheck: (draft: AgentPriceDraft) => void; openFindBetter: (draft: AgentFindBetterDraft) => void
  canPreviewUpdate: boolean; openUpdatePreview: () => void
  t: Translate; conversation: AgentConversation; questionsOpen: boolean; toggleQuestions: () => void; close: () => void; openEquipment: () => void; openSkills: (groupId?: string) => void
}) {
  const { t } = props
  const report = signal<Report | null>(null)
  const running = signal(false)
  const failed = signal(false)
  const equipmentFormOpen = signal(false)
  const libraryForm = signal<BuildRevision | null>(null)
  const tradeForm = signal<(AgentSlotTradeContext & { mode: TradeMode }) | null>(null)
  const matchesBuild = (target: BuildRevision | null) => !!target && target.session === props.session && target.revision === props.revision
  const libraryFormOpen = () => matchesBuild(libraryForm())
  const tradeMode = () => matchesBuild(tradeForm()) && tradeForm()?.realm === props.tradeRealm ? tradeForm()?.mode : undefined
  effect(() => { if (!props.open || !tradeMode()) tradeForm.set(null) })
  function toggleTradeForm(mode: TradeMode) {
    const session = props.session
    equipmentFormOpen.set(false)
    libraryForm.set(null)
    tradeForm.set(!session || tradeMode() === mode ? null : { session, revision: props.revision, realm: props.tradeRealm, mode })
  }
  let libraryTrial: (BuildRevision & { controller: AbortController }) | undefined
  effect(() => {
    const { open, session, revision } = props
    if (libraryTrial && (!open || session !== libraryTrial.session || revision !== libraryTrial.revision)) libraryTrial.controller.abort()
  })
  cleanup(() => { libraryTrial?.controller.abort() })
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

  async function runTask(task: 'health' | 'skill' | 'equipment', slot = '', candidates: string[] = [], origins?: AgentCandidateOrigin[]) {
    const session = props.session
    if (!session || running() || props.locked || (origins && !libraryFormOpen())) return
    const snapshot = session.object.snapshot()
    const name = props.buildName
    const trial = origins && { session, revision: snapshot.revision, controller: new AbortController() }
    if (trial) { libraryTrial = trial; report.set(null) }
    equipmentFormOpen.set(false)
    libraryForm.set(null)
    tradeForm.set(null)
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
        const results = await compareSnapshotEquipment(snapshot.xml, snapshot.revision, name, slot, candidates, trial?.controller.signal)
        if (trial && (trial.controller.signal.aborted || !props.open || !matchesBuild(trial))) return
        report.set({ ...context, data: { task, slot, candidates: results, origins } })
      } else {
        const skills = parseSkillsXml(snapshot.xml)
        const group = skills.groups.find((item) => item.id === skills.activeGroupId)
        const skill = group ? inspectCurrentSkill(await calculate(false), group.id) : null
        report.set({ ...context, data: { task, skill, configured: group?.includeInFullDps ?? false } })
      }
    } catch {
      if (!trial?.controller.signal.aborted) failed.set(true)
    } finally {
      if (trial) libraryTrial = undefined
      running.set(false)
    }
  }

  const toggleLabel = () => props.questionsOpen ? t('Offline tasks', '离线任务', '離線任務', '오프라인 작업')
    : t('Ask the model', '向模型提问', '向模型提問', '모델에게 질문')
  return <View style={props.open ? { width: props.sideBySide ? '24%' : '100%', height: props.sideBySide ? '100%' : '40%',
    maxWidth: props.sideBySide ? 396 : undefined, borderLeftWidth: props.sideBySide ? 1 : 0, borderTopWidth: props.sideBySide ? 0 : 1,
    borderColor: '#3c3426', backgroundColor: '#131512', flexShrink: 0 } : { width: 0, height: 0 }}>
  <If when={props.open}>
    <View style={{ ...row, paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: '#3c3426' }}>
      <Icon name="Bot" size={20} />
      <Text style={{ flex: 1, fontSize: 15, color: '#e6dcc6' }}>{t('PoE2 Assistant', 'PoE2 助手', 'PoE2 助手', 'PoE2 도우미')}</Text>
      <Command compact icon="Settings" label={t('Assistant settings', '助手设置', '助手設定', '도우미 설정')} onPress={props.settings} />
      <Command compact icon="X" label={t('Close assistant', '关闭助手', '關閉助手', '도우미 닫기')} onPress={() => { libraryForm.set(null); props.close() }} />
    </View>
    <View style={{ ...row, paddingHorizontal: 12, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#3c3426' }}>
      <Text style={{ flex: 1, color: '#b5aa93', fontSize: 12, numberOfLines: 1 }}>{props.buildName || t('Game question', '游戏问答', '遊戲問答', '게임 질문')}</Text>
      <Command primary icon={props.questionsOpen ? 'Layers' : 'Sparkles'} label={toggleLabel()} onPress={props.toggleQuestions} />
    </View>
  </If>
  <Scroll style={{ flex: 1, minHeight: 0 }}>
  <If when={props.open && !props.questionsOpen}>
    <View style={{ gap: 10, padding: 12 }}>
      <View style={row}>
        <Caption value={t('PoE2 Assistant · offline tasks', 'PoE2 助手 · 离线任务', 'PoE2 助手 · 離線任務', 'PoE2 도우미 · 오프라인 작업')} />
        <Action label={t('Run build health check', '运行构筑体检', '執行構築體檢', '빌드 점검 실행')}
          disabled={!props.session || props.locked || running()} onPress={() => void runTask('health')} />
        <Action label={t('Explain current skill', '解释当前技能', '解釋目前技能', '현재 스킬 설명')}
          disabled={!props.session || props.locked || running()} onPress={() => void runTask('skill')} />
        <Action label={t('Compare selected equipment', '比较所选装备', '比較所選裝備', '선택 장비 비교')}
          disabled={!props.session || props.locked || running()} selected={equipmentFormOpen()}
          onPress={() => { libraryForm.set(null); tradeForm.set(null); equipmentFormOpen.set(!equipmentFormOpen()) }} />
        <If when={__SUPERPOE_NSH_MARKET__}>
          <Action label={t('Try on from equipment library', '从装备库试穿', '從裝備庫試穿', '장비 보관함에서 착용 비교')}
            disabled={!props.session || props.locked || running()} selected={libraryFormOpen()}
            onPress={() => {
              const session = props.session
              equipmentFormOpen.set(false)
              tradeForm.set(null)
              libraryForm.set(!session || libraryFormOpen() ? null : { session, revision: props.revision })
            }} />
          <Action label={t('Draft price check for build slot', '为构筑槽位生成查价草稿', '為構築欄位產生查價草稿', '빌드 슬롯 가격 확인 초안')}
            disabled={!props.session || props.locked || running()} selected={tradeMode() === 'price'} onPress={() => toggleTradeForm('price')} />
          <Action label={t('Draft Find better for build slot', '为构筑槽位生成「找到更好」草稿', '為構築欄位產生「尋找更好」草稿', '빌드 슬롯 더 나은 장비 찾기 초안')}
            disabled={!props.session || props.locked || running()} selected={tradeMode() === 'weighted'} onPress={() => toggleTradeForm('weighted')} />
        </If>
        <Action label={t('Open build update preview', '打开构筑更新预览', '開啟構築更新預覽', '빌드 업데이트 미리보기 열기')}
          disabled={!props.canPreviewUpdate || props.locked || running()} onPress={props.openUpdatePreview} />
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
      <If when={libraryFormOpen()}>
        <AgentEquipmentLibrary t={t} slots={equipmentSlots()} disabled={props.locked || running()}
          submit={(slot, candidates, origins) => void runTask('equipment', slot, candidates, origins)} />
      </If>
      {(['price', 'weighted'] as const).map(mode => <If when={tradeMode() === mode}>
        <AgentSlotTradeDraft t={t} context={tradeForm()!} locked={props.locked || running()}
          openPriceCheck={props.openPriceCheck} openFindBetter={props.openFindBetter} />
      </If>)}
      <If when={report() && !equipmentFormOpen() && !libraryFormOpen() && !tradeMode()}>
        <Caption value={t('Observed · PoB2 · snapshot: ', '观测结果 · PoB2 · 快照：', '觀測結果 · PoB2 · 快照：', '관측 · PoB2 · 스냅샷: ')
          + report()?.name + ' · r' + report()?.revision} />
        <If when={stale()}><Caption value={t('Based on a previous build revision.', '基于上一版构筑。', '基於上一版構築。', '이전 빌드 버전 기준입니다.')} /></If>
        <If when={equipmentReport()}>
          <AgentEquipmentReport t={t} slot={equipmentReport()?.slot ?? ''} candidates={equipmentReport()?.candidates ?? []}
            origins={equipmentReport()?.origins} />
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
  </Scroll>
  </View>
}
